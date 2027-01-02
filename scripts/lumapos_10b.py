#!/usr/bin/env python3
"""LumaPOS 10B • PostgreSQL 16, Linux, Docker Compose v2. Untuk skema 14 gunakan bash update.sh.
check       Periksa tanpa mengubah layanan
deploy 13   Rilis dari skema 13 setelah konfirmasi
verify      Periksa image dan koneksi aplikasi
rollback    Kembali ke image sebelumnya dengan role terbatas dan skema 14
Jangan bagikan berkas konfigurasi, laporan QRIS atau cadangan.
"""
import argparse
import getpass
import warnings
import fcntl
import json
import os
import re
import secrets
import shutil
import subprocess as sp
import sys
import time
from pathlib import Path
from urllib.parse import urlsplit

REV = '496d96b5e5cff86cd37db4b418a25e9e6b3b6bdc'
TREE = 'f413595ad35f621f17271e819339666575ebbfd1'
BRANCH = 'main'
SITE = 'https://lumapos.digitune.web.id'

def valid_site(url):
    return bool(re.fullmatch(r'https?://[a-zA-Z0-9.-]+(?::[0-9]+)?', (url or '').strip().rstrip('/')))

def site_url(env=None):
    if env is not None:
        val = (env.get('NEXT_PUBLIC_SITE_URL') or '').strip().rstrip('/')
        if val:
            return val
    cfg = Path(__file__).resolve().parents[1] / '.env.local'
    if cfg.is_file() and not cfg.is_symlink():
        for raw in cfg.read_text(encoding='utf-8-sig').splitlines():
            s = raw.strip()
            if not s or s.startswith('#'):
                continue
            m = re.match(r'^(?:export\s+)?NEXT_PUBLIC_SITE_URL\s*=(.*)$', s)
            if m:
                v = m.group(1).strip()
                if len(v) >= 2 and v[0] == v[-1] and v[0] in ("'", '"'):
                    v = v[1:-1]
                elif ' #' in v:
                    v = v.split(' #', 1)[0].rstrip()
                v = v.strip().rstrip('/')
                if v:
                    return v
    return SITE
WEB, DB = 'lumapos-web', 'lumapos-db'
ENV = dict(os.environ, COMPOSE_ANSI='never')
for k in ('LUMAPOS_RESTORE_SUFFIX','LUMAPOS_RESTORE_EXTERNAL','COMPOSE_FILE','COMPOSE_PROJECT_NAME','COMPOSE_PROFILES','COMPOSE_ENV_FILES',
          'DOCKER_DEFAULT_PLATFORM','NEXT_PUBLIC_SITE_URL','NEXT_PUBLIC_ENABLE_DEMO_PREVIEW',
          'PLATFORM_DATABASE_URL','LUMAPOS_REQUIRE_RLS','DATABASE_URL','AUTH_DATABASE_URL','APP_DATABASE_URL','POSTGRES_USER','POSTGRES_PASSWORD',
          'POSTGRES_DB'):
    ENV.pop(k, None)

class Halt(Exception):
    pass

def need(ok, msg):
    if not ok:
        raise Halt(msg)

def run(*args, data=None, source=None, dest=None, timeout=90, env=None, label=None):
    """Never echo connection strings, SQL errors with row data, or config."""
    name = label or ' '.join(str(x) for x in args[:2])
    try:
        p = sp.run(args, env=env or ENV, input=data, stdin=source, stdout=dest or sp.PIPE,
                   stderr=sp.PIPE, timeout=timeout, check=False)
    except sp.TimeoutExpired:
        raise Halt('Batas waktu tercapai' + ' saat ' + name + '. Periksa proses di VPS.')
    if p.returncode:
        msg = p.stderr.decode(errors='replace')
        hint = ''
        for key, detail in [('permission denied','izin ditolak'),('No such container','container tidak ditemukan'),
                            ('No such object','container tidak ditemukan'),('No space left','ruang tidak cukup'),
                            ('Authentication failed','autentikasi Git gagal'),('not a git repository','folder bukan checkout Git')]:
            if key.lower() in msg.lower():
                hint = ' (' + detail + ')'
                break
        raise Halt(f'{name} gagal, kode {p.returncode}{hint}.')
    return (p.stdout or b'').decode().strip()

def inspect(container):
    return json.loads(run('docker','inspect','--type','container',container, label='Inspeksi '+container))[0]

def volume(info, path):
    matches = [m.get('Name') for m in info['Mounts'] if m['Destination']==path and m['Type']=='volume']
    need(len(matches)==1 and matches[0], 'Volume Docker standar tidak ditemukan pada '+path)
    return matches[0]

def identity(info):
    return dict(x.split('=',1) for x in info['Config']['Env'] if '=' in x)

def sql(container, statement, label='Pemeriksaan database', timeout=90):
    cmd = 'exec psql -X -qAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
    return run('docker','exec','-i',container,'sh','-ec',cmd,data=statement.encode(),timeout=timeout,label=label)

