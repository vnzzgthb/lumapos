"""Shared daily format. Validate large archives without extracting production data."""
from datetime import datetime
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat as stat_mod
import sys
import tarfile
import time
import zlib

from scripts.lumapos_10b import Halt, need

STAMP = r'[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{4}'
CHUNK = 1024 * 1024
CONF_NAME = '.lumapos-backup.conf'


def names(root, stamp):
    need(re.fullmatch(STAMP, stamp), 'Waktu backup tidak valid.')
    return (root/f'lumapos-db-{stamp}.sql.gz', root/f'lumapos-uploads-{stamp}.tar.gz',
            root/f'lumapos-{stamp}.sha256')


def safe_file(path):
    info = path.lstat()
    if os.name == 'nt':
        need(path.is_file() and not path.is_symlink(), 'Periksa berkas backup.')
        return
    need(path.is_file() and not path.is_symlink() and info.st_uid in (0, os.geteuid())
         and not info.st_mode & 0o022, 'Periksa pemilik atau izin berkas backup.')


def checksum(path):
    digest = hashlib.sha256()
    with path.open('rb') as src:
        for block in iter(lambda: src.read(CHUNK), b''):
            digest.update(block)
    return digest.hexdigest()


def manifest_text(paths):
    return ''.join(f'{checksum(path)}  {path.name}\n' for path in paths)


def check_manifest(paths, stamp):
    manifest = names(paths[0].parent, stamp)[2]
    for path in paths:
        safe_file(path)
    if not manifest.exists() and not manifest.is_symlink():
        print('PERHATIAN. Tanpa berkas SHA-256. Pastikan sumber backup lama tepercaya.')
        return
    safe_file(manifest)
    need(manifest.stat().st_size < 1024 and manifest.read_bytes() == manifest_text(paths).encode(),
         'SHA-256 tidak cocok. Pilih salinan lain dan periksa sumbernya.')
    print('SHA-256 database dan unggahan cocok.')


def check_sql(header, footer):
    need(b'-- PostgreSQL database dump\n' in header, 'Format SQL bukan pg_dump.')
    need(b'-- PostgreSQL database dump complete\n' in footer, 'Dump SQL tidak lengkap.')


def members(archive):
    seen = set()
    for item in archive:
        name = item.name.rstrip('/')
        parts = name.split('/')
        need(parts[0] == 'uploads' and all(x not in ('', '.', '..') for x in parts)
             and name not in seen and not any(ord(c) < 32 or c == '\\' for c in name)
             and (item.isdir() or (item.isfile() and len(parts) > 1)) and not item.sparse
             and item.size >= 0, 'Struktur arsip unggahan tidak aman.')
        seen.add(name)
        if item.isfile():
            yield item, '/'.join(parts[1:])
    need(seen, 'Arsip unggahan kosong tanpa folder uploads.')


def check_end(stream, offset):
    need(stream.seek(offset) == offset and stream.read(1024) == bytes(1024),
         'Arsip unggahan terpotong.')
    for block in iter(lambda: stream.read(CHUNK), b''):
        need(not block.strip(b'\x00'), 'Ada data tambahan setelah akhir arsip.')


def validate(paths):
    with gzip.open(paths[0], 'rb') as src:
        header = footer = src.read(4096)
        for block in iter(lambda: src.read(CHUNK), b''):
            footer = (footer + block)[-4096:]
        check_sql(header, footer)
    # Sequential reads through the gzip trailer validate its CRC, even for an empty uploads folder.
    with gzip.open(paths[1], 'rb') as stream, tarfile.open(fileobj=stream, mode='r:') as archive:
        count = sum(1 for _ in members(archive))
        check_end(stream, archive.offset)
    print('Format dump dan arsip lulus. Jumlah file unggahan:', count)


