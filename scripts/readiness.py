"""Read-only checks for the installed release, under the update/backup lock."""
import os
from pathlib import Path
import re
import shutil
import tarfile
import time
import zlib

from scripts import daily_backup as daily, env_config
from scripts.lumapos_10b import DB, Halt, need, sql


def latest(root, now):
    need(root.is_dir() and not root.is_symlink(), 'Periksa folder backup harian.')
    # Never fall back to an older complete pair after a partial publication.
    pattern = re.compile(r'lumapos-(?:db-|uploads-)?(' + daily.STAMP + r')\.(?:sql\.gz|tar\.gz|sha256)')
    stamp = max((m[1] for f in root.iterdir() if (m := pattern.fullmatch(f.name))), default=None)
    need(stamp, 'Buat backup harian beserta SHA-256.')
    db, uploads, manifest = daily.names(root, stamp)
    for f in (db, uploads, manifest):
        need(f.is_file() and not f.is_symlink(), 'Backup terbaru tidak lengkap atau berupa symlink.')
        age = now - f.stat().st_mtime
        need(0 <= age <= 26 * 3600, 'Umur backup di luar 0–26 jam. Periksa jam server dan jadwal backup.')
    daily.check_manifest((db, uploads), stamp)
    daily.validate((db, uploads))
    print('Backup harian lokal terverifikasi', stamp, '· uji pemulihan tetap diperlukan.')