STATUS = """
BEGIN READ ONLY;
SET LOCAL statement_timeout='25s';
SELECT json_build_object(
 'pg',current_setting('server_version_num')::int/10000,
 'zone',current_setting('TimeZone'),
 'owner',EXISTS(SELECT FROM pg_class WHERE oid='public.orders'::regclass AND relowner=current_user::regrole),
 'base',to_regclass('public.platform_owner_whitelist') IS NOT NULL
    AND to_regprocedure('public.pay_ar_installment(uuid,uuid,uuid,numeric,uuid)') IS NOT NULL
    AND to_regprocedure('public.get_financial_statements(uuid,date,date,uuid)') IS NOT NULL
    AND to_regprocedure('public.get_financial_statements(uuid,date,date)') IS NULL,
 'open',(SELECT count(*) FROM public.cashier_shifts WHERE status='open'),
 'pending',(SELECT count(*) FROM public.approval_requests WHERE status='pending' AND expires_at>statement_timestamp()),
 'flags',json_build_array(
    to_regprocedure('public.outlet_in_scope(uuid,uuid)') IS NOT NULL,
    EXISTS(SELECT FROM pg_enum WHERE enumtypid='public.stock_movement_type'::regtype AND enumlabel='adjustment_in'),
    to_regprocedure('public.create_outlet_staff(uuid,uuid,text,text,public.staff_role,text,numeric,numeric)') IS NOT NULL,
    to_regclass('public.order_fifo_allocations') IS NOT NULL,
    to_regclass('public.idx_shift_logs_report') IS NOT NULL,
    to_regprocedure('public.expire_due_approvals(uuid,uuid)') IS NOT NULL,
    to_regprocedure('public.pos_approval(uuid,text,uuid,text,jsonb,uuid,text)') IS NOT NULL,
    to_regprocedure('public.change_owner_record(uuid,text,uuid,boolean,text,uuid)') IS NOT NULL,
    EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('public.get_owner_dashboard_overview(uuid,uuid,date,date)')
           AND strpos(prosrc,'''has_transactions''')>0),
    to_regclass('public.shift_log_posting_once') IS NOT NULL,
    to_regprocedure('public.platform_counts(uuid,uuid)') IS NOT NULL
     AND to_regprocedure('public.remove_staff_membership(uuid,uuid)') IS NOT NULL
     AND strpos(pg_get_functiondef('public.process_pos_checkout(jsonb)'::regprocedure),'settlement QRIS 1104')>0
     AND strpos(pg_get_functiondef('public.get_owner_dashboard_overview(uuid,uuid,date,date)'::regprocedure),'v_net_profit,v_prev_profit')>0
 ));
COMMIT;
"""

# Avoid exposing balances and customer/employee details in terminal output.
TOTALS = """
BEGIN READ ONLY;
SET LOCAL statement_timeout='90s';
SELECT business_id,outlet_id,kind,count(*),sum(val) FROM (
  SELECT business_id,outlet_id,'rekening-'||account_type::text AS kind,current_balance AS val FROM public.financial_accounts
  UNION ALL SELECT business_id,outlet_id,'stok',qty_on_hand FROM public.inventory_balances
  UNION ALL SELECT business_id,outlet_id,ledger_type::text,remaining_amount FROM public.ap_ar_ledgers
  UNION ALL SELECT business_id,outlet_id,'nota',net_amount FROM public.orders
  UNION ALL SELECT business_id,NULL,'debit',debit FROM public.journal_lines
  UNION ALL SELECT business_id,NULL,'kredit',credit FROM public.journal_lines
) t GROUP BY business_id,outlet_id,kind ORDER BY 1,2,3;
COMMIT;
"""

def status(container=DB, quiet=False):
    row = json.loads(sql(container,STATUS))
    flags = row['flags']
    last = 3 + sum(flags)
    if not quiet:
        print('PostgreSQL',row['pg'],'·',row['zone'],'· shift terbuka',row['open'],'· pengajuan aktif',row['pending'])
        print('Penanda 04–14',''.join('1' if x else '0' for x in flags))
    need(row['pg']==16 and row['zone']=='Asia/Jakarta', 'Diperlukan PostgreSQL 16 dengan zona Asia/Jakarta.')
    need(row['owner'] and row['base'], 'Periksa pemilik skema dan migrasi 01–03 dahulu.')
    need(len(flags)==11 and flags==sorted(flags,reverse=True),'Penanda migrasi terputus. Periksa riwayat migrasi.')
    return last,row['open'],row['pending']

def health(base):
    result = json.loads(run('curl','-fsS','--max-time','10',base+'/api/health',label='Pemeriksaan kesehatan'))
    need(result.get('status')=='ok' and result.get('database')=='connected'
         and result.get('service')=='lumapos-postgres-web','Web atau database belum sehat.')

def discover():
    for program in ('docker','curl'):
        need(shutil.which(program), 'Program tidak tersedia: '+program)
    run('docker','compose','version',label='Docker Compose v2')
    web,db = inspect(WEB),inspect(DB)
    labels = web['Config']['Labels']
    dl = db['Config']['Labels']
    project = labels.get('com.docker.compose.project')
    root = Path(labels.get('com.docker.compose.project.working_dir',''))
    files = [Path(f).name for f in labels.get('com.docker.compose.project.config_files','').split(',')]
    need(project and project==dl.get('com.docker.compose.project')
         and labels.get('com.docker.compose.service')==WEB and dl.get('com.docker.compose.service')==DB,
         'Nama layanan atau project Compose tidak cocok.')
    if files[-1]=='release.image.json':
        files=files[:-1]
    need(files==['docker-compose.yml'],
         'Konfigurasi Compose kustom. Gunakan docker-compose.yml standar.')
    need(root.is_absolute() and (root/'.env.local').is_file(),'Folder project atau .env.local tidak ditemukan.')
    need(web['State']['Running'] and db['State']['Running'],'Container web dan database harus berjalan.')
    suffix=identity(web).get('LUMAPOS_RESTORE_SUFFIX','')
    need(not suffix or (re.fullmatch(r'_restore_[0-9a-f]{16}',suffix) and
         identity(web).get('LUMAPOS_RESTORE_EXTERNAL')=='true'), 'Penanda volume pemulihan tidak valid.')
    need(volume(web,'/app/uploads')==project+'_lumapos_uploads'+suffix and
         volume(db,'/var/lib/postgresql/data')==project+'_lumapos_pgdata'+suffix,'Volume berbeda dari konfigurasi repo.')
    print('Compose standar terdeteksi · volume cocok.')
    return project,root,files,web,db