def publish(stage, stamp):
    db, uploads, manifest = names(stage, stamp)
    validate((db, uploads))
    with manifest.open('x') as f:
        f.write(manifest_text((db, uploads)))
    # Hard links never replace an existing file. Publishing the DB last makes the pair visible.
    linked = []
    try:
        for source in (manifest, uploads, db):
            dest = stage.parent/source.name
            os.link(source, dest)
            linked.append(dest)
    except OSError:
        for path in reversed(linked):
            path.unlink()
        raise


def parse_bool(value, default=False):
    if isinstance(value, bool):
        return value
    s = str(value).strip().lower()
    if s in ('1', 'true', 'yes', 'y', 'ya', 'on'):
        return True
    if s in ('0', 'false', 'no', 'n', 'tidak', 'off'):
        return False
    return default


def format_bytes(size):
    size = max(0, int(size))
    if size < 1024:
        return f'{size} B'
    if size < 1024 * 1024:
        return f'{size / 1024:.1f} KB'
    if size < 1024 * 1024 * 1024:
        return f'{size / (1024 * 1024):.1f} MB'
    return f'{size / (1024 * 1024 * 1024):.2f} GB'


def read_retention_config(root):
    cfg = {
        'retention_days': 14,
        'keep_min': 1,
        'prune_snapshots': False,
        'configured': False,
    }
    conf_path = root / CONF_NAME
    if not conf_path.exists() or conf_path.is_symlink() or not conf_path.is_file():
        return cfg
    cfg['configured'] = True
    for raw in conf_path.read_text(encoding='utf-8').splitlines():
        line = raw.strip()
        if not line or line.startswith('#') or '=' not in line:
            continue
        key, val = [x.strip() for x in line.split('=', 1)]
        if key == 'RETENTION_DAYS' and val.isdigit() and 1 <= int(val) <= 999999:
            cfg['retention_days'] = int(val)
        elif key == 'KEEP_MIN_BACKUPS' and val.isdigit() and 1 <= int(val) <= 999:
            cfg['keep_min'] = int(val)
        elif key == 'PRUNE_UPDATE_SNAPSHOTS':
            cfg['prune_snapshots'] = parse_bool(val, False)
    return cfg


def write_retention_config(root, retention_days, keep_min, prune_snapshots):
    need(1 <= int(retention_days) <= 999999, 'RETENTION_DAYS harus antara 1 sampai 999999 hari.')
    need(1 <= int(keep_min) <= 999, 'KEEP_MIN_BACKUPS harus antara 1 sampai 999 set.')
    root.mkdir(parents=True, exist_ok=True)
    need(not root.is_symlink(), 'Folder cadangan tidak boleh berupa symlink.')
    conf_path = root / CONF_NAME
    need(not conf_path.is_symlink(), 'File konfigurasi retensi tidak boleh berupa symlink.')
    content = (
        '# Kebijakan retensi backup otomatis LumaPOS\n'
        f'RETENTION_DAYS={int(retention_days)}\n'
        f'KEEP_MIN_BACKUPS={int(keep_min)}\n'
        f'PRUNE_UPDATE_SNAPSHOTS={"true" if parse_bool(prune_snapshots) else "false"}\n'
    )
    tmp_path = root / f'.tmp.{CONF_NAME}.{os.getpid()}'
    tmp_path.write_text(content, encoding='utf-8')
    if os.name != 'nt':
        os.chmod(tmp_path, 0o600)
    tmp_path.replace(conf_path)
    if os.name != 'nt':
        os.chmod(conf_path, 0o600)
    return read_retention_config(root)


def protected_snapshot_names(root, repo_root=None):
    protected = set()
    rb = root / 'rollback-main.json'
    if rb.is_file() and not rb.is_symlink():
        try:
            data = json.loads(rb.read_text(encoding='utf-8'))
            for key in ('folder', 'dir', 'path', 'backup', 'name', 'snapshot'):
                val = data.get(key)
                if isinstance(val, str) and val:
                    protected.add(Path(val).name)
        except (OSError, ValueError, TypeError):
            pass
    repo = repo_root or Path(__file__).resolve().parents[1]
    pending = repo / '.git/lumapos-restore.pending'
    if pending.is_file() and not pending.is_symlink():
        try:
            name = pending.read_text(encoding='utf-8').strip()
            if name:
                protected.add(name)
        except OSError:
            pass
    return protected


