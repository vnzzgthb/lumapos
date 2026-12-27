"""Recover a trusted daily pair into new volumes. Never overwrite the source volumes."""
from contextlib import contextmanager
import gzip
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import sys
import tarfile
import tempfile
import time
from urllib.parse import unquote, urlsplit
import zlib

import update as up
from scripts import daily_backup as daily
from scripts import lumapos_10b as ops
from scripts.lumapos_10b import DB, WEB, Halt, need, run, inspect, identity, volume, sql, status, TOTALS

ROOT, CONFIG, BACKUPS = up.ROOT, up.CONFIG, up.BACKUPS
PENDING = ROOT / '.git/lumapos-restore.pending'
DATA, UPLOAD = '/var/lib/postgresql/data', '/app/uploads'
STAMP = daily.STAMP
RESERVE = 1024**3
ROLES = ('DATABASE_URL','AUTH_DATABASE_URL','PLATFORM_DATABASE_URL')
SUMMARY = """SELECT json_build_object('usaha',count(*),'nota',(SELECT count(*) FROM public.orders),
    'cabang',(SELECT count(*) FROM public.outlets),'produk',(SELECT count(*) FROM public.products))
    FROM public.businesses"""
BUSINESSES = 'SELECT id FROM public.businesses ORDER BY id'


def pairs():
    # A custom source must never move the rollback directory.
    source = Path(os.environ.get('BACKUP_DIR') or BACKUPS)
    need(source.is_dir() and not source.is_symlink(), 'Periksa folder lumapos-backups.')
    files = {}
    for path in source.iterdir():
        m = re.fullmatch(r'lumapos-(db|uploads)-('+STAMP+r')\.(sql|tar)\.gz', path.name)
        if not m or (m[1]=='db') != (m[3]=='sql'):
            continue
        if path.is_file() and not path.is_symlink() and path.stat().st_size:
            files.setdefault(m[2], {})[m[1]]=path
    return {stamp:(group['db'],group['uploads']) for stamp,group in sorted(files.items(),reverse=True)
            if len(group)==2}


def choose(mode, stamp):
    options=pairs()
    need(options, 'Tidak ada pasangan backup harian lengkap.')
    if mode=='verify' and not stamp:
        stamp=next(iter(options))
    if not stamp:
        print('Backup harian · waktu server · ukuran terkompresi')
        for i,(key,paths) in enumerate(options.items(),1):
            has_digest = daily.names(paths[0].parent,key)[2].is_file()
            print(f'{i:2}. {key}   {sum(p.stat().st_size for p in paths)/1024:.1f} KiB',
                  '· ada SHA-256' if has_digest else '· tanpa SHA-256')
        if mode=='list':
            return None
        need(sys.stdin.isatty(),'Pilih di terminal atau berikan waktu untuk check.')
        index=input('Nomor backup (Enter untuk batal): ').strip()
        need(index.isdecimal() and 1<=int(index)<=len(options),'Dibatalkan.')
        stamp=list(options)[int(index)-1]
    need(stamp in options,'Pasangan tidak lengkap atau waktu tidak valid.')
    return stamp,options[stamp]


def free(path):
    return shutil.disk_usage(path).free - RESERVE


def unpack(source, target):
    # Read gzip all the way through its trailer. Limit temporary disk consumption.
    before=source.stat()
    daily.safe_file(source)
    with gzip.open(source,'rb') as src, target.open('xb') as out:
        while True:
            chunk=src.read(1024*1024)
            if not chunk:
                break
            need(free(target)>len(chunk),'Ruang tidak cukup untuk menyiapkan backup.')
            out.write(chunk)
    after=source.stat()
    need((before.st_ino,before.st_size,before.st_mtime_ns)==(after.st_ino,after.st_size,after.st_mtime_ns),
         'Berkas backup berubah saat dibaca.')


def prepare(paths, folder):
    dump, raw, clean = (folder/name for name in ('database.sql','raw.tar','files.tar'))
    unpack(paths[0],dump)
    with dump.open('rb') as f:
        header=f.read(4096)
        f.seek(max(0,dump.stat().st_size-4096))
        daily.check_sql(header,f.read())
    unpack(paths[1],raw)
    count=0
    # Strip the outer uploads directory, original owners and untrusted headers.
    with tarfile.open(raw,'r:') as src, tarfile.open(clean,'x:') as dst:
        for item,relative in daily.members(src):
            need(item.size<free(folder),'Periksa ukuran unggahan.')
            entry=tarfile.TarInfo(relative)
            entry.size=item.size
            entry.mode=0o600
            dst.addfile(entry,src.extractfile(item))
            count+=1
        daily.check_end(src.fileobj,src.offset)
    raw.unlink()
    print('SQL dan arsip terbaca. Jumlah file unggahan:',count,flush=True)
    return dump,clean


