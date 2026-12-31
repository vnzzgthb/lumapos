import gzip
import os
from pathlib import Path
import sys
import tarfile
import tempfile
import time
import unittest
from unittest.mock import patch
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from scripts import readiness as ready


class Readiness(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.env = self.root/'.env.local'
        self.env.touch(mode=0o600)
        (self.root/'db/admin').mkdir(parents=True)
        (self.root/'db/admin/readiness.sql').write_text('roles')
        (self.root/'db/admin/ledger-review.sql').write_text('fixture')
        (self.root/'db/admin/account-review.sql').write_text('accounts')
        (self.root/'db/admin/release-review.sql').write_text('controls')
        self.live = {'LUMAPOS_REQUIRE_RLS':'true', 'AUTH_SECRET':'a'*40, 'PLATFORM_ADMIN_PASSWORD':'b'*22}
        self.status = {'State':{'Health':{'Status':'healthy'}}}
        self.stamp = '2026-12-27_0200'
        self.db,self.uploads,self.sha = ready.daily.names(self.root,self.stamp)
        self.db.write_bytes(gzip.compress(b'-- PostgreSQL database dump\n-- PostgreSQL database dump complete\n'))
        with tarfile.open(self.uploads,'w:gz') as tar:
            folder=tarfile.TarInfo('uploads')
            folder.type=tarfile.DIRTYPE
            tar.addfile(folder)
        self.sha.write_text(ready.daily.manifest_text((self.db,self.uploads)))
        self.now=time.time()

    def run_check(self,roles='t',ledger='0|0|0|0|9',gb=3,accounts='0|0',controls='t|t|f|t',enrolled='f'):
        with patch.dict(os.environ, BACKUP_DIR=''), patch('builtins.print') as output, \
             patch.object(ready,'sql',side_effect=[roles, controls, enrolled, ledger, accounts]), \
             patch.object(ready.shutil,'disk_usage',return_value=SimpleNamespace(free=gb*1024**3)):
            try:
                ready.check(self.root,self.root,self.live,self.status,self.status)
            finally:
                self.assertNotIn(self.live['AUTH_SECRET'],str(output.call_args_list))
                self.assertNotIn(self.live['PLATFORM_ADMIN_PASSWORD'],str(output.call_args_list))
        return str(output.call_args_list)

    def test_shared_credential(self):
        with patch.dict(self.live, GEMINI_API_KEY=self.live['AUTH_SECRET']), self.assertRaises(ready.Halt):
            self.run_check()

    def test_authenticator(self):
        with self.assertRaises(ready.Halt):
            self.run_check(enrolled='t')
        with patch.dict(self.live,AUTH_MFA_KEY='b'*64):
            self.assertNotIn('b'*64,self.run_check(enrolled='t'))
        with patch.dict(self.live,AUTH_MFA_KEY='invalid'), self.assertRaises(ready.Halt):
            self.run_check()
        with patch.dict(self.live,PLATFORM_SECURITY_EMAIL='invalid'), self.assertRaises(ready.Halt):
            self.run_check()

    def test_commercial_launch(self):
        production = dict(BILLING_MIDTRANS_MODE='production', BILLING_MIDTRANS_SERVER_KEY='fixture-secret',
                          BILLING_MIDTRANS_MERCHANT_ID='fixture-merchant', BILLING_PUBLIC_URL='https://test.invalid',
                          BILLING_RESEND_KEY='private-mail', BILLING_EMAIL_FROM='test@example.invalid',
                          LUMAPOS_BILLING_WORKER='true')
        (self.root/'db/admin/launch-review.sql').write_text('launch')
        def check(fields='t|3|0|0|0|0|0|0', history=(0,0,0,0), **changes):
            with patch.object(ready,'sql',return_value=fields), patch('builtins.print') as output:
                try:
                    ready.launch(self.root, {**production,**changes}, history)
                finally:
                    for key in ('BILLING_MIDTRANS_SERVER_KEY','BILLING_RESEND_KEY','BILLING_MIDTRANS_MERCHANT_ID'):
                        self.assertNotIn(production[key], str(output.call_args_list))
        check()
        for row in ('f|3|0|0|0|0|0|0','t|0|0|0|0|0|0|0','t|3|0|0','', 't|3|0|0|0|0|0|-1'):
            with self.subTest(row=row), self.assertRaises(ready.Halt):
                check(row)
        for col in range(2,8):
            row='t|3|0|0|0|0|0|0'.split('|')
            row[col]='1'
            with self.subTest(col=col), self.assertRaises(ready.Halt):
                check('|'.join(row))
        for name in production:
            with self.subTest(key=name), self.assertRaises(ready.Halt):
                check(**{name:''})
        with self.assertRaises(ready.Halt):
            check(BILLING_MIDTRANS_MODE='sandbox')
        with self.assertRaises(ready.Halt):
            check(history=(0,0,0,1))

    def test_legacy_qris_advisory(self):
        self.assertIn('TINJAU',self.run_check())

    def test_release_controls(self):
        for result in ('f|t|f|t','t|f|t|t','t|t|f|f','t|t|f','unknown'):
            with self.subTest(result=result), self.assertRaises(ready.Halt):
                self.run_check(controls=result)
        with patch.dict(self.live, LUMAPOS_BILLING_WORKER='true'):
            with self.assertRaises(ready.Halt):
                self.run_check()
            self.assertIn('Penjadwal', self.run_check(controls='t|t|t|t'))
        with patch.dict(self.live, LUMAPOS_BILLING_WORKER='1'), self.assertRaises(ready.Halt):
            self.run_check()
        with patch.dict(self.live, LUMAPOS_REQUIRE_RLS='false'), self.assertRaises(ready.Halt):
            self.run_check()

    def test_individual_accounts(self):
        self.assertIn('belum bisa dipastikan',self.run_check(ledger='0|0|0|0|0',accounts='0|1'))
        for result in ('2|0','invalid'):
            with self.assertRaises(ready.Halt):
                self.run_check(ledger='0|0|0|0|0',accounts=result)

    def test_blocks(self):
        for args in [dict(roles='f'),dict(ledger='1|0|0|0|0'),dict(ledger='0|1|0|0|0'),dict(ledger=''),dict(gb=1)]:
            with self.subTest(args=args), self.assertRaises(ready.Halt):
                self.run_check(**args)
        for key,value in [('AUTH_SECRET','ganti'+'x'*36),('PLATFORM_ADMIN_PASSWORD','short'),
                          ('NEXT_PUBLIC_ENABLE_DEMO_PREVIEW','true')]:
            with patch.dict(self.live,{key:value}),self.assertRaises(ready.Halt):
                self.run_check()
        self.env.chmod(0o644)
        with self.assertRaises(ready.Halt):
            self.run_check()

    def test_no_fallback_or_missing_manifest(self):
        partial=ready.daily.names(self.root,'2026-12-27_0300')[2]
        partial.touch()
        with self.assertRaises(ready.Halt):
            self.run_check()
        partial.unlink()
        self.sha.unlink()
        with self.assertRaises(ready.Halt):
            self.run_check()

    def test_old_future_corrupt(self):
        for t in [self.now-27*3600,self.now+3600]:
            os.utime(self.uploads,(t,t))
            with self.assertRaises(ready.Halt):
                self.run_check()
        self.uploads.write_bytes(b'bad')
        with self.assertRaises(ready.Halt):
            self.run_check()
        self.sha.write_text(ready.daily.manifest_text((self.db,self.uploads)))
        with self.assertRaises(ready.Halt):
            self.run_check()


if __name__ == '__main__':
    unittest.main()