# Never report values or arbitrary user-controlled keys. Do not relax the
# final substring check, including for short or shared passwords.
WEB_KEYS = set("""
AUTH_SECRET PLATFORM_ADMIN_PASSWORD PLATFORM_ADMIN_USERNAME PLATFORM_ADMIN_EMAILS
NEXT_PUBLIC_SITE_URL NEXT_PUBLIC_ENABLE_DEMO_PREVIEW NEXT_PUBLIC_SUPPORT_EMAIL ADMIN_WHATSAPP NEXT_PUBLIC_ADMIN_WHATSAPP
NODE_OPTIONS NODE_ENV PORT HOSTNAME PG_POOL_MAX UPLOAD_DIR GEMINI_API_KEY GEMINI_MODEL
DATABASE_URL AUTH_DATABASE_URL APP_DATABASE_URL PLATFORM_DATABASE_URL LUMAPOS_REQUIRE_RLS
POSTGRES_PASSWORD
""".split())
REPLACED = {'DATABASE_URL','AUTH_DATABASE_URL','APP_DATABASE_URL','PLATFORM_DATABASE_URL',
            'POSTGRES_PASSWORD','LUMAPOS_REQUIRE_RLS'}
AUX_KEYS = {'PGPASSWORD','PGUSER','PGDATABASE','PGHOST','PGPORT','POSTGRES_USER','POSTGRES_DB',
            'POSTGRES_URL','POSTGRES_URL_NON_POOLING','DIRECT_URL','DB_PASSWORD','DEMO_ADMIN_PASSWORD'}

def conflicts(conf,secret):
    need(secret,'Kredensial DB tidak dapat diperiksa. Tahan rilis.')
    return {k for k,v in conf.items() if secret in str(v)}

def describe(keys):
    names=sorted(keys & (WEB_KEYS | AUX_KEYS))
    if keys - WEB_KEYS - AUX_KEYS:
        names.append('variabel tambahan ('+str(len(keys - WEB_KEYS - AUX_KEYS))+')')
    return ', '.join(names)

def diagnose(info):
    project,root,files,web,db=info
    secret=identity(db).get('POSTGRES_PASSWORD')
    # The old web legitimately has the old connection. Prefer the resolved
    # environment of the last interrupted preparation, after role overrides.
    conf=identity(web)
    source='web aktif, di luar variabel yang akan diganti'
    hits=conflicts(conf,secret)-REPLACED
    parent=Path.home()/'lumapos-releases'
    for folder in sorted(parent.glob('????????-??????-'+REV[:8]),reverse=True):
        app=folder/'app'
        override=folder/'release.image.json'
        log=folder/'progress.txt'
        if folder.is_symlink() or not log.is_file() or not override.is_file() or (folder/'state.json').exists():
            continue
        if 'target '+REV+' |' not in log.read_text() or not (app/'.env.local').is_file():
            continue
        if (app/'.env.local').resolve()!=(root/'.env.local').resolve():
            continue
        if not json.loads(override.read_text())['services'][WEB].get('environment',{}).get('LUMAPOS_REQUIRE_RLS'):
            continue
        cmd=['docker','compose','--project-directory',str(app),'-p',project,'--env-file',str((app/'.env.local').resolve())]
        for f in [app/file for file in files]+[override]:
            cmd+=['-f',str(f)]
        conf=json.loads(run(*cmd,'config','--format','json',label='Diagnosis Compose privat'))['services'][WEB]['environment']
        hits=conflicts(conf,secret)
        source='konfigurasi rilis tertunda '+folder.name
        break
    print('Sumber pemeriksaan:',source)
    print('Kecocokan kredensial:',describe(hits) if hits else 'tidak ditemukan')
    if hits:
        for key in ('AUTH_SECRET','PLATFORM_ADMIN_PASSWORD'):
            if key in hits:
                print(key,'memerlukan pemisahan dengan persetujuan saat deploy.')
        if hits & AUX_KEYS:
            print('Variabel tambahan database/demo yang cocok akan dikosongkan hanya pada web baru.')
        if hits - AUX_KEYS - {'AUTH_SECRET','PLATFORM_ADMIN_PASSWORD'}:
            raise Halt('Perlu tinjauan konfigurasi. Jangan bagikan nilai variabel.')
    return bool(hits)