def check(root, backups, live, web, db):
    # No secrets or business identifiers in console output.
    failed = []
    def report(ok, message):
        if not ok:
            failed.append(message)
            print('PERIKSA.', message)

    for issue in env_config.payment_report(live):
        report(False, issue)
    key = live.get('AUTH_SECRET', '').strip()
    password = live.get('PLATFORM_ADMIN_PASSWORD', '')
    report(len(key) >= 32 and not key.lower().startswith(('ganti', 'dev_fallback')) and
           len(password) >= 16 and not password.lower().startswith(('ganti','superadmin123')) and key != password,
           'Periksa panjang, nilai contoh dan pemisahan AUTH_SECRET serta sandi Super Admin.')
    credentials = [live.get(k, '').strip() for k in (
        'AUTH_SECRET', 'AUTH_MFA_KEY', 'PLATFORM_ADMIN_PASSWORD', 'BILLING_MIDTRANS_SERVER_KEY',
        'BILLING_RESEND_KEY', 'GEMINI_API_KEY') if live.get(k, '').strip()]
    report(len(set(credentials)) == len(credentials), 'Gunakan kredensial berbeda untuk setiap layanan.')
    report(live.get('NEXT_PUBLIC_ENABLE_DEMO_PREVIEW', 'false') == 'false', 'Matikan mode demo.')
    report(not (root/'.env.local').stat().st_mode & 0o077, 'Batasi izin .env.local untuk pemilik.')
    for name, container in [('Web',web), ('PostgreSQL',db)]:
        state = container['State']
        report(state.get('Health',{}).get('Status') == 'healthy' and not state.get('OOMKilled'),
               name + ' belum sehat. Periksa status container dan memori.')
    folder = Path(os.environ.get('BACKUP_DIR') or backups)
    for name, path in [('aplikasi', root), ('backup', folder)]:
        if path.is_dir() and not path.is_symlink():
            free = shutil.disk_usage(path).free
            print('Ruang tersedia', name, free // 1024**2, 'MiB')
            report(free >= 2 * 1024**3, 'Ruang ' + name + ' di bawah ambang 2 GiB.')
    report(sql(DB, (root/'db/admin/readiness.sql').read_text()) == 't', 'Periksa hak akses tiga role database.')
    report(live.get('LUMAPOS_REQUIRE_RLS') == 'true', 'Aktifkan isolasi role database produksi.')
    controls = sql(DB, (root/'db/admin/release-review.sql').read_text())
    need(re.fullmatch(r'[tf](?:\|[tf]){3}', controls), 'Hasil pemeriksaan akses dan tagihan tidak lengkap.')
    rls, grants, recent, billing = controls.split('|')
    report(rls == 't', 'Periksa RLS pada 28 tabel inti, autentikasi dan platform.')
    enrolled = sql(DB, "SELECT EXISTS(SELECT 1 FROM public.auth_factors WHERE secret IS NOT NULL)")
    need(enrolled in ('t','f'), 'Status pemasangan Authenticator tidak terbaca.')
    mfa = live.get('AUTH_MFA_KEY','').strip()
    if enrolled == 't' or mfa:
        report(bool(re.fullmatch(r'[0-9a-fA-F]{64}',mfa)) and mfa not in (key,password),
               'Periksa kunci Authenticator asli dan pemisahannya dari sandi serta AUTH_SECRET.')
    else:
        print('TINJAU. Siapkan kunci Authenticator sebelum mengaktifkan 2FA.')
    receiver = live.get('PLATFORM_SECURITY_EMAIL','').strip()
    if receiver:
        report(bool(re.fullmatch(r'[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+',receiver))
               and bool(live.get('BILLING_RESEND_KEY') and live.get('BILLING_EMAIL_FROM')),
               'Periksa penerima notifikasi Superadmin serta pengirim email.')
    report(grants == 't', 'Periksa hak akses identitas, transaksi, audit dan penagihan.')
    report(billing == 't', 'Cocokkan tagihan terbuka dengan paket, harga dan masa lisensi.')
    worker = live.get('LUMAPOS_BILLING_WORKER', 'false')
    report(worker in ('true', 'false'), 'Gunakan true atau false untuk LUMAPOS_BILLING_WORKER.')
    if worker == 'true':
        report(recent == 't', 'Penjadwal tagihan belum berhasil dalam 90 menit terakhir.')
        if recent == 't':
            print('Penjadwal tagihan berhasil dalam 90 menit terakhir.')
    elif worker == 'false':
        print('Penjadwal tagihan nonaktif. Penerbitan manual tersedia.')
    summary = sql(DB, (root/'db/admin/ledger-review.sql').read_text())
    need(re.fullmatch(r'\d+(?:\|\d+){4}', summary), 'Format hasil rekonsiliasi tidak dikenal.')
    balance, journals, manual, assets, qris = map(int, summary.split('|'))
    print('Selisih kelompok saldo', balance, '· jurnal tidak seimbang', journals)
    report(not (balance or journals), 'Rekonsiliasi saldo dan jurnal sebelum peluncuran.')
    accounts = sql(DB, "BEGIN READ ONLY; SET LOCAL statement_timeout='60s';\n" +
                   (root/'db/admin/account-review.sql').read_text() + '; COMMIT;')
    need(re.fullmatch(r'\d+\|\d+', accounts), 'Format rekonsiliasi per rekening tidak dikenal.')
    differences, ambiguous = map(int, accounts.split('|'))
    print('Selisih per rekening berkode sama', differences, '· kelompok belum terpetakan', ambiguous)
    report(not differences, 'Cocokkan saldo setiap rekening dengan jurnal dan mutasi bank.')
    if ambiguous:
        print('TINJAU. Jurnal tanpa tujuan pasti. Saldo per rekening belum bisa dipastikan. Lihat docs/TAHAP-18.md.')
    if manual or assets or qris:
        print('TINJAU. Jurnal manual tanpa rekening', manual, '· aset tanpa jurnal pembelian', assets,
              '· QRIS tanpa rekening sesuai', qris, '· lihat docs/TAHAP-11B.md')
    try:
        latest(folder, time.time())
    except Halt as exc:
        report(False, str(exc))
    except (OSError, EOFError, tarfile.TarError, zlib.error, ValueError):
        report(False, 'Berkas backup harian tidak dapat dibaca.')
    need(not failed, 'Pemeriksaan kesiapan belum lulus. Tinjau temuan di atas.')
    print('Pemeriksaan teknis lulus. Tinjau temuan historis dan jalankan uji operasional sebelum membuka kasir.')