def _lstat(path):
    try:
        return path.lstat()
    except OSError:
        return None


def _is_reg(path):
    st = _lstat(path)
    return bool(st and stat_mod.S_ISREG(st.st_mode))


def _is_real_dir(path):
    st = _lstat(path)
    return bool(st and stat_mod.S_ISDIR(st.st_mode))


def _dir_size(folder):
    total = 0
    folder_str = str(folder)
    try:
        for name in os.listdir(folder_str):
            full = os.path.join(folder_str, name)
            try:
                st = os.lstat(full)
            except OSError:
                continue
            if stat_mod.S_ISLNK(st.st_mode):
                continue
            if stat_mod.S_ISREG(st.st_mode):
                total += st.st_size
            elif stat_mod.S_ISDIR(st.st_mode):
                total += _dir_size(full)
    except OSError:
        pass
    return total


def scan_backups(root, now=None, repo_root=None):
    now = now or time.time()
    cfg = read_retention_config(root)
    if not _is_real_dir(root):
        return {
            'exists': False,
            'daily': [],
            'update_snapshots': [],
            'restore_snapshots': [],
            'env_snapshots': [],
            'total_bytes': 0,
            'free_bytes': None,
            'config': cfg,
        }

    protected = protected_snapshot_names(root, repo_root)
    groups = {}
    update_snapshots = []
    restore_snapshots = []
    env_snapshots = []
    total_bytes = 0

    for entry in root.iterdir():
        st = _lstat(entry)
        if not st or stat_mod.S_ISLNK(st.st_mode):
            continue
        if stat_mod.S_ISREG(st.st_mode):
            m_data = re.fullmatch(r'lumapos-(db|uploads)-(' + STAMP + r')\.(sql\.gz|dump|tar\.gz|zip)', entry.name)
            m_sha = re.fullmatch(r'lumapos-(' + STAMP + r')\.sha256', entry.name)
            if m_data:
                kind, stamp, _ = m_data.groups()
                g = groups.setdefault(stamp, {'db': None, 'uploads': None, 'sha': None, 'mtime': 0.0, 'files': []})
                g[kind] = {'name': entry.name, 'size': st.st_size, 'mtime': st.st_mtime}
                g['mtime'] = max(g['mtime'], st.st_mtime)
                g['files'].append(entry.name)
                total_bytes += st.st_size
            elif m_sha:
                stamp = m_sha.group(1)
                g = groups.setdefault(stamp, {'db': None, 'uploads': None, 'sha': None, 'mtime': 0.0, 'files': []})
                g['sha'] = {'name': entry.name, 'size': st.st_size, 'mtime': st.st_mtime}
                g['mtime'] = max(g['mtime'], st.st_mtime)
                g['files'].append(entry.name)
                total_bytes += st.st_size
        elif stat_mod.S_ISDIR(st.st_mode):
            if entry.name.startswith('main-'):
                sz = _dir_size(entry)
                total_bytes += sz
                update_snapshots.append({
                    'name': entry.name,
                    'mtime': st.st_mtime,
                    'age_days': round(max(0.0, now - st.st_mtime) / 86400, 1),
                    'size': sz,
                    'protected': entry.name in protected,
                })
            elif entry.name.startswith('before-restore-'):
                sz = _dir_size(entry)
                total_bytes += sz
                restore_snapshots.append({
                    'name': entry.name,
                    'mtime': st.st_mtime,
                    'age_days': round(max(0.0, now - st.st_mtime) / 86400, 1),
                    'size': sz,
                    'protected': entry.name in protected,
                })
            elif entry.name == 'env-snapshots':
                for sub in entry.iterdir():
                    sst = _lstat(sub)
                    if sst and stat_mod.S_ISREG(sst.st_mode) and sub.name.startswith('env-'):
                        total_bytes += sst.st_size
                        env_snapshots.append({
                            'name': sub.name,
                            'mtime': sst.st_mtime,
                            'age_days': round(max(0.0, now - sst.st_mtime) / 86400, 1),
                            'size': sst.st_size,
                        })

    daily = []
    for stamp in sorted(groups.keys(), reverse=True):
        g = groups[stamp]
        db_size = g['db']['size'] if g['db'] else 0
        up_size = g['uploads']['size'] if g['uploads'] else 0
        sha_size = g['sha']['size'] if g['sha'] else 0
        daily.append({
            'stamp': stamp,
            'mtime': g['mtime'],
            'age_days': round(max(0.0, now - g['mtime']) / 86400, 1),
            'db_file': g['db']['name'] if g['db'] else None,
            'uploads_file': g['uploads']['name'] if g['uploads'] else None,
            'sha_file': g['sha']['name'] if g['sha'] else None,
            'db_size': db_size,
            'uploads_size': up_size,
            'total_size': db_size + up_size + sha_size,
            'has_sha': g['sha'] is not None,
            'complete': (g['db'] is not None) and (g['uploads'] is not None),
            'files': sorted(g['files']),
        })

    update_snapshots.sort(key=lambda x: x['mtime'], reverse=True)
    restore_snapshots.sort(key=lambda x: x['mtime'], reverse=True)
    env_snapshots.sort(key=lambda x: x['mtime'], reverse=True)
    free_bytes = shutil.disk_usage(root).free if root.exists() else None
    return {
        'exists': True,
        'daily': daily,
        'update_snapshots': update_snapshots,
        'restore_snapshots': restore_snapshots,
        'env_snapshots': env_snapshots,
        'total_bytes': total_bytes,
        'free_bytes': free_bytes,
        'config': cfg,
    }