def separate_credentials(target,secret,env):
    hits=conflicts(target,secret)-REPLACED
    if not hits:
        return
    print('Kecocokan sebelum build:',describe(hits))
    unsupported=hits-AUX_KEYS-{'AUTH_SECRET','PLATFORM_ADMIN_PASSWORD'}
    need(not unsupported,'Periksa variabel yang tidak bisa diganti otomatis: '+describe(unsupported))
    for key in hits & AUX_KEYS:
        env[key]=''
    if 'AUTH_SECRET' in hits:
        print('Mengganti AUTH_SECRET hanya di web baru membatalkan sesi lama. Semua pengguna harus login lagi.')
        need(input('Ketik GANTI SESI untuk menyetujui atau Enter untuk batal: ').strip()=='GANTI SESI',
             'Dibatalkan, sesi lama tetap berlaku.')
        env['AUTH_SECRET']=secrets.token_hex(48)
    if 'PLATFORM_ADMIN_PASSWORD' in hits:
        print('Kata sandi Super Admin web baru harus berbeda dari admin database.')
        print('Simpan kata sandi baru di pengelola sandi. Jangan kirim ke chat. Enter kosong untuk batal.')
        need(sys.stdin.isatty(),'Perlu terminal privat.')
        with warnings.catch_warnings():
            warnings.simplefilter('error', getpass.GetPassWarning)
            try:
                pw=getpass.getpass('Sandi baru Super Admin (16-72 karakter, tanpa spasi atau $): ')
                need(re.fullmatch(r'[!-#%-~]{16,72}',pw) and secret not in pw and pw!=target.get('AUTH_SECRET'),
                     'Sandi tidak sesuai atau sama dengan rahasia lain. Dibatalkan.')
                need(pw==getpass.getpass('Ulangi sandi baru: '),'Sandi berbeda. Dibatalkan.')
            except getpass.GetPassWarning:
                raise Halt('Input tersembunyi tidak tersedia. Gunakan SSH interaktif.')
        env['PLATFORM_ADMIN_PASSWORD']=pw
    print('Pemisahan berlaku pada konfigurasi rilis baru saja. Database dan .env.local asal tidak diubah.')

def validate_private(compose,env,secret,auth):
    svc=json.loads(run(*compose,'config','--format','json',label='Validasi koneksi privat'))['services'][WEB]
    conf=svc['environment']
    need(all(conf.get(k)==v for k,v in env.items()) and conf.get('AUTH_SECRET')==env.get('AUTH_SECRET',auth),
         'Koneksi privat gagal diterapkan.')
    hits=conflicts(conf,secret) | conflicts(svc['build']['args'],secret)
    need(not hits,'Kredensial DB masih terdeteksi pada '+describe(hits)+'. Tahan rilis.')

def check(diagnostic=False):
    info=discover()
    last,opened,pending=status()
    need(last in (13,14),'Hanya untuk skema 13 atau verifikasi skema 14.')
    print('Skema',last)
    if last==13:
        need(sql(DB,"SELECT count(*) FROM pg_roles WHERE rolname IN ('lumapos_app','lumapos_auth','lumapos_platform')")=='0',
             'Role sudah ada. Periksa kepemilikan dan izin sebelum melanjutkan.')
        need(not any(identity(info[3]).get(k) for k in ('AUTH_DATABASE_URL','PLATFORM_DATABASE_URL')),
             'Koneksi terpisah sudah ada. Tinjau konfigurasi dahulu.')
    health('http://127.0.0.1:3200')
    live_site = site_url(identity(info[3]))
    if live_site and live_site not in ('http://127.0.0.1:3200', 'http://localhost:3200'):
        health(live_site)
    print('Web lokal dan domain publik terhubung ke database.')
    free=shutil.disk_usage(Path.home()).free // (1024**2)
    print('Ruang kosong di lokasi cadangan',free,'MiB. Periksa juga ruang Docker untuk image dan pemulihan.')
    need(all(shutil.which(cmd) for cmd in ('git','tar')), 'Git dan tar diperlukan saat deployment.')

    flagged=diagnostic and last==13 and diagnose(info)
    if opened or pending:
        print('TUNDA. Selesaikan shift dan pengajuan aktif sebelum deployment.')
    elif flagged:
        print('Diagnosis selesai. Perlu pemisahan sebelum rilis. Tidak ada perubahan.')
    else:
        print('Pemeriksaan awal lulus. Tidak ada perubahan.')
    return info,(last,opened,pending)