def configure(container, web, rehearsal):
    # The daily dump omits ACLs and role definitions. Never expose a role password in argv.
    for key in ROLES:
        role=up.CONNECTIONS[key]
        password=secrets.token_hex(32) if rehearsal else unquote(urlsplit(web[key]).password)
        need(re.fullmatch(r'[0-9a-f]{64}',password),'Diperlukan sandi role standar instalasi 10B.')
        sql(container, "SET password_encryption='scram-sha-256'; CREATE ROLE "+role+
            " LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD '"+password+"';",
            'Menyiapkan role pemulihan')


def validate(container):
    version,opened,pending=status(container,True)
    need(3<=version<=14,'Periksa versi awal backup.')
    need(not opened and not pending,'Backup berisi shift terbuka atau pengajuan aktif. Pilih waktu lain.')
    totals=sql(container,TOTALS,timeout=120)
    # Upgrade only this disposable copy. The legacy 03 marker is ambiguous,
    # so normalize that base with the idempotent 03 before replaying 04–13.
    if version<13:
        for number in range(3 if version==3 else version+1,14):
            paths=list((ROOT/'db/init').glob(f'{number:02d}-*.sql'))
            need(len(paths)==1,'Urutan SQL lama tidak lengkap.')
            sql(container,paths[0].read_text(),f'Migrasi {number}',900)
        need(status(container,True)==(13,0,0),'Periksa hasil migrasi menuju skema 13.')
    if version<=13:
        sql(container,(ROOT/'db/admin/check-release-13.sql').read_text())
        sql(container,(ROOT/'db/init/14-profit-and-qris.sql').read_text(),'Migrasi 14',900)
    up.migrate(container,up.plan(container),totals)
    sql(container,"""REVOKE ALL ON FUNCTION public.platform_counts(uuid,uuid),
        public.remove_staff_membership(uuid,uuid),public.retire_tenant(uuid,text,uuid,text) FROM PUBLIC;
        REVOKE ALL ON public.order_fifo_allocations FROM PUBLIC;
        UPDATE public.active_sessions SET is_revoked=true, revoked_at=now() WHERE NOT is_revoked;""")
    for script in ('auth-role.sql','runtime-roles.sql'):
        sql(container,(ROOT/'db/admin'/script).read_text(),'Memeriksa izin '+script)
    need(sql(container,TOTALS,timeout=120)==totals,'Agregat pemulihan berubah.')
    return totals


def ready(container):
    for _ in range(90):
        try:
            run('docker','exec',container,'sh','-ec',
                'pg_isready -h 127.0.0.1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"',timeout=6)
            return
        except Halt:
            time.sleep(1)
    raise Halt('PostgreSQL belum siap.')


def names(project,suffix):
    return (project+'_lumapos_pgdata'+suffix,project+'_lumapos_uploads'+suffix)


@contextmanager
def staged_volumes(project,original):
    """Remove only scratch volumes, never either side of a pending switch."""
    suffix='_restore_'+secrets.token_hex(8)
    target=names(project,suffix)
    existing=run('docker','volume','ls','-q').splitlines()
    need(set(target).isdisjoint(existing),'Nama volume tujuan sudah digunakan.')
    created=[]
    try:
        for name in target:
            need(run('docker','volume','create','--label','lumapos.recovery='+suffix,name)==name and
                 run('docker','volume','inspect','-f','{{index .Labels "lumapos.recovery"}}',name)==suffix,
                 'Volume uji tidak unik.')
            created.append(name)
        yield suffix,target
    finally:
        if not PENDING.exists() and CONFIG.read_bytes()==original:
            for name in created:
                try:
                    run('docker','volume','rm',name)
                except Halt:
                    print('Periksa volume uji yang tertinggal:',name,file=sys.stderr)