def delete_stamps(root, stamps):
    need(root.is_dir() and not root.is_symlink(), 'Folder backup tidak ditemukan.')
    deleted_stamps = []
    deleted_files = []
    freed_bytes = 0
    for stamp in stamps:
        need(re.fullmatch(STAMP, stamp), f'Format waktu backup tidak valid: {stamp}')
        candidates = []
        for entry in root.iterdir():
            if not _is_reg(entry):
                continue
            if (re.fullmatch(r'lumapos-(?:db|uploads)-' + re.escape(stamp) + r'\.(?:sql\.gz|dump|tar\.gz|zip)', entry.name)
                    or entry.name == f'lumapos-{stamp}.sha256'):
                candidates.append(entry)
        need(candidates, f'Backup untuk waktu {stamp} tidak ditemukan.')
        for f in candidates:
            sz = f.lstat().st_size
            f.unlink()
            freed_bytes += sz
            deleted_files.append(f.name)
        deleted_stamps.append(stamp)
    return {'deleted_stamps': deleted_stamps, 'deleted_files': deleted_files, 'freed_bytes': freed_bytes}


def prune(root, stamp, days, keep_min=1, prune_snapshots=False, dry_run=False, now=None):
    need(days > 0, 'Retensi tidak valid.')
    need(keep_min >= 1, 'Jumlah minimum backup harus >= 1.')
    cutoff = (now or time.time()) - days * 86400

    complete_sets = []
    for path in root.iterdir():
        if path.is_symlink():
            continue
        match = re.fullmatch(r'lumapos-db-(' + STAMP + r')\.sql\.gz', path.name)
        if not match:
            continue
        st = match[1]
        db, uploads, manifest = names(root, st)
        group = [db, uploads]
        if manifest.exists() or manifest.is_symlink():
            group.append(manifest)
        if all(not p.is_symlink() and p.is_file() and p.stat().st_size for p in group):
            complete_sets.append((st, group))

    complete_sets.sort(key=lambda item: item[0], reverse=True)
    deleted_sets = []
    freed_bytes = 0
    for idx, (st, group) in enumerate(complete_sets):
        if idx < keep_min:
            continue
        if stamp and st >= stamp:
            continue
        if all(p.stat().st_mtime < cutoff for p in group):
            set_size = sum(p.stat().st_size for p in group)
            if not dry_run:
                for p in group:
                    p.unlink()
            deleted_sets.append(st)
            freed_bytes += set_size

    deleted_snapshots = []
    deleted_env_snaps = []
    if parse_bool(prune_snapshots, False):
        protected = protected_snapshot_names(root)
        snap_dirs = sorted(
            [p for p in root.iterdir() if _is_real_dir(p) and p.name.startswith('main-')],
            key=lambda p: p.lstat().st_mtime,
            reverse=True,
        )
        keep_snaps = max(3, keep_min)
        for idx, d in enumerate(snap_dirs):
            if idx < keep_snaps or d.name in protected:
                continue
            if d.lstat().st_mtime < cutoff:
                sz = _dir_size(d)
                if not dry_run:
                    shutil.rmtree(d)
                deleted_snapshots.append(d.name)
                freed_bytes += sz

        env_dir = root / 'env-snapshots'
        if _is_real_dir(env_dir):
            env_files = sorted(
                [p for p in env_dir.iterdir() if _is_reg(p) and p.name.startswith('env-')],
                key=lambda p: p.lstat().st_mtime,
                reverse=True,
            )
            keep_envs = max(5, keep_min)
            for idx, f in enumerate(env_files):
                if idx < keep_envs:
                    continue
                fst = _lstat(f)
                if fst and fst.st_mtime < cutoff:
                    sz = fst.st_size
                    if not dry_run:
                        f.unlink()
                    deleted_env_snaps.append(f.name)
                    freed_bytes += sz

    return {
        'deleted_sets': deleted_sets,
        'deleted_snapshots': deleted_snapshots,
        'deleted_env_snaps': deleted_env_snaps,
        'freed_bytes': freed_bytes,
    }