def prepare(info, folder, tag):
    project,root,files,web,db=info
    app=folder/'app'
    envfile=(root/'.env.local').resolve()
    need(shutil.which('git') and shutil.which('tar'), 'Git dan tar diperlukan.')
    print('Menyiapkan salinan rilis', REV[:10], 'tanpa merge atau perubahan checkout aktif.')
    # Reuse the configured origin only in the original checkout. A release made
    # by this tool keeps a pointer to that directory, without copying credentials.
    repo=root
    if not (repo/'.git').exists() and (root.parent/'source-path').is_file():
        repo=Path((root.parent/'source-path').read_text().strip())
    if (repo/'.git').exists():
        git=['git','-C',str(repo)]
        (folder/'source-path').write_text(str(repo))
        remote='origin'
    else:
        repo=folder/'source.git'
        run('git','init','--bare','-q',str(repo))
        git=['git','-C',str(repo)]
        remote='https://github.com/vnzzgthb/lumapos.git'
    if sp.run([*git,'cat-file','-e',REV+'^{commit}'],env=ENV,stdout=sp.DEVNULL,stderr=sp.DEVNULL).returncode:
        run(*git,'fetch','--no-tags',remote,'refs/heads/'+BRANCH,timeout=300,
            label='Git fetch main. Periksa akses repo pada VPS')
    need(run(*git,'rev-parse',REV+'^{tree}')==TREE,'Isi rilis tidak sesuai.')
    app.mkdir()
    archive=folder/'release.tar'
    run(*git,'archive','--output='+str(archive),REV)
    run('tar','-xf',str(archive),'-C',str(app))
    (app/'.env.local').symlink_to(envfile)
    override=folder/'release.image.json'
    override.write_text(json.dumps({'services':{WEB:{'image':tag}}}))
    compose=['docker','compose','--project-directory',str(app),'-p',project,'--env-file',str(envfile)]
    for file in files:
        compose += ['-f',str(app/file)]
    compose += ['-f',str(override)]
    cfg=json.loads(run(*compose,'config','--format','json',label='Validasi Compose'))
    svc=cfg['services'][WEB]
    args=svc['build']['args']
    target_site = (args.get('NEXT_PUBLIC_SITE_URL') or '').rstrip('/')
    need(valid_site(target_site) and target_site == (svc['environment'].get('NEXT_PUBLIC_SITE_URL') or '').rstrip('/') and
         str(args['NEXT_PUBLIC_ENABLE_DEMO_PREVIEW']).lower()=='false',
         'Sesuaikan NEXT_PUBLIC_SITE_URL dan nonaktifkan mode demo di .env.local.')
    for service,path,old in [(WEB,'/app/uploads',web),(DB,'/var/lib/postgresql/data',db)]:
        names=[v['source'] for v in cfg['services'][service]['volumes'] if v['target']==path and v['type']=='volume']
        need(len(names)==1 and cfg['volumes'][names[0]]['name']==volume(old,path),
             'Nama volume tujuan berubah. Batalkan.')
    target=svc['environment']
    current=identity(web)
    db_env=identity(db)
    need(target.get('AUTH_SECRET') and target.get('AUTH_SECRET')==current.get('AUTH_SECRET'),
         'Konfigurasi sesi berbeda dari container aktif.')
    for k in ('APP_DATABASE_URL','AUTH_DATABASE_URL'):
        if current.get(k) and not target.get(k):
            raise Halt('Konfigurasi koneksi terpisah hilang. Periksa .env.local.')
    for k in ('DATABASE_URL','AUTH_DATABASE_URL'):
        need((target.get(k) or '')==(current.get(k) or ''), 'Koneksi database berubah. Verifikasi di staging dahulu.')
        if target.get(k):
            parsed=urlsplit(target[k])
            need(parsed.hostname==DB and parsed.port in (None,5432) and
                 parsed.path=='/'+db_env['POSTGRES_DB'], 'Database tujuan berbeda dari database cadangan.')
    need(svc.get('image')==tag and not cfg['services'][DB].get('profiles'),'Konfigurasi image berbeda.')
    need(re.fullmatch('[A-Za-z_][A-Za-z0-9_]*',db_env['POSTGRES_DB']), 'Nama database nonstandar.')
    keys={'DATABASE_URL':'lumapos_app','AUTH_DATABASE_URL':'lumapos_auth','PLATFORM_DATABASE_URL':'lumapos_platform'}
    env={k:f"postgresql://{role}:{secrets.token_hex(32)}@{DB}:5432/{db_env['POSTGRES_DB']}" for k,role in keys.items()}
    env.update(POSTGRES_PASSWORD='',APP_DATABASE_URL=env['DATABASE_URL'],LUMAPOS_REQUIRE_RLS='true')
    secret=db_env.get('POSTGRES_PASSWORD')
    separate_credentials(target,secret,env)
    override.write_text(json.dumps({'services':{WEB:{'image':tag,'environment':env}}}))
    validate_private(compose,env,secret,current['AUTH_SECRET'])
    print('Pemeriksaan kredensial web baru lulus.')
    print('Membangun image web. Layanan lama tetap berjalan.',flush=True)
    run(*compose,'build',WEB,timeout=2400,label='Build image lumapos-web')
    image=run('docker','image','inspect','--format','{{.Id}}',tag)
    need(image.startswith('sha256:'),'Image rilis tidak ditemukan.')
    validate_private(compose,env,secret,current['AUTH_SECRET'])
    return app,compose,image

def migration_sql(app, live):
    env=json.loads((app.parent/'release.image.json').read_text())['services'][WEB]['environment']
    parts=["BEGIN;", "SET LOCAL lock_timeout='5s';", "SET LOCAL password_encryption='scram-sha-256';"]
    for key,role in [('DATABASE_URL','lumapos_app'),('AUTH_DATABASE_URL','lumapos_auth'),('PLATFORM_DATABASE_URL','lumapos_platform')]:
        parsed=urlsplit(env[key])
        password=parsed.password if live else secrets.token_hex(32)
        need(parsed.username==role and re.fullmatch('[0-9a-f]{64}',password or ''),'Role rilis tidak valid.')
        parts.append(f"CREATE ROLE {role} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD '{password}';")
    for name in ['init/14-profit-and-qris.sql','admin/auth-role.sql','admin/runtime-roles.sql']:
        source=(app/'db'/name).read_text()
        need(source.count('\nBEGIN;')==1 and source.count('\nCOMMIT;')==1 and source.rstrip().endswith('COMMIT;'),
             'Struktur transaksi SQL berbeda.')
        parts.append(source.replace('\nBEGIN;','\n').replace('\nCOMMIT;','\n'))
    return '\n'.join(parts+['COMMIT;'])