def stage(info, volumes, files, rehearsal, audit=None):
    db=info[4]
    env=identity(db)
    password=secrets.token_hex(32) if rehearsal else env['POSTGRES_PASSWORD']
    docker_env=dict(ops.ENV,POSTGRES_USER=env['POSTGRES_USER'], POSTGRES_DB=env['POSTGRES_DB'],
                    POSTGRES_PASSWORD=password)
    pg,uploads=volumes
    dump,archive=files
    print('Menguji salinan PostgreSQL 16 tanpa jaringan, izin RLS dan unggahan…',flush=True)
    temp=run('docker','run','-d','--rm','--network','none','--pull','never',
             '-e','POSTGRES_USER','-e','POSTGRES_DB','-e','POSTGRES_PASSWORD','-e','TZ=Asia/Jakarta',
             '-v',pg+':'+DATA,db['Image'],env=docker_env,label='PostgreSQL uji')
    need(re.fullmatch('[a-f0-9]{64}',temp),'ID container uji tidak valid.')
    try:
        ready(temp)
        configure(temp,identity(info[3]),rehearsal)
        with dump.open('rb') as data:
            run('docker','exec','-i','--user','postgres',temp,'sh','-ec',
                'exec psql -X -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"',
                source=data,timeout=3600,label='Pemulihan SQL')
        totals=validate(temp)
        if audit:
            audit(temp)
        print('Database tujuan:',sql(temp,SUMMARY))
        businesses=sql(temp,BUSINESSES)
    finally:
        run('docker','stop','--time','60',temp,timeout=95,label='Menutup PostgreSQL uji')
    command=('docker','run','--rm','-i','--network','none','--pull','never','--entrypoint','sh',
             '-v',uploads+':/files',db['Image'],'-ec')
    permissions='chown -R 1001:1001 .; chmod 700 .'
    if archive is None:
        need(audit,'Arsip unggahan tidak ada.')
        run(*command,'cd /files; files=$(ls -A); test -z "$files"; '+permissions,
            data=b'',label='Memeriksa volume unggahan kosong')
    else:
        with archive.open('rb') as data:
            run(*command,'cd /files; tar -xf -; '+permissions,
                source=data,timeout=1800,label='Memulihkan unggahan')
    return totals,businesses


def config_for(original, web, suffix):
    # Invalidate even sessions without an active_sessions row, including Super Admin.
    live=dict(web,AUTH_SECRET=secrets.token_hex(32))
    source=up.private_config(original.decode(),live)
    keys=('LUMAPOS_RESTORE_SUFFIX','LUMAPOS_RESTORE_EXTERNAL')
    kept=[line for line in source.splitlines()
          if not re.match(r'^\s*(?:export\s+)?('+'|'.join(keys)+r')\s*=',line)]
    return ('\n'.join(kept)+'\nLUMAPOS_RESTORE_SUFFIX='+suffix+'\nLUMAPOS_RESTORE_EXTERNAL=true\n').encode()


def check_target(info, tag, target):
    cfg=json.loads(up.compose(info,tag,'config','--format','json'))
    for key,expected in zip(('lumapos_pgdata','lumapos_uploads'),target):
        entry=cfg['volumes'][key]
        need(entry['name']==expected and run('docker','volume','inspect','-f','{{.Name}}',expected)==expected,
             'Volume tujuan tidak sesuai atau hilang.')
        need(bool(entry.get('external'))==(expected!=info[0]+'_'+key),'Jenis volume tidak sesuai.')
    db_env=cfg['services'][DB]['environment']
    up.validate_web(cfg['services'][WEB]['environment'],db_env)
    need(up.image_id(cfg['services'][DB]['image'])==info[4]['Image'] and
         up.image_id(tag)==info[3]['Image'], 'Tag image berubah. Periksa database dan web.')


def activate(info, tag, target, totals):
    check_target(info,tag,target)
    common=('up','-d','--no-deps','--no-build','--pull','never','--force-recreate')
    up.compose(info,tag,*common,DB,timeout=240)
    ready(DB)
    need(volume(inspect(DB),DATA)==target[0] and status(DB,True)==(14,0,0) and not up.plan(DB)
         and sql(DB,TOTALS,timeout=120)==totals, 'Data tujuan belum terverifikasi. Web tetap dihentikan.')
    up.compose(info,tag,*common,WEB,timeout=240)
    current=ops.discover()
    need(volume(current[3],UPLOAD)==target[1] and current[4]['Image']==info[4]['Image'],
         'Periksa volume unggahan dan image PostgreSQL.')
    up.check_config(current,tag)
    up.verify(current,info[3]['Image'])


def confirm(text):
    need(sys.stdin.isatty() and input('Ketik '+text+' untuk lanjut: ').strip()==text,'Dibatalkan.')


def snapshot(info, folder, original, rev):
    web,db=info[3:]
    (folder/'.env.local').write_bytes(original)
    run('docker','stop','--time','60',web['Id'],timeout=95)
    totals=sql(DB,TOTALS,timeout=120)
    up.unchanged(info,original,totals,rev)
    # Existing cold backup path includes a separate pg_restore rehearsal.
    ops.backup(folder,db,ROOT,14,totals,lambda temp,sums: None)
    up.unchanged(info,original,totals,rev)
    return totals


