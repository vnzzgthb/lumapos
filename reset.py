"""Switch a dedicated test installation to empty database and upload volumes."""
import json
import os
from pathlib import Path
import sys
import tempfile

import restore as recovery
import update
from scripts import lumapos_10b as ops
from scripts.lumapos_10b import DB, WEB, Halt, need

SUMMARY = """SELECT json_build_object(
  'pengguna',(SELECT count(*) FROM public.app_users),
  'usaha',(SELECT count(*) FROM public.businesses),
  'cabang',(SELECT count(*) FROM public.outlets),
  'produk',(SELECT count(*) FROM public.products),
  'nota',(SELECT count(*) FROM public.orders),
  'jurnal',(SELECT count(*) FROM public.journal_entries))"""
EMPTY = """DO $check$
DECLARE tbl record; occupied boolean;
BEGIN
  FOR tbl IN SELECT tablename FROM pg_tables
             WHERE schemaname='public' AND tablename <> 'lumapos_deployments'
  LOOP
    EXECUTE format('SELECT EXISTS (SELECT FROM public.%I)',tbl.tablename) INTO occupied;
    IF occupied THEN
      RAISE EXCEPTION 'Database uji tidak kosong';
    END IF;
  END LOOP;
END $check$;"""


def check_empty(container):
    ops.sql(container, EMPTY, 'Memeriksa tabel kosong')
    for script, expected in [('readiness.sql','t'), ('ledger-review.sql','0|0|0|0|0')]:
        need(ops.sql(container,(update.ROOT/'db/admin'/script).read_text())==expected,
             'Izin atau rekonsiliasi database baru belum lulus.')


def bootstrap(folder):
    # validate() applies the registered migrations after the base schema.
    with (folder/'init.sql').open('xb') as out:
        for n in range(1,15):
            paths=list((update.ROOT/'db/init').glob(f'{n:02d}-*.sql'))
            need(len(paths)==1, 'Urutan skema dasar tidak lengkap.')
            out.write(paths[0].read_bytes()+b'\n')
    return folder/'init.sql',None


def scope():
    return (ops.sql(DB,SUMMARY),ops.sql(DB,recovery.BUSINESSES),ops.sql(DB,ops.TOTALS,timeout=120))


def execute(mode):
    need(mode in ('check','apply'),'Gunakan bash reset.sh [check|apply].')
    need(not recovery.PENDING.exists() and not recovery.PENDING.is_symlink(),
         'Perpindahan tertunda. Periksa bash restore.sh rollback.')
    update.deploy('verify')
    info=ops.discover()
    project,root,_,web,db=info
    live=ops.identity(web)
    rev=update.git('rev-parse','HEAD')
    need(root==update.ROOT and web['Config']['Image']=='lumapos-main:'+rev and
         live.get('UPLOAD_DIR','') in ('',recovery.UPLOAD),'Perlu instalasi main standar.')
    need(ops.status(DB,True)==(14,0,0),'Tutup shift dan selesaikan pengajuan.')
    original=recovery.CONFIG.read_bytes()
    before=scope()
    print('Reset berlaku untuk SEMUA usaha, lisensi, saldo, stok dan unggahan.')
    print('Seluruh instalasi:',before[0])
    print('Super Admin tetap. Semua sesi berakhir. Volume lama dan cadangan tetap disimpan.')
    backups=recovery.BACKUPS
    need(backups.is_dir() and not backups.is_symlink(),'Periksa folder cadangan VPS.')
    size=int(ops.sql(DB,'SELECT pg_database_size(current_database())'))
    uploads=int(ops.run('docker','exec',WEB,'du','-sk',recovery.UPLOAD).split()[0])*1024
    need(recovery.free(backups)>size*3+uploads+512*1024**2,'Ruang cadangan kurang untuk uji reset.')
    if mode=='check':
        print('Pemeriksaan selesai tanpa reset. Hanya untuk VPS berisi data percobaan.')
        return
    need(any(json.loads(before[0]).values()),'Instalasi sudah kosong.')
    print('Hanya lanjut bila SEMUA usaha percobaan. Selesaikan sinkronisasi, hentikan kasir dan jeda auto-heal.')
    print('Web akan berhenti sementara untuk backup dan uji pemulihan.')
    recovery.confirm('RESET SEMUA '+rev[:8])

    def guard():
        need(scope()==before,'Data berubah sejak pemeriksaan. Reset dibatalkan.')

    with recovery.staged_volumes(project,original) as (suffix,target):
        with tempfile.TemporaryDirectory(dir=backups) as tmp:
            totals,businesses=recovery.stage(info,target,bootstrap(Path(tmp)),False,check_empty)
        need(not totals and not businesses,'Database tujuan berisi data.')
        guard()
        recovery.switch(info,suffix,totals,'RESET-'+rev[:8],rev,original,guard)
    print('Masuk kembali sebagai Super Admin. Buat usaha baru sebelum membuka kasir.')


if __name__=='__main__':
    os.umask(0o077)
    try:
        need(len(sys.argv)<=2,'Gunakan bash reset.sh [check|apply].')
        execute(sys.argv[1] if len(sys.argv)>1 else 'check')
    except Halt as err:
        sys.exit('BERHENTI. '+str(err))
    except (KeyboardInterrupt,EOFError):
        sys.exit('Terputus. Periksa status layanan dan penanda pemulihan sebelum mengulang.')
    except (OSError,ValueError,KeyError,TypeError,IndexError) as err:
        sys.exit('BERHENTI. Periksa ruang dan konfigurasi privat. '+type(err).__name__)