def migrate(container,app,last,totals,journal=None):
    need(last==13 and status(container,True)==(13,0,0),'Periksa kondisi pra-migrasi.')
    sql(container,(app/'db/admin/check-release-13.sql').read_text(),'Pemeriksaan skema 13')
    if journal:
        journal('mulai SQL 14 dan role')
    sql(container,migration_sql(app,container==DB),'14-profit-and-qris.sql',900)
    need(status(container,True)==(14,0,0),'Penanda skema 14 tidak lengkap atau ada aktivitas.')
    need(sql(container,TOTALS,timeout=120)==totals,'Agregat cabang berubah. Periksa cadangan.')
    print('Skema 14, RLS dan agregat cocok.',flush=True)
    if journal:
        journal('selesai SQL 14 dan role')

def backup(folder, db, app, last, totals, rehearsal=None):
    dump=folder/'database.dump'
    uploads=folder/'uploads.tar'
    with dump.open('xb') as out:
        run('docker','exec',DB,'sh','-ec',
            'exec pg_dump -Fc -U "$POSTGRES_USER" -d "$POSTGRES_DB"',dest=out,timeout=3600,label='Backup PostgreSQL')
    with uploads.open('xb') as out:
        run('docker','cp',WEB+':/app/uploads/.','-',dest=out,timeout=3600,label='Backup uploads')
    need(dump.stat().st_size>0 and uploads.stat().st_size>=1024, 'Berkas cadangan tidak lengkap.')
    run('tar','-tf',str(uploads),dest=sp.DEVNULL,timeout=900,label='Validasi arsip uploads')
    print('Menguji pemulihan dan migrasi pada PostgreSQL sementara tanpa jaringan.',flush=True)
    temp=run('docker','run','-d','--rm','--network','none','-e','POSTGRES_USER=postgres',
             '-e','POSTGRES_DB=restore_test','-e','TZ=Asia/Jakarta','-e','POSTGRES_PASSWORD',
             db['Image'],env=dict(ENV,POSTGRES_PASSWORD=secrets.token_urlsafe(36)),label='PostgreSQL sementara')
    need(re.fullmatch('[0-9a-f]{64}',temp) and temp!=db['Id'],'ID container uji tidak valid.')
    try:
        for _ in range(90):
            try:
                run('docker','exec',temp,'pg_isready','-h','127.0.0.1','-U','postgres','-d','restore_test',timeout=8)
                break
            except Halt:
                time.sleep(1)
        else:
            raise Halt('PostgreSQL sementara belum siap.')
        if last == 14:
            # pg_restore also restores RLS policies referencing these roles.
            sql(temp,'CREATE ROLE lumapos_app NOLOGIN; CREATE ROLE lumapos_auth NOLOGIN; CREATE ROLE lumapos_platform NOLOGIN;')
        with dump.open('rb') as src:
            run('docker','exec','-i',temp,'pg_restore','-U','postgres','-d','restore_test',
                '--no-owner','--no-privileges','--exit-on-error',source=src,timeout=3600,label='Uji pemulihan')
        need(status(temp,True)==(last,0,0) and sql(temp,TOTALS,timeout=120)==totals,
             'Data hasil pemulihan tidak cocok.')
        if rehearsal is not None:
            rehearsal(temp,totals)
        else:
            migrate(temp,app,last,totals)
    finally:
        run('docker','stop',temp,timeout=120,label='Menghentikan database sementara')

def verify(release=None):
    if release:
        image,project,original_db,upload=release
        web=inspect(WEB)
        need(web['Image']==image and web['Config']['Labels'].get('com.docker.compose.project')==project,
             'Image atau proyek web aktif tidak cocok.')
        need(inspect(DB)['Id']==original_db and volume(web,'/app/uploads')==upload,
             'Container database atau volume uploads berubah.')
    need(status(DB,True)[0]==14,'Penanda skema 14 belum lengkap.')
    current=inspect(WEB)
    env=identity(current)
    need(not conflicts(env,identity(inspect(DB)).get('POSTGRES_PASSWORD')),'Tahan transaksi. Periksa isolasi kredensial web aktif.')
    need(env.get('LUMAPOS_REQUIRE_RLS')=='true' and not env.get('POSTGRES_PASSWORD'),'Konfigurasi aplikasi berbeda.')
    need(all(urlsplit(env.get(k,'')).username==role for k,role in [
        ('DATABASE_URL','lumapos_app'),('AUTH_DATABASE_URL','lumapos_auth'),('PLATFORM_DATABASE_URL','lumapos_platform')]),
        'Periksa nama role runtime.')
    log=Path(current['Config']['Labels']['com.docker.compose.project.working_dir']).parent/'progress.txt'
    need(('target '+REV+' |') in log.read_text() and ('image baru '+current['Image']) in log.read_text(),
         'Image aktif berbeda dari log rilis.')
    targets = ['http://127.0.0.1:3200']
    pub = site_url(env)
    if pub and pub not in ('http://127.0.0.1:3200', 'http://localhost:3200'):
        targets.append(pub)
    for base in targets:
        for attempt in range(20):
            try:
                health(base)
                break
            except (Halt,ValueError):
                if attempt==19:
                    raise Halt('Pemeriksaan kesehatan gagal pada '+base)
                time.sleep(3)
    print('Skema 14, web lokal dan domain publik terverifikasi.')
    print('Uji login pemilik dan kasir, cabang, stok, saldo dan laporan sebelum membuka kasir.')