def _print_list(root):
    info = scan_backups(root)
    cfg = info['config']
    print(f'Folder Backup : {root}')
    if not info['exists']:
        print('Status        : Folder backup belum ada.')
        return
    ret_status = (
        f"Aktif: hapus > {cfg['retention_days']} hari (minimal {cfg['keep_min']} set disimpan"
        f"{', + snapshot update' if cfg['prune_snapshots'] else ''})"
        if cfg['configured']
        else f"Bawaan: {cfg['retention_days']} hari (atur via menu [8] untuk simpan permanen)"
    )
    print(f'Retensi Auto  : {ret_status}')
    free_txt = format_bytes(info['free_bytes']) if info['free_bytes'] is not None else '-'
    print(f"Total Ruang   : {format_bytes(info['total_bytes'])} terpakai | {free_txt} tersisa")
    print('')
    if not info['daily']:
        print('  (Belum ada arsip backup harian)')
    else:
        print('  No  Waktu Backup       Umur      DB         Uploads    Total      Integritas')
        print('  --  -----------------  --------  ---------  ---------  ---------  ----------------')
        for idx, item in enumerate(info['daily'], 1):
            age_txt = f"{item['age_days']:.0f}h" if item['age_days'] >= 1 else 'hari ini'
            sha_txt = 'SHA-256 ada' if item['has_sha'] else 'tanpa SHA-256'
            if not item['complete']:
                sha_txt = 'TIDAK LENGKAP'
            print(
                f"  {idx:<2}  {item['stamp']:<17}  {age_txt:<8}  "
                f"{format_bytes(item['db_size']):<9}  {format_bytes(item['uploads_size']):<9}  "
                f"{format_bytes(item['total_size']):<9}  {sha_txt}"
            )
    print('')
    print(
        f"  Snapshot lain : {len(info['update_snapshots'])} pra-update (main-*) · "
        f"{len(info['restore_snapshots'])} pra-restore · {len(info['env_snapshots'])} salinan .env"
    )