def switch(info, suffix, totals, stamp, rev, original, guard=None):
    web,db=info[3:]
    tag=web['Config']['Image']
    target=names(info[0],suffix)
    before=(volume(db,DATA),volume(web,UPLOAD))
    check_target(info,tag,before)
    need(inspect(DB)['Id']==db['Id'] and inspect(WEB)['Id']==web['Id'] and
         status(DB,True)==(14,0,0) and CONFIG.read_bytes()==original,
         'Kondisi berubah. Selesaikan shift dan pengajuan.')
    folder=Path(tempfile.mkdtemp(prefix='before-restore-',dir=BACKUPS))
    print('Cadangan kondisi awal:',folder,flush=True)
    new_config=config_for(original,identity(web),suffix)
    try:
        old_totals=snapshot(info,folder,original,rev)
        (folder/'totals').write_text(old_totals)
        (folder/'target.env').write_bytes(new_config)
        state=dict(project=info[0],files=info[2],rev=rev,tag=tag,web=web['Image'],db=db['Image'],
                   old=before,new=target,stamp=stamp)
        (folder/'recovery.json').write_text(json.dumps(state))
        up.unchanged(info,original,old_totals,rev)
        if guard:
            guard()
        up.write_atomic(PENDING,folder.name.encode())
        up.write_atomic(CONFIG,new_config)
        up.unchanged(info,new_config,old_totals,rev)
        activate(info,tag,target,totals)
        if guard:
            old,live=identity(web),identity(inspect(WEB))
            need(old['AUTH_SECRET']!=live['AUTH_SECRET'] and
                 all(old.get(k)==live.get(k) for k in
                     ('PLATFORM_ADMIN_USERNAME','PLATFORM_ADMIN_PASSWORD','PLATFORM_ADMIN_EMAILS')),
                 'Periksa konfigurasi sesi dan Super Admin.')
        PENDING.unlink()
    except BaseException:
        if PENDING.exists():
            print('Jangan buka kasir. Periksa layanan. Untuk kembali ke volume awal: bash restore.sh rollback',
                  file=sys.stderr)
        elif (inspect(DB)['Id']==db['Id'] and inspect(WEB)['Id']==web['Id']
              and CONFIG.read_bytes()==original and not inspect(WEB)['State']['Running']):
            run('docker','start',web['Id'])
        raise
    print('Reset selesai.' if guard else 'Restore selesai.', 'Volume lama tetap tersimpan:',*before)
    print('Periksa login, cabang, nota, saldo, stok, jurnal dan foto sebelum membuka kasir.')


def rollback():
    need(PENDING.is_file() and not PENDING.is_symlink(),'Tidak ada perpindahan restore yang tertunda.')
    name=PENDING.read_text()
    need(re.fullmatch('before-restore-[a-z0-9_]+',name),'Penanda restore tidak valid.')
    folder=BACKUPS/name
    need(not BACKUPS.is_symlink() and not folder.is_symlink(),'Periksa folder pemulihan.')
    state=json.loads((folder/'recovery.json').read_text())
    original=(folder/'.env.local').read_bytes()
    need(not CONFIG.is_symlink() and CONFIG.read_bytes() in (original,(folder/'target.env').read_bytes()) and
         up.git('rev-parse','HEAD')==state['rev'],'Konfigurasi atau kode telah berubah.')
    web,db=inspect(WEB),inspect(DB)
    info=(state['project'],ROOT,state['files'],web,db)
    for svc,container,path,key,index in [(WEB,web,UPLOAD,'web',1),(DB,db,DATA,'db',0)]:
        labels=container['Config']['Labels']
        need(container['Image']==state[key] and labels['com.docker.compose.project']==info[0]
             and labels['com.docker.compose.service']==svc
             and volume(container,path) in (state['old'][index],state['new'][index]),
             'Instalasi berubah. Periksa manual.')
    print('Hanya jika belum ada transaksi baru. Volume hasil restore tetap tersimpan:',*state['new'])
    confirm('KEMBALI '+state['stamp'])
    if web['State']['Running']:
        need(status(DB,True)==(14,0,0),'Tutup shift dan selesaikan pengajuan dahulu.')
        run('docker','stop','--time','60',web['Id'],timeout=95)
    up.write_atomic(CONFIG,original)
    activate(info,state['tag'],state['old'],(folder/'totals').read_text())
    PENDING.unlink()
    print('Volume sebelum restore aktif kembali. Verifikasi transaksi dan login.')