def acquire_lock():
    need(sys.stdin.isatty(),'Jalankan dari terminal interaktif.')
    parent=Path.home()/'lumapos-releases'
    parent.mkdir(mode=0o700,exist_ok=True)
    lock=(parent/'.deploy.lock').open('a')
    try:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    except BlockingIOError:
        raise Halt('Deployment lain sedang berjalan.')
    return parent,lock

def deploy(last):
    parent,lock=acquire_lock()
    info,result=check()
    need(last==13,'Hanya dari skema 13.')
    need(result==(last,0,0),'Nomor migrasi berbeda atau masih ada shift/pengajuan aktif.')
    project,root,files,web,db=info
    need(root.resolve() not in (parent.resolve(), *parent.resolve().parents),'Simpan rilis di luar checkout aplikasi.')
    stamp=time.strftime('%Y%m%d-%H%M%S')
    folder=parent/(stamp+'-'+REV[:8])
    folder.mkdir(mode=0o700)
    print('Folder privat rilis dan cadangan',folder)
    log=folder/'progress.txt'
    def record(message):
        with log.open('a') as out:
            out.write(time.strftime('%FT%T%z ')+message+'\n')
    old_tag='lumapos-previous:'+stamp
    tag='lumapos-release:'+stamp+'-'+REV[:8]
    record('target '+REV+' | image lama '+web['Image']+' | project '+project)
    record('folder lama '+str(root)+' | skema awal '+str(last))
    app,compose,image=prepare(info,folder,tag)
    record('image baru '+image)
    (folder/'state.json').write_text(json.dumps(dict(rev=REV,old=web['Image'],image=image,project=project,
        db=db['Id'],upload=volume(web,'/app/uploads'),files=files)))
    print('Nonaktifkan pemulihan otomatis web saat pemeliharaan. Jangan lanjut jika kasir masih aktif.')
    print('Pastikan sinkronisasi offline tuntas, semua penulis lain berhenti dan waktu pemeliharaan disetujui.')
    print('Web akan berhenti selama backup, uji pemulihan dan migrasi. Jika migrasi gagal, web tetap berhenti.')
    phrase='RILIS '+REV[:8]
    need(input('Ketik '+phrase+' untuk lanjut: ').strip()==phrase,'Dibatalkan sebelum penghentian layanan.')
    need(inspect(WEB)['Id']==web['Id'] and inspect(DB)['Id']==db['Id'] and status(DB,True)==result,
         'Kondisi telah berubah. Ulangi pemeriksaan.')
    env=json.loads((folder/'release.image.json').read_text())['services'][WEB]['environment']
    validate_private(compose,env,identity(db).get('POSTGRES_PASSWORD'),identity(web)['AUTH_SECRET'])
    run('docker','image','tag',web['Image'],old_tag)
    record('salinan tag image lama '+old_tag)
    changed=False
    try:
        run('docker','stop','--time','60',web['Id'],timeout=95,label='Menghentikan web lama')
        need(status(DB,True)==result,'Shift atau pengajuan baru terdeteksi.')
        totals=sql(DB,TOTALS,timeout=120)
        backup(folder,db,app,last,totals)
        with (folder/'qris-private.csv').open('xb') as out:
            cmd='exec psql -X -q --csv -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
            run('docker','exec','-i',DB,'sh','-ec',cmd,data=(app/'db/admin/qris-review.sql').read_bytes(),
                dest=out,label='Laporan privat QRIS')
        record('backup dan uji pemulihan lulus')
        w,d=inspect(WEB),inspect(DB)
        need(d['Id']==db['Id'],'Container database berganti.')
        need(w['Id']==web['Id'],'Container web berganti.')
        need(d['State'].get('StartedAt')==db['State'].get('StartedAt'),'Database dimulai ulang.')
        need(not w['State']['Running'],'Web aktif kembali. Periksa auto-heal.')
        need(w['State'].get('StartedAt')==web['State'].get('StartedAt'),'Web sempat dimulai ulang.')
        version,opened,pending=status(DB,True)
        need(version==last,'Skema berubah.')
        need(not opened,'Jumlah shift berubah.')
        need(not pending,'Jumlah pengajuan berubah.')
        need(sql(DB,TOTALS,timeout=120)==totals,'Agregat cabang berbeda.')
        need(sql(DB,"SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND backend_type='client backend' AND pid<>pg_backend_pid()")=='0','Ada klien database lain. Tunda migrasi.')
        need(run('docker','image','inspect','--format','{{.Id}}',tag)==image,'Tag image berubah.')
        changed=True
        migrate(DB,app,last,totals,record)
        record('mulai pergantian web')
        run(*compose,'up','-d','--no-deps','--no-build','--pull','never','--force-recreate',WEB,
            timeout=240,label='Menjalankan web rilis')
        verify((image,project,db['Id'],volume(web,'/app/uploads')))
        record('verifikasi selesai')
        print('Folder aplikasi aktif',app)
        print('Pertahankan folder ini dan berkas .env.local awal. Simpan cadangan di tempat aman.')
    except BaseException:
        if not changed:
            print('Migrasi produksi belum dimulai. Memastikan web lama aktif.',file=sys.stderr)
            if inspect(DB)['Id']==db['Id'] and inspect(WEB)['Id']==web['Id'] and not inspect(web['Id'])['State']['Running']:
                run('docker','start',web['Id'],label='Mengaktifkan web lama')
        else:
            print('Migrasi sudah dimulai. Tahan transaksi, periksa progress.txt dan status layanan.',file=sys.stderr)
            print('Jangan pulihkan cadangan secara otomatis atau ulangi dari awal.',file=sys.stderr)
        raise