def _verify_backups(root, stamp=None):
    info = scan_backups(root)
    targets = [d for d in info['daily'] if not stamp or d['stamp'] == stamp]
    need(targets, 'Tidak ada backup yang cocok untuk diverifikasi.')
    failures = 0
    for item in targets:
        if not item['complete']:
            print(f"[PERIKSA] {item['stamp']} tidak lengkap.")
            failures += 1
            continue
        db, uploads, _ = names(root, item['stamp'])
        try:
            check_manifest((db, uploads), item['stamp'])
            validate((db, uploads))
            print(f"[OK] {item['stamp']} valid.")
        except Halt as err:
            print(f"[GAGAL] {item['stamp']}: {err}", file=sys.stderr)
            failures += 1
    need(failures == 0, f'{failures} backup gagal verifikasi.')


if __name__ == '__main__':
    try:
        need(len(sys.argv) >= 3, 'Argumen daily_backup tidak lengkap.')
        action = sys.argv[1]
        if action == 'publish':
            publish(Path(sys.argv[2]), sys.argv[3])
        elif action == 'prune':
            folder, timestamp, days = Path(sys.argv[2]), sys.argv[3], int(sys.argv[4])
            kmin = int(sys.argv[5]) if len(sys.argv) > 5 else 1
            psnap = parse_bool(sys.argv[6], False) if len(sys.argv) > 6 else False
            res = prune(folder, timestamp, days, kmin, psnap)
            if res['deleted_sets'] or res['deleted_snapshots'] or res['deleted_env_snaps']:
                print(
                    f"[Retensi] Dihapus {len(res['deleted_sets'])} set backup lama, "
                    f"{len(res['deleted_snapshots'])} snapshot update, "
                    f"{len(res['deleted_env_snaps'])} salinan env "
                    f"(bebas {format_bytes(res['freed_bytes'])})."
                )
        elif action == 'list':
            folder = Path(sys.argv[2])
            if '--json' in sys.argv[3:]:
                print(json.dumps(scan_backups(folder)))
            else:
                _print_list(folder)
        elif action == 'verify':
            _verify_backups(Path(sys.argv[2]), sys.argv[3] if len(sys.argv) > 3 else None)
        elif action == 'delete':
            need(len(sys.argv) >= 4, 'Berikan minimal satu waktu backup untuk dihapus.')
            res = delete_stamps(Path(sys.argv[2]), sys.argv[3:])
            print(f"[OK] {len(res['deleted_stamps'])} set backup dihapus (bebas {format_bytes(res['freed_bytes'])}).")
        elif action == 'prune-manual':
            folder = Path(sys.argv[2])
            days = int(sys.argv[3])
            kmin = int(sys.argv[4])
            psnap = parse_bool(sys.argv[5], False) if len(sys.argv) > 5 else False
            dry = '--dry-run' in sys.argv[5:] or 'dry-run' in sys.argv[5:]
            res = prune(folder, '', days, kmin, psnap, dry_run=dry)
            print(json.dumps(res))
        elif action == 'config':
            folder = Path(sys.argv[2])
            sub = sys.argv[3] if len(sys.argv) > 3 else 'get'
            if sub == 'get':
                print(json.dumps(read_retention_config(folder)))
            elif sub == 'set':
                need(len(sys.argv) >= 7, 'Gunakan: config <folder> set <days> <keep_min> <true|false>')
                updated = write_retention_config(folder, int(sys.argv[4]), int(sys.argv[5]), parse_bool(sys.argv[6]))
                print(json.dumps(updated))
            else:
                raise Halt('Sub-perintah config tidak dikenal.')
        else:
            raise Halt('Perintah backup tidak dikenal.')
    except Halt as err:
        sys.exit(str(err))
    except (EOFError, OSError, ValueError, tarfile.TarError, zlib.error) as err:
        sys.exit('Periksa arsip dan ruang penyimpanan. ' + type(err).__name__)