def execute(mode, stamp=None):
    if mode=='rollback':
        rollback()
        return
    selected=choose(mode,stamp)
    if selected is None:
        return
    stamp,paths=selected
    print('Memeriksa backup',stamp,flush=True)
    daily.check_manifest(paths,stamp)
    if mode=='verify':
        daily.validate(paths)
        print('Pemeriksaan berkas lulus. Gunakan bash restore.sh check',stamp,'untuk uji pemulihan.')
        return
    need(not PENDING.exists(),'Restore sebelumnya tertunda. Periksa bash restore.sh rollback.')
    need(not CONFIG.is_symlink() and CONFIG.is_file(),'Periksa .env.local.')
    info=ops.discover()
    project,root,_,web,db=info
    need(root==ROOT and identity(web).get('UPLOAD_DIR','') in ('',UPLOAD),
         'Perlu instalasi main dan folder unggahan standar.')
    tag=web['Config']['Image']
    up.check_config(info,tag)
    rev=up.git('rev-parse','HEAD')
    original=CONFIG.read_bytes()
    if mode=='restore':
        need(sys.stdin.isatty(),'Restore memerlukan terminal interaktif.')
        need(up.git('branch','--show-current')=='main' and
             not up.git('-c','core.fileMode=false','status','--porcelain') and
             tag=='lumapos-main:'+rev and not up.plan(DB),'Sinkronkan instalasi melalui bash update.sh dahulu.')
        need(status(DB)==(14,0,0),'Tutup shift dan selesaikan pengajuan dahulu.')
    print('Backup terpilih:',stamp,'· hanya gunakan backup tepercaya dari VPS ini.')
    print('Saat ini:',sql(DB,SUMMARY))
    with staged_volumes(project,original) as (suffix,target):
        with tempfile.TemporaryDirectory(prefix='test-',dir=BACKUPS) as scratch:
            files=prepare(paths,Path(scratch))
            estimate=sum(f.stat().st_size for f in files)
            current=int(sql(DB,'SELECT pg_database_size(current_database())'))
            need(free(BACKUPS)>estimate*3+current*2,'Ruang terlalu sempit untuk restore dan backup.')
            totals,businesses=stage(info,target,files,mode=='check')
        live_businesses=sql(DB,BUSINESSES)
        same=businesses==live_businesses
        print('Uji pemulihan lulus. Daftar usaha', 'sama.' if same else 'BERBEDA.')
        if mode=='check':
            print('Tidak ada pergantian produksi.')
            return
        need(businesses and set(businesses.splitlines()) & set(live_businesses.splitlines()),
             'Tidak ada usaha yang cocok. Perlu pemeriksaan manual.')
        print('SELURUH usaha kembali ke waktu backup. Transaksi dan akun setelahnya tidak ikut.')
        print('Hentikan transaksi, selesaikan sinkronisasi dan jeda auto-heal serta semua penulis lain.')
        print('Web akan berhenti untuk backup, uji dan pergantian volume. Perlu rekonsiliasi setelahnya.')
        confirm('PULIHKAN '+stamp+(' SEMUA USAHA' if not same else ''))
        need(sql(DB,BUSINESSES)==live_businesses,'Daftar usaha berubah. Ulangi pemeriksaan.')
        switch(info,suffix,totals,stamp,rev,original)


if __name__=='__main__':
    os.umask(0o077)
    try:
        args=sys.argv[1:] or ['restore']
        need((len(args)==1 and args[0] in ('list','verify','check','restore','rollback')) or
             (len(args)==2 and args[0] in ('verify','check','restore') and re.fullmatch(STAMP,args[1])),
             'Gunakan bash restore.sh [list | verify [YYYY-MM-DD_HHMM] | check [YYYY-MM-DD_HHMM] | restore [YYYY-MM-DD_HHMM] | rollback]')
        execute(*args)
    except Halt as err:
        sys.exit('BERHENTI. '+str(err))
    except EOFError:
        sys.exit("BERHENTI. Arsip terpotong atau masukan terminal berakhir.")
    except KeyboardInterrupt:
        sys.exit('Dibatalkan. Periksa status layanan sebelum mengulangi.')
    except (OSError,ValueError,KeyError,TypeError,IndexError,tarfile.TarError,zlib.error) as err:
        sys.exit('BERHENTI. Periksa backup, ruang dan konfigurasi privat. '+type(err).__name__)
