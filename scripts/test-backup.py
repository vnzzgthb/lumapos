"""Exercise the actual CLI with fake Docker and rclone, never a live installation."""
import fcntl
import gzip
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest


class Backup(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        home = Path(tmp.name)
        self.repo = home/'lumapos'
        self.output = home/'lumapos-backups'
        self.remote = home/'remote'
        for folder in (self.repo/'.git',self.repo/'scripts',home/'uploads',self.output,self.remote):
            folder.mkdir(parents=True)
        source = Path(__file__).resolve().parents[1]
        for path in [*source.glob('*.py'),source/'restore.sh',*source.glob('scripts/*.py'),
                     source/'scripts/backup-lumapos.sh']:
            shutil.copy(path,self.repo/path.relative_to(source))
        self.photo = home/'uploads/foto produk.jpg'
        self.photo.write_bytes(b'foto')
        self.env = dict(HOME=str(home),PATH=str(home)+':/usr/bin:/bin',PYTHONDONTWRITEBYTECODE='1')
        self.command('date', """
if [[ $1 == '+%Y-%m-%d_%H%M' ]]; then echo '2026-12-27_0200'; else /bin/date "$@"; fi
""")
        self.command('docker', '''
if [[ $1 == ps ]]; then echo lumapos-web; exit; fi
[[ $1 == exec ]] || exit 10
case $3 in
  pg_dump)
    echo '-- PostgreSQL database dump'
    [[ ${FAIL:-} != db ]] || exit 2
    if [[ ${FAIL:-} != truncated ]]; then echo '-- PostgreSQL database dump complete'; fi ;;
  tar)
    case ${FAIL:-} in
      web) exit 1 ;;
      archive) echo bad; exit 2 ;;
      invalid) echo bad; exit 0 ;;
      warn) echo "file changed" >&2 ;;
      wrong) tar -czf - -C "$HOME" docker; exit ;;
    esac
    tar -czf - -C "$HOME" uploads ;;
  *) exit 10 ;;
esac
''')
        self.command('rclone','''
[[ $1 == copy ]] || exit 3
[[ ${FAIL:-} != remote || $2 != *.tar.gz ]] || exit 4
cp "$2" "$HOME/remote/"
''')

    def command(self,name,body):
        path = Path(self.env['HOME'])/name
        path.write_text('#!/bin/bash\nset -eu\n'+body)
        path.chmod(0o700)

    def invoke(self,*args,**env):
        return subprocess.run(['bash',*(args or ['scripts/backup-lumapos.sh'])],cwd=self.repo,
                              capture_output=True,text=True,timeout=10,env={**self.env,**env})

    def old(self,stamp='2020-01-01_0200',folder=None):
        paths = [(folder or self.output)/f'lumapos-{kind}-{stamp}.{ext}.gz'
                 for kind,ext in [('db','sql'),('uploads','tar')]]
        for path in paths:
            path.write_bytes(b'old')
            os.utime(path,(1,1))
        return paths

    def test_no_false_success_or_cleanup_on_failure(self):
        old = self.old()
        for fail in ('archive','web','invalid','wrong','warn','db','truncated'):
            with self.subTest(fail=fail):
                res = self.invoke(FAIL=fail)
                self.assertNotEqual(res.returncode,0,res.stdout)
                self.assertNotIn('Backup LumaPOS selesai',res.stdout)
                self.assertEqual(set(self.output.iterdir()),set(old))

    def test_success_retention_and_verification(self):
        old = self.old()
        nested = self.output/'riwayat-rilis'
        nested.mkdir()
        protected = self.old(folder=nested)+self.old('unrelated')
        partial = self.old('2020-02-02_0300')
        partial[1].unlink()
        res = self.invoke(RCLONE_REMOTE='example:backups')
        self.assertEqual(res.returncode,0,res.stderr)
        self.assertTrue(all(p.exists() for p in protected+[partial[0]]))
        self.assertFalse(any(p.exists() for p in old))
        files = list(self.remote.iterdir())
        self.assertEqual(len(files),3)
        for file in files:
            local = self.output/file.name
            self.assertEqual(local.read_bytes(),file.read_bytes())
            self.assertEqual(local.stat().st_mode & 0o777,0o600)
        check = self.invoke('restore.sh','verify')
        self.assertEqual(check.returncode,0,check.stderr)
        db = next(file for file in files if file.name.endswith('.sql.gz'))
        (self.output/db.name).write_bytes(gzip.compress(b'-- PostgreSQL database dump\nSELECT 2;\n-- PostgreSQL database dump complete\n'))
        for action in ('verify','check','restore'):
            result = self.invoke('restore.sh',action,'2026-12-27_0200')
            self.assertNotEqual(result.returncode,0)
            self.assertIn('SHA-256 tidak cocok',result.stderr)

    def test_empty_upload_folder_is_valid(self):
        self.photo.unlink()
        self.assertEqual(self.invoke().returncode,0)
        self.assertEqual(self.invoke('restore.sh','verify').returncode,0)

    def test_remote_failure_preserves_local_and_old(self):
        old = self.old()
        res = self.invoke(FAIL='remote',RCLONE_REMOTE='example:backups')
        self.assertNotEqual(res.returncode,0)
        self.assertTrue(all(p.exists() for p in old))
        self.assertEqual(len(list(self.output.glob('*.gz'))),4)
        self.assertEqual(self.invoke('restore.sh','verify').returncode,0)

    def test_lock_pending_and_invalid_retention(self):
        with (self.repo/'.git/lumapos-update.lock').open('w') as lock:
            fcntl.flock(lock,fcntl.LOCK_EX)
            self.assertNotEqual(self.invoke().returncode,0)
        for value in ('0','-1','bad'):
            self.assertNotEqual(self.invoke(RETENTION_DAYS=value).returncode,0)
        (self.repo/'.git/lumapos-restore.pending').touch()
        self.assertNotEqual(self.invoke().returncode,0)
        self.assertFalse(list(self.output.iterdir()))

    def test_unsafe_upload_and_collision(self):
        link = self.photo.parent/'link'
        link.symlink_to(self.photo)
        self.assertNotEqual(self.invoke().returncode,0)
        link.unlink()
        self.assertEqual(self.invoke().returncode,0)
        snapshot = {p:p.read_bytes() for p in self.output.iterdir()}
        self.assertNotEqual(self.invoke().returncode,0)
        self.assertEqual(snapshot,{p:p.read_bytes() for p in self.output.iterdir()})


    def test_legacy_pair_crc_and_custom_folder(self):
        folder = self.repo/'custom'
        self.assertEqual(self.invoke(BACKUP_DIR='custom').returncode,0)
        next(folder.glob('*.sha256')).unlink()
        result = self.invoke('restore.sh','verify',BACKUP_DIR='custom')
        self.assertEqual(result.returncode,0,result.stderr)
        self.assertIn('Tanpa berkas SHA-256',result.stdout)
        for path in folder.glob('*.gz'):
            data = path.read_bytes()
            path.write_bytes(data[:-4])
            self.assertNotEqual(self.invoke('restore.sh','verify',BACKUP_DIR='custom').returncode,0)
            path.write_bytes(data)

    @unittest.skipUnless(Path('/usr/bin/rclone').is_file(), 'rclone lokal tidak tersedia')
    def test_local_rclone_roundtrip(self):
        (Path(self.env['HOME'])/'rclone').unlink()
        self.photo.write_bytes(os.urandom(1100000))
        result = self.invoke(RCLONE_REMOTE=str(self.remote),RCLONE_CONFIG='/dev/null')
        self.assertEqual(result.returncode,0,result.stderr)
        self.assertEqual(len(list(self.remote.iterdir())),3)
        checked = self.invoke('restore.sh','verify',BACKUP_DIR=str(self.remote))
        self.assertEqual(checked.returncode,0,checked.stderr)
        self.assertIn('SHA-256 database dan unggahan cocok',checked.stdout)

if __name__=='__main__':
    unittest.main()