def rollback(folder):
    # Web only. Never replay a dump, undo the journal or return the web to a superuser.
    need(sys.stdin.isatty(),'Perlu terminal interaktif.')
    parent,lock=acquire_lock()
    folder=Path(folder).resolve()
    need(folder.parent==parent.resolve() and folder.name.endswith('-'+REV[:8]),'Folder rilis salah.')
    state=json.loads((folder/'state.json').read_text())
    app=folder/'app'
    need(state['rev']==REV and inspect(DB)['Id']==state['db'],'Database atau rilis berbeda.')
    web=inspect(WEB)
    need(web['Image']==state['image'] and volume(web,'/app/uploads')==state['upload']
         and web['Config']['Labels'].get('com.docker.compose.project.working_dir')==str(app),
         'Web lain aktif. Periksa manual.')
    need(status(DB,True)==(14,0,0),'Periksa skema, shift dan pengajuan dahulu.')
    old=state['old']
    need(run('docker','image','inspect','--format','{{.Id}}',old)==old,'Image lama tidak ada.')
    print('Hanya web lama. Skema 14 dan role terbatas tetap. Tahan kasir, QRIS, pengelolaan staf dan Super Admin.')
    need(input('Ketik KEMBALI '+REV[:8]+': ').strip()=='KEMBALI '+REV[:8],'Dibatalkan.')
    config=json.loads((folder/'release.image.json').read_text())
    config['services'][WEB]['image']=old
    override=folder/'rollback.image.json'
    override.write_text(json.dumps(config))
    cmd=['docker','compose','--project-directory',str(app),'-p',state['project'],'--env-file',str(app/'.env.local')]
    for path in [app/f for f in state['files']]+[override]:
        cmd+=['-f',str(path)]
    svc=json.loads(run(*cmd,'config','--format','json'))['services'][WEB]
    need(not conflicts(svc['environment'],identity(inspect(DB)).get('POSTGRES_PASSWORD')),'Kredensial DB terdeteksi. Rollback dibatalkan.')
    need(svc['image']==old and not svc['environment'].get('POSTGRES_PASSWORD') and all(
        identity(web).get(k)==svc['environment'].get(k) for k in ('DATABASE_URL','AUTH_DATABASE_URL','PLATFORM_DATABASE_URL','AUTH_SECRET')),
        'Konfigurasi rollback berubah.')
    need(inspect(WEB)['Id']==web['Id'] and inspect(DB)['Id']==state['db'] and status(DB,True)==(14,0,0),'Kondisi berubah.')
    run(*cmd,'up','-d','--no-deps','--no-build','--pull','never','--force-recreate',WEB,timeout=240)
    need(inspect(WEB)['Image']==old,'Image lama belum aktif.')
    pub = site_url(identity(web))
    for attempt in range(20):
        try:
            health('http://127.0.0.1:3200')
            if pub and pub not in ('http://127.0.0.1:3200', 'http://localhost:3200'):
                health(pub)
            break
        except (Halt,ValueError):
            if attempt==19:
                raise Halt('Periksa web lama, tahan transaksi.')
            time.sleep(3)
    print('Web lama merespons. Periksa akses dan fungsi sebelum membuka transaksi. Database tidak dipulihkan.')

def main():
    os.umask(0o077)
    parser=argparse.ArgumentParser(description=__doc__,formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('mode',nargs='?',default='check',choices=('check','verify','deploy','rollback'))
    parser.add_argument('last',nargs='?',help='13 untuk deploy atau folder rilis untuk rollback')
    args=parser.parse_args()
    need(all(re.fullmatch('[0-9a-f]{40}',x) for x in (REV,TREE)),'Gunakan salinan rilis terkunci.')
    print('LumaPOS 10B · pemeriksaan privat v2 ·',REV[:8])
    if args.mode=='rollback':
        need(args.last,'Sertakan folder rilis.')
        rollback(args.last)
    elif args.mode=='deploy':
        need(args.last=='13','Hanya untuk skema 13.')
        deploy(int(args.last))
    else:
        need(args.last is None,'Nomor migrasi hanya untuk mode deploy.')
        if args.mode=='verify':
            discover()
            verify()
        else:
            _,result=check(diagnostic=True)
            if result[1] or result[2]:
                return 2
    return 0

if __name__=='__main__':
    try:
        sys.exit(main())
    except Halt as error:
        print('BERHENTI.',error,file=sys.stderr)
        sys.exit(1)
    except (EOFError,KeyboardInterrupt):
        print('Dibatalkan dari terminal.',file=sys.stderr)
        sys.exit(130)
    except (OSError,ValueError,KeyError,IndexError,TypeError) as error:
        print('BERHENTI. Periksa konfigurasi lokal dan izin akses.',type(error).__name__,file=sys.stderr)
        sys.exit(1)
