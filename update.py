"""Operator VPS. One working directory and one private .env.local. See docs/UPDATE.md."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import sys
import tarfile
import tempfile
import time
from urllib.parse import urlsplit

from scripts import env_config, lumapos_10b as ops
from scripts.lumapos_10b import DB, WEB, SITE, Halt, need, run, inspect, identity, volume, status, sql, TOTALS

ROOT = Path(__file__).resolve().parent
CONFIG = ROOT / '.env.local'
BACKUPS = Path.home() / 'lumapos-backups'
LEGACY = Path.home() / 'lumapos-releases'
CONNECTIONS = {'DATABASE_URL': 'lumapos_app', 'APP_DATABASE_URL': 'lumapos_app',
               'AUTH_DATABASE_URL': 'lumapos_auth', 'PLATFORM_DATABASE_URL': 'lumapos_platform'}
PRIVATE = (*CONNECTIONS, 'PLATFORM_ADMIN_PASSWORD', 'AUTH_SECRET', 'LUMAPOS_REQUIRE_RLS')
# Only reviewed, backward-compatible, transaction-safe migrations may be registered.
# Example: ("15-feature.sql", "sha256-of-file"). Never infer execution from filename alone.
MIGRATIONS = (
    ("15-tenant-retirement.sql", "21a79318cefc9d0cf415c2fb0812c0c63795ff7f026d585cf9aa1efe0cbf61f6"),
    ("16-ledger-reconciliation.sql", "5d59c28074ca3e69fb41d00341069600fbdb458778ae2147a59c6dba523db526"),
    ("17-shift-lookup.sql", "3a5b632e96c8fc74cc486433340cdccf6e98d3f0bb7ecb761ca1fc9ac37d2379"),
    ("18-license-management.sql", "8972ca8e3b4a4c9703bc64412eb23bda5a461a47a72138888407723950eee844"),
    ("19-account-postings.sql", "1faf813cfd0fc222736e9e50a60838b29118db7be2ee9cde834dffd026f1b80c"),
    ("20-kds-status.sql", "6511415d8915e5f3f82a3330ef98b87592374870f08af635ab1f4a90ab8e51da"),
    ("21-shift-waiver.sql", "df9934c3fa648ede5418960428f4804537841f8fa92c8fe2cec7cde4ffdbaec7"),
    ("22-stock-postings.sql", "89ccd55346426473607dd09e9d5577d5c44235d8335ced74f9e07af23ac286b6"),
    ("23-commerce.sql", "2e0e0235a21898e36f7ff1bfae16d7d8a02b3da47ad8e130cd420f01820affe3"),
    ("24-native-qris.sql", "eb352a0ba56e9b0a2ebc6a5f90e3684b9249389398c149878c5bacf361cd80b0"),
    ("25-qris-mdr.sql", "9d7dd0bdc0132539452fce348b5bf917fb3c80c9472df0c6cf7ae7ce0ef76583"),
    ("26-register-controls.sql", "bdffc440effeb61132421ef15bed1f47670bc2bf6f2319a7f3021a055199c87c"),
    ("27-saas-billing.sql", "72c94756a7d83c0fc523437452464805be275a5e499774fb3bb6e30721921d6c"),
    ("28-flexible-billing.sql", "72c4e30f7dcf428e9de200adf5288f27c7d05708b4059bcce5c724f6f3c63224"),
    ("29-self-service.sql", "c2db6082240c49750b0fb9ec89255b3a019bd6ea6f3a48f15265615cb9556121"),
    ("30-account-security.sql", "c958449e78da2f0ddad5a5e799174730feccf156609522660cd19f3da30b6083"),
    ("31-security-events.sql", "e6b6481aac65ef1f2ef914296c6e81d1f229de13e28571e5c6a3925abc650e16"),
    ("32-checkout-reliability.sql", "b8eb906aaf8618b095e7e6a8d0535c0c6c496c6aeee4e5b5d458dc3afafd7979"),
    ("33-member-care.sql", "11d868722e6e4ac136ac791a77be07dbbf86fe36c8a0c902d6377c81a0c7b586"),
    ("34-subscriber-email.sql", "55f2784b8db6e57cf466f33d6e96f5c9284bc99ef501929c98f8d4649560f8a7"),
)
LOCAL = 'http://127.0.0.1:3200'


def git(*args):
    return run('git', '-C', str(ROOT), *args)


def validate_web(web_env, db_env):
    need(web_env.get('LUMAPOS_REQUIRE_RLS') == 'true' and not web_env.get('POSTGRES_PASSWORD'),
         'Perlu web 10B dengan RLS aktif.')
    need(web_env.get('AUTH_SECRET') and web_env.get('PLATFORM_ADMIN_PASSWORD'),
         'Kredensial web belum lengkap.')
    need(not ops.conflicts(web_env, db_env.get('POSTGRES_PASSWORD')), 'Kredensial DB terdeteksi di web.')
    need(web_env.get('DATABASE_URL') == web_env.get('APP_DATABASE_URL'), 'URL aplikasi berbeda.')
    for key, role in CONNECTIONS.items():
        url = urlsplit(web_env.get(key, ''))
        need(url.scheme in ('postgres', 'postgresql') and url.username == role and url.password
             and url.hostname == DB and url.port in (5432, None) and not url.query and not url.fragment
             and url.path == '/' + db_env['POSTGRES_DB'], 'Periksa koneksi ' + key)


def private_config(original, live):
    # Preserve comments, DB credentials, Traefik settings and unrelated options.
    changes = {k: live[k] for k in PRIVATE}
    changes.update({k: '' for k in ops.AUX_KEYS - {'POSTGRES_DB', 'POSTGRES_USER'} if live.get(k) == ''})
    kept = []
    for line in original.splitlines():
        m = re.match(r'^\s*(?:export\s+)?([A-Za-z_][A-Za-z_0-9]*)\s*=', line)
        if m and m[1] in changes:
            old = line[m.end():].lstrip()
            need(not old.startswith(("'", '"')) or old.count(old[0]) >= 2,
                 'Variabel multiline perlu diperiksa di VPS.')
        else:
            kept.append(line)
    for k, v in changes.items():
        need(not any(c in v for c in '\r\n\0'), 'Format nilai tidak didukung pada ' + k)
        kept.append(k + "='" + v.replace("'", "\\'") + "'")
    return '\n'.join(kept) + '\n'


def write_atomic(path, data):
    stream = tempfile.NamedTemporaryFile(dir=path.parent, prefix='.env.', suffix='.local', delete=False)
    tmp = Path(stream.name)
    try:
        with stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def compose(info, image, *args, timeout=120):
    project, _, files, _, _ = info
    cmd = ['docker','compose','--project-directory',str(ROOT),'-p',project,'--env-file',str(CONFIG)]
    for f in files:
        cmd.extend(['-f',str(ROOT / f)])
    return run(*cmd, *args, timeout=timeout, env=dict(ops.ENV, LUMAPOS_WEB_IMAGE=image),
               label='Docker Compose ' + args[0])


def check_config(info, image):
    project, _, files, web, db = info
    cfg = json.loads(compose(info, image, 'config','--format','json'))
    svc = cfg['services'][WEB]
    env, db_env = svc['environment'], identity(db)
    validate_web(env, db_env)
    need(all(env.get(k) == identity(web).get(k) for k in PRIVATE),
         'Konfigurasi berbeda dari web yang aktif. Tahan update.')
    need(all(cfg['services'][DB]['environment'].get(k) == db_env.get(k)
             for k in ('POSTGRES_DB','POSTGRES_USER','POSTGRES_PASSWORD')), 'Konfigurasi database berbeda.')
    args = svc['build']['args']
    need((args.get('NEXT_PUBLIC_SUPPORT_EMAIL') or '') == (env.get('NEXT_PUBLIC_SUPPORT_EMAIL') or ''),
         'Email bantuan saat build berbeda dari konfigurasi web.')
    need(svc['image'] == image and args['NEXT_PUBLIC_SITE_URL'].rstrip('/') == SITE and
         str(args['NEXT_PUBLIC_ENABLE_DEMO_PREVIEW']).lower() == 'false' and
         not ops.conflicts(args,db_env['POSTGRES_PASSWORD']), 'Periksa image dan konfigurasi build.')
    if 'docker-compose.traefik.yml' in files:
        labels = svc['labels']
        need(labels.get('traefik.docker.network') in web['NetworkSettings']['Networks'] and
             all(labels.get('traefik.http.routers.' + name + '.rule') == f'Host(`{urlsplit(SITE).hostname}`)'
                 for name in ('lumapos','lumapos-tls')), 'Routing Traefik berbeda.')
    for service, dest, old in ((WEB,'/app/uploads',web),(DB,'/var/lib/postgresql/data',db)):
        names = [v['source'] for v in cfg['services'][service]['volumes']
                 if v['target']==dest and v['type']=='volume']
        need(len(names)==1 and cfg['volumes'][names[0]]['name']==volume(old,dest), 'Volume berubah.')
    return env


def plan(container):
    files = sorted((ROOT/'db/init').glob('*.sql'))
    need([int(f.name.split('-')[0]) for f in files] == list(range(1,15+len(MIGRATIONS)))
         and [f.name for f in files[14:]] == [name for name,_ in MIGRATIONS],
         'Ada perubahan skema yang belum didaftarkan. Tahan update.')
    for f, (_, digest) in zip(files[14:], MIGRATIONS):
        need(hashlib.sha256(f.read_bytes()).hexdigest() == digest, 'Isi migrasi berubah.')
    applied = []
    if sql(container,"SELECT to_regclass('public.lumapos_deployments') IS NOT NULL") == 't':
        applied = sql(container,'SELECT filename FROM public.lumapos_deployments ORDER BY version').splitlines()
    need(applied == [name for name,_ in MIGRATIONS[:len(applied)]], 'Urutan migrasi tidak sesuai.')
    return files[14+len(applied):]


def migrate(container, pending, totals):
    need(plan(container)==pending, 'Rencana migrasi berubah.')
    if pending:
        parts = ["""BEGIN;
        SET LOCAL lock_timeout='5s';
        CREATE TABLE IF NOT EXISTS public.lumapos_deployments (
          version integer PRIMARY KEY,filename text UNIQUE NOT NULL, applied_at timestamptz DEFAULT now()
        );
        REVOKE ALL ON public.lumapos_deployments FROM PUBLIC;"""]
        for path in pending:
            source = path.read_text()
            need(re.fullmatch(r'[0-9]+-[a-z0-9-]+\.sql',path.name) and
                 not re.search(r'(?im)^\s*(?:BEGIN\s*;|COMMIT\b|ROLLBACK\b|\\)',source),
                 'SQL harus dapat digabung dalam satu transaksi.')
            parts.extend([source, "INSERT INTO public.lumapos_deployments(version,filename) VALUES (%d,'%s');"
                          % (int(path.name.split('-')[0]),path.name)])
        sql(container,'\n'.join(parts+['COMMIT;']),'Migrasi terdaftar',900)
    need(not plan(container) and status(container,True)==(14,0,0)
         and sql(container,TOTALS,timeout=120)==totals, 'Rekonsiliasi setelah migrasi gagal.')


def image_id(tag):
    return run('docker','image','inspect','--format','{{.Id}}',tag)


def verify(info, expected):
    for attempt in range(20):
        try:
            web = inspect(WEB)
            need(web['State']['Running'] and web['Image']==expected and
                 Path(web['Config']['Labels']['com.docker.compose.project.working_dir'])==ROOT and
                 web['Config']['Labels']['com.docker.compose.project']==info[0] and
                 volume(web,'/app/uploads')==volume(info[3],'/app/uploads') and
                 inspect(DB)['Id']==info[4]['Id'], 'Image, lokasi, volume atau database berbeda.')
            validate_web(identity(web),identity(info[4]))
            need(all(identity(web).get(k)==identity(info[3]).get(k) for k in PRIVATE), 'Kredensial berubah.')
            ops.health(LOCAL)
            ops.health(SITE)
            print('Web lokal, domain, volume dan koneksi RLS terverifikasi.')
            return
        except (Halt,ValueError):
            if attempt == 19:
                raise
            time.sleep(3)


def activate(info, tag, expected):
    expected_env=check_config(info,tag)
    need(image_id(tag)==expected, 'Tag image berubah.')
    compose(info,tag,'up','-d','--no-deps','--no-build','--pull','never','--force-recreate',WEB,timeout=240)
    verify(info,expected)
    need(not env_config.changed_settings(expected_env,identity(inspect(WEB))),
         'Pengaturan web tidak sesuai .env.local.')


def clean_legacy(downloads=Path('/home')):
    need(not LEGACY.is_symlink() and not BACKUPS.is_symlink(), 'Periksa lokasi cadangan.')

    # Only remove byte-identical Git exports. Never follow or delete user uploads,
    # backups, arbitrary scripts or a directory still referenced by a container.
    refs = set()
    ids = run('docker','ps','-aq').split()
    need(ids,'Tidak ada container untuk diverifikasi.')
    for cid in ids:
        item = inspect(cid)
        labels = item['Config'].get('Labels') or {}
        paths = [labels.get('com.docker.compose.project.working_dir','')]
        paths += labels.get('com.docker.compose.project.config_files','').split(',')
        paths += [m.get('Source','') for m in item['Mounts']]
        refs.update(Path(p).resolve() for p in paths if p)
    saved = BACKUPS/'riwayat-rilis'
    need(not saved.is_symlink(), 'Periksa lokasi arsip.')
    saved.mkdir(mode=0o700,parents=True,exist_ok=True)
    # Only retire the exact three historical installer downloads, never edited files.
    for name,digest in {
        'lumapos-vps.py':'0d171ca86267072b90dea69c3b518fb70cc296c78dd4c617ba405ca8ad38d53a',
        'lumapos-10.py':'b1ffff7da72fa0a4a8be2fb1ae6ede187710f70f97da26fbcabecfb493332a45',
        'lumapos-10b.py':'81c4fcebdaea20089e58277809a3285f3c1e065e1e5e302d07816a452bcd5eff'
    }.items():
        old = downloads/name
        if (old.is_file() and not old.is_symlink() and old.stat().st_size < 50000
                and hashlib.sha256(old.read_bytes()).hexdigest()==digest and not (saved/name).exists()):
            old.rename(saved/name)
    for folder in sorted(LEGACY.glob('*')):
        if not re.fullmatch(r'\d{8}-\d{6}-(?:bab579b7|496d96b5)',folder.name) or folder.is_symlink():
            continue
        app = folder/'app'
        log = folder/'progress.txt'
        archive = folder/'release.tar'
        if not folder.is_dir() or log.is_symlink() or not app.is_dir() or app.is_symlink() or not log.is_file() or not archive.is_file():
            continue
        if any(folder.resolve() in (p,*p.parents) for p in refs):
            continue
        rev = ops.REV if folder.name.endswith('496d96b5') else 'bab579b77e27ca7ec8f2a48c9247019e15d6b735'
        if 'target '+rev+' |' not in log.read_text() or (saved/folder.name).exists():
            continue
        if not same_export(app,archive,rev):
            print('Dipertahankan karena ada perbedaan lokal:',folder.name)
            continue
        # Move first so an interrupted cleanup can never lose the backups.
        folder.rename(saved/folder.name)
        kept = saved/folder.name
        shutil.rmtree(kept/'app')
        (kept/'release.tar').unlink()
        print('Salinan Git lama dibersihkan, cadangan dipertahankan:',folder.name)


def same_export(app,archive,rev):
    # Match every file to the Git objects, not merely to the neighbouring tar.
    expected = {}
    for line in git('ls-tree','-r',rev).splitlines():
        meta, path = line.split('\t',1)
        expected[path] = meta.split()[2]
    if not expected or archive.is_symlink():
        return False
    files = set()
    for item in app.rglob('*'):
        rel = item.relative_to(app).as_posix()
        if item.is_symlink():
            if rel=='.env.local' and item.resolve()==CONFIG.resolve():
                continue
            return False
        if item.is_dir():
            if not any(k.startswith(rel+'/') for k in expected):
                return False
            continue
        if not item.is_file():
            return False
        if rel=='release.image.json' and rev!=ops.REV:
            data = json.loads(item.read_text())
            tag = data['services'][WEB]['image']
            if data=={'services':{WEB:{'image':tag}}} and tag=='lumapos-release:'+app.parent.name:
                continue
        if rel not in expected or git('hash-object','--no-filters',str(item))!=expected[rel]:
            return False
        files.add(rel)
    if files != set(expected):
        return False
    with tarfile.open(archive,'r:') as tar:
        entries = set()
        for member in tar:
            if member.isdir():
                continue
            if not member.isfile() or member.name not in files or member.name in entries:
                return False
            path = app/member.name
            if member.size!=path.stat().st_size or tar.extractfile(member).read()!=path.read_bytes():
                return False
            entries.add(member.name)
    return entries == files


def unchanged(info, before, totals, rev):
    web,db=inspect(WEB),inspect(DB)
    for old,new in ((info[3],web),(info[4],db)):
        need(old['Id']==new['Id'] and old['State']['StartedAt']==new['State']['StartedAt'],
             'Container berganti atau dimulai ulang. Periksa auto-heal.')
    need(not web['State']['Running'] and status(DB,True)==(14,0,0),'Web atau transaksi aktif lagi.')
    need(sql(DB,TOTALS,timeout=120)==totals and CONFIG.read_bytes()==before and git('rev-parse','HEAD')==rev,
         'Data, konfigurasi atau kode berubah.')
    need(sql(DB,"SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND backend_type='client backend' AND pid<>pg_backend_pid()")=='0',
         'Ada koneksi lain ke database.')


def deploy(mode):
    info=ops.discover()
    project,active,files,web,db=info
    live=identity(web)
    validate_web(live,identity(db))
    need(not CONFIG.is_symlink() and CONFIG.is_file() and (active/'.env.local').resolve()==CONFIG,
         'Gunakan checkout asal yang berisi .env.local aktif.')
    need(not git('ls-files','.env.local') and git('check-ignore','.env.local')=='.env.local',
         'Konfigurasi wajib privat dan diabaikan Git.')
    rev=git('rev-parse','HEAD')
    need(git('branch','--show-current')=='main','Gunakan main.')
    need(not git('-c','core.fileMode=false','status','--porcelain','--untracked-files=normal'),
         'Ada perubahan lokal. Periksa git status, jangan reset paksa.')
    current=status()
    need(current[0]==14,'Diperlukan skema 14 yang sudah diverifikasi.')
    pending=plan(DB)
    if mode in ('check','update') and sql(DB,"SELECT to_regclass('public.payment_requests') IS NOT NULL")=='t':
        need(sql(DB,"SELECT count(*) FROM public.payment_requests WHERE state IN ('creating','pending','review')")=='0',
             'Selesaikan pembayaran gateway kasir lama di versi aktif sebelum beralih ke QRIS toko.')
    tag='lumapos-main:'+rev
    target=live
    adopting=active.resolve()!=ROOT
    if adopting:
        need(active.parent.parent.resolve()==LEGACY.resolve() and active.name=='app',
             'Lokasi web lama tidak dikenali.')
        ops.verify()
    elif mode!='rollback':
        target=check_config(info,web['Config']['Image'])
        verify(info,web['Image'])
    if mode in ('check','update'):
        mfa_key = (target.get('AUTH_MFA_KEY') or '').strip()
        need(not mfa_key or bool(re.fullmatch('[0-9a-fA-F]{64}',mfa_key)), 'AUTH_MFA_KEY perlu 64 digit hex.')
        need(not mfa_key or mfa_key not in (target.get('AUTH_SECRET'),target.get('PLATFORM_ADMIN_PASSWORD')),
             'Gunakan kunci Authenticator yang berbeda dari sandi dan kunci sesi.')
        need(not live.get('AUTH_MFA_KEY') or live['AUTH_MFA_KEY'].strip()==mfa_key,
             'Kunci Authenticator berubah. Pertahankan AUTH_MFA_KEY lama agar akun tidak terkunci.')
    changed=env_config.changed_settings(target,live)
    if changed:
        print('Pengaturan belum aktif:', ', '.join(changed))
    missing=[]
    if mode in ('check','update'):
        _,missing=env_config.supplement(CONFIG.read_bytes())
        if missing:
            print('Opsi template yang belum tercantum:', ', '.join(missing))
        for issue in env_config.payment_report(target):
            print('PERIKSA.',issue)
    print('Git main',rev[:10], '· migrasi baru',len(pending))
    if mode=='check':
        print('Pemeriksaan selesai. Belum pindah ke main.' if adopting else 'Pemeriksaan selesai.')
        return
    synced=not adopting and web['Config']['Image']==tag and image_id(tag)==web['Image'] and not pending
    template_only=synced and mode=='update' and not changed and bool(missing)
    if mode in ('verify','ready','launch','cleanup') or (synced and mode=='update' and not changed and not missing):
        need(synced,'Web belum sesuai main. Jalankan bash update.sh.')
        print('Web aktif sesuai GitHub main',rev[:10])
        if mode in ('ready','launch'):
            need(not changed, 'Konfigurasi web belum diterapkan. Jalankan bash update.sh.')
            from scripts import readiness
            history=readiness.check(ROOT, BACKUPS, live, web, db)
            if mode=='launch':
                readiness.launch(ROOT, live, history)
            else:
                print('Pemeriksaan teknis lulus. Tinjau temuan historis dan jalankan uji operasional sebelum membuka kasir.')
        if mode=='cleanup':
            clean_legacy()
        return
    if not template_only:
        need(current==(14,0,0),'Selesaikan shift dan pengajuan terlebih dahulu.')
    need(sys.stdin.isatty(),'Gunakan terminal interaktif.')
    need(not BACKUPS.is_symlink(), 'Periksa lokasi cadangan.')
    BACKUPS.mkdir(parents=True,exist_ok=True,mode=0o700)
    fallback=BACKUPS/'rollback-main.json'
    oldtag='lumapos-fallback:'+web['Image'].split(':')[-1]
    if mode=='rollback':
        need(not adopting and not pending and fallback.is_file(),'Tidak ada rollback yang sesuai.')
        previous=json.loads(fallback.read_text())
        need(previous['db']==db['Id'] and previous['new']==web['Image'] and previous['project']==project,
             'Target rollback tidak sesuai instalasi.')
        tag=previous['tag']
        need(image_id(tag)==previous['old'],'Image rollback berbeda.')
    need(shutil.disk_usage(BACKUPS).free>1024**3,'Ruang cadangan kurang dari 1 GiB.')
    if template_only:
        print('Hanya mencadangkan .env.local dan menambah komentar. Web tetap berjalan.')
    else:
        print('Pastikan sinkronisasi offline selesai, kasir dan penulis lain berhenti, auto-heal dijeda.')
        print('Web berhenti sementara untuk backup dan penggantian. Database tidak dibuat ulang.')
    phrase='KEMBALI' if mode=='rollback' else 'UPDATE'
    need(input('Ketik '+phrase+' untuk lanjut: ').strip()==phrase,'Dibatalkan. Web tetap aktif.')
    folder=Path(tempfile.mkdtemp(prefix=time.strftime('main-%Y%m%d-%H%M%S-'),dir=BACKUPS))
    print('Cadangan privat:',folder,flush=True)
    original=CONFIG.read_bytes()
    write_atomic(folder/'.env.local',original)
    prepared=private_config(original.decode(),live).encode() if adopting else original
    if mode=='update':
        prepared,added=env_config.supplement(prepared)
        if added:
            print('Menambahkan',len(added),'baris opsi nonaktif. Nilai baru tidak diisi otomatis.')
    need(CONFIG.read_bytes()==original,'Konfigurasi berubah. Ulangi pemeriksaan.')
    if prepared!=original:
        write_atomic(CONFIG,prepared)
    try:
        effective=check_config(info,tag)
        if not adopting and mode=='update':
            need(effective==target, 'Konfigurasi web berubah saat update. Periksa .env.local.')
    except BaseException:
        if prepared!=original and CONFIG.read_bytes()==prepared:
            write_atomic(CONFIG,original)
        raise
    if template_only:
        print('Template dilengkapi. Tidak ada perubahan pada layanan.')
        return
    before=CONFIG.read_bytes()
    rebuild_contact = 'NEXT_PUBLIC_SUPPORT_EMAIL' in changed
    if mode=='update' and (not synced or rebuild_contact):
        # A management-only transition can reuse the verified live application image.
        safe_paths=('docs/','scripts/','README.md','update.py','update.sh','.gitignore','.dockerignore','docker-compose.yml')
        if adopting and not rebuild_contact and all(p.startswith(safe_paths[:2]) or p in safe_paths[2:]
                            for p in git('diff','--name-only',ops.REV,rev).splitlines()):
            run('docker','image','tag',web['Image'],tag)
            print('Image 10B terverifikasi digunakan kembali.')
        else:
            print('Membangun image dari main. Web lama masih aktif.',flush=True)
            compose(info,tag,'build',WEB,timeout=2400)
    new=image_id(tag)
    run('docker','image','tag',web['Image'],oldtag)
    state=dict(tag=oldtag,db=db['Id'],project=project,old=web['Image'],new=new,rev=rev)
    (folder/'state.json').write_text(json.dumps(state))
    check_config(info,tag)
    need(inspect(WEB)['Id']==web['Id'] and inspect(DB)['Id']==db['Id'] and status(DB,True)==current,
         'Kondisi berubah sebelum pemeliharaan.')
    swapping=False
    migrating=False
    try:
        run('docker','stop','--time','60',web['Id'],timeout=95)
        totals=sql(DB,TOTALS,timeout=120)
        unchanged(info,before,totals,rev)
        ops.backup(folder,db,ROOT,14,totals,lambda temp,sums: migrate(temp,pending,sums))
        unchanged(info,before,totals,rev)
        check_config(info,tag)
        if pending:
            migrating=True
            migrate(DB,pending,totals)
            migrating=False
        swapping=True
        activate(info,tag,new)
    except BaseException:
        if inspect(DB)['Id']==db['Id']:
            if migrating:
                print('Periksa transaksi migrasi sebelum menyalakan layanan. Jangan menimpa database.',file=sys.stderr)
            elif swapping:
                print('Pergantian gagal. Mengembalikan image sebelumnya tanpa menimpa database.',file=sys.stderr)
                activate(info,oldtag,web['Image'])
            elif inspect(WEB)['Id']==web['Id'] and not inspect(WEB)['State']['Running']:
                run('docker','start',web['Id'])
        raise
    if not synced or rebuild_contact or mode=='rollback':
        write_atomic(fallback,json.dumps(state).encode())
    print('Web sebelumnya dipulihkan.' if mode=='rollback' else 'Selesai. Web dari main '+rev[:10])
    if adopting:
        print('Kredensial aktif tersimpan di .env.local privat. Uji aplikasi sebelum membuka kasir.')
        try:
            clean_legacy()
        except (Halt,OSError,ValueError,KeyError,tarfile.TarError):
            print('Sebagian arsip dipertahankan. Pembersihan dapat diulang dengan bash update.sh cleanup.')


if __name__=='__main__':
    os.umask(0o077)
    try:
        need(len(sys.argv)==2 and sys.argv[1] in ('update','verify','ready','launch','check','rollback','cleanup'),
             'Jalankan bash update.sh.')
        if LEGACY.is_dir() and sys.argv[1] in ('update','rollback','cleanup'):
            need(not LEGACY.is_symlink(), 'Periksa lokasi rilis lama.')
            _, legacy_lock=ops.acquire_lock()
        deploy(sys.argv[1])
    except Halt as err:
        sys.exit('BERHENTI. '+str(err))
    except (KeyboardInterrupt,EOFError):
        sys.exit('Dibatalkan dari terminal. Periksa status sebelum mencoba lagi.')
    except (OSError,ValueError,KeyError,IndexError,TypeError,tarfile.TarError) as exc:
        sys.exit('BERHENTI. Periksa konfigurasi privat dan folder cadangan. '+type(exc).__name__)
