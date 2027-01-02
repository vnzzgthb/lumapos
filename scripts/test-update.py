"""Local release checks with temporary files and simulated Docker. No production services."""
import contextlib
import io
import json
import re
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import update as u


class MainUpdate(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.repo = self.root/'lumapos'
        self.repo.mkdir()
        self.env = self.repo/'.env.local'
        self.env.write_text("POSTGRES_PASSWORD=test-db-only\nPLATFORM_ADMIN_PASSWORD=test-db-only\nCUSTOM_OPTION=test.invalid\n")
        self.old = self.env.read_bytes()
        self.active = self.root/'lumapos-releases'/'20261226-112326-496d96b5'/'app'
        self.active.mkdir(parents=True)
        (self.active/'.env.local').symlink_to(self.env)
        self.db = {'POSTGRES_DB':'example','POSTGRES_PASSWORD':'test-db-only'}
        self.live = {'LUMAPOS_REQUIRE_RLS':'true','AUTH_SECRET':'private-session','PLATFORM_ADMIN_PASSWORD':"new'key"}
        for k,role in u.CONNECTIONS.items():
            self.live[k]='postgresql://'+role+':private-pass@lumapos-db:5432/example'
        self.web = {'Id':'web','Image':'sha256:old','State':{'Running':True,'StartedAt':'1'}}
        self.pg = {'Id':'db','State':{'Running':True,'StartedAt':'1'}}
        self.info = ('lumapos', self.active,['docker-compose.yml'],self.web,self.pg)
        self.calls = []
        self.tags = {}
        self.fault = ''
        self.output = io.StringIO()
        stack=contextlib.ExitStack()
        self.addCleanup(stack.close)
        stack.enter_context(contextlib.redirect_stdout(self.output))
        stack.enter_context(contextlib.redirect_stderr(self.output))
        stack.enter_context(patch('builtins.input',return_value='UPDATE'))
        stack.enter_context(patch('sys.stdin.isatty',return_value=True))
        stack.enter_context(patch.multiple(u.ops,discover=lambda:self.info,verify=lambda:None,backup=self.backup))
        stack.enter_context(patch.multiple(u,ROOT=self.repo,CONFIG=self.env,BACKUPS=self.root/'copies',
            LEGACY=self.root/'lumapos-releases',identity=lambda obj:self.live if obj is self.web else self.db,
            git=self.git,run=self.run_cli,status=lambda *a:(14,0,0),plan=lambda _ : [],
            inspect=lambda service:self.pg if service==u.DB else self.web,image_id=self.tags.get,
            sql=lambda db,q,**kw:'totals' if q==u.TOTALS else '0',
            check_config=self.check,activate=self.activate,clean_legacy=lambda:self.calls.append('cleanup')))

    def git(self,*args):
        return {'check-ignore':'.env.local','rev-parse':'a'*40,'branch':'main','diff':'update.sh'}.get(args[0],'')

    def run_cli(self,*args,**kw):
        if args[1]=='image':
            self.tags[args[-1]]=args[-2]
        elif args[1] in ('start','stop'):
            self.calls.append(args[1])
            self.web['State']['Running']=args[1]=='start'
        else:
            self.fail(args)

    def backup(self,*args):
        self.calls.append('backup')
        if self.fault=='backup':
            raise u.Halt('Simulated failure')
        if self.fault=='restart':
            self.web['State']['Running']=True
        args[-1]('temporary','totals')

    def check(self,*args):
        if self.fault=='config':
            raise u.Halt('Simulated mismatch')
        return self.live

    def activate(self,info,tag,expected):
        self.calls.append('restore' if 'fallback' in tag else 'activate')
        if self.fault=='health' and 'fallback' not in tag:
            raise u.Halt('Simulated failure')
        self.web['State']['Running']=True

    def test_legacy_open_payment_stops_before_update(self):
        with patch.object(u, 'sql', side_effect=['t','1']):
            with self.assertRaisesRegex(u.Halt, 'gateway kasir lama'):
                u.deploy('update')
        self.assertEqual(self.calls,[])
        self.assertEqual(self.env.read_bytes(),self.old)

    def test_transition(self):
        u.deploy('update')
        self.assertEqual(self.calls,['stop','backup','activate','cleanup'])
        self.assertIn("PLATFORM_ADMIN_PASSWORD='new\\'key'",self.env.read_text())
        self.assertIn('CUSTOM_OPTION=test.invalid',self.env.read_text())
        self.assertEqual(self.env.read_text().count('test-db-only'),1)
        self.assertEqual(next((self.root/'copies').glob('main-*/.env.local')).read_bytes(),self.old)
        self.assertEqual(self.env.stat().st_mode & 0o777,0o600)
        self.assertNotIn('private-pass',self.output.getvalue())

    def test_failures(self):
        for fault,calls in [('config',[]),('backup',['stop','backup','start']),
                            ('restart',['stop','backup']),('health',['stop','backup','activate','restore'])]:
            with self.subTest(fault=fault):
                self.fault=fault
                self.calls.clear()
                with self.assertRaises(u.Halt):
                    u.deploy('update')
                self.assertEqual(self.calls,calls)
                self.assertTrue(self.web['State']['Running'])
                if fault=='config':
                    self.assertEqual(self.env.read_bytes(),self.old)

    def test_launch_is_read_only_and_requires_ready(self):
        self.info = ('lumapos', self.repo, ['docker-compose.yml'], self.web, self.pg)
        tag = 'lumapos-main:' + 'a'*40
        self.web['Config'] = {'Image':tag}
        self.tags[tag] = self.web['Image']
        with patch.object(u,'verify'), patch('scripts.readiness.check') as check, patch('scripts.readiness.launch') as launch:
            u.deploy('launch')
            check.assert_called_once()
            launch.assert_called_once_with(self.repo,self.live,check.return_value)
            check.side_effect=u.Halt('blocked')
            with self.assertRaises(u.Halt):
                u.deploy('launch')
            self.assertEqual(launch.call_count,1)
            self.assertEqual(self.calls,[])

    def test_ready_is_read_only_and_requires_installed_release(self):
        self.info = ('lumapos', self.repo, ['docker-compose.yml'], self.web, self.pg)
        tag = 'lumapos-main:' + 'a'*40
        self.web['Config'] = {'Image':tag}
        self.tags[tag] = self.web['Image']
        with patch.object(u,'verify'), patch('scripts.readiness.check') as check, \
             patch.object(u,'status',return_value=(14,2,1)):
            u.deploy('ready')
            check.assert_called_once_with(self.repo,u.BACKUPS,self.live,self.web,self.pg)
            with patch.object(u,'plan',return_value=['pending']), self.assertRaises(u.Halt):
                u.deploy('ready')
            self.assertEqual(check.call_count,1)
        self.assertEqual(self.calls,[])
        self.assertEqual(self.env.read_bytes(),self.old)

    def current_release(self):
        self.info = ('lumapos', self.repo, ['docker-compose.yml'], self.web, self.pg)
        tag = 'lumapos-main:' + 'a'*40
        self.web['Config'] = {'Image':tag}
        self.tags[tag] = self.web['Image']

    def test_template_only_no_service_restart(self):
        self.current_release()
        with patch.object(u,'verify'), patch.object(u,'status',return_value=(14,1,0)):
            u.deploy('check')
            self.assertEqual(self.env.read_bytes(),self.old)
            u.deploy('update')
            self.assertTrue(self.env.read_bytes().startswith(self.old))
            self.assertIn('# BILLING_MIDTRANS_SIGNATURE_SECRET_KEY=',self.env.read_text())
            first=self.env.read_bytes()
            u.deploy('update')
            self.assertEqual(first,self.env.read_bytes())
        self.assertFalse(self.calls)
        self.assertEqual(len(list(u.BACKUPS.glob('main-*/.env.local'))),1)

    def test_public_contact_requires_build_on_same_commit(self):
        self.current_release()
        target={**self.live,'NEXT_PUBLIC_SUPPORT_EMAIL':'help@example.invalid'}
        with patch.object(u,'verify'), patch.object(u,'check_config',return_value=target), patch.object(u,'compose') as compose:
            u.deploy('update')
            compose.assert_called_once_with(self.info,self.web['Config']['Image'],'build',u.WEB,timeout=2400)
        self.assertEqual(self.calls,['stop','backup','activate'])
        self.assertNotIn(target['NEXT_PUBLIC_SUPPORT_EMAIL'],self.output.getvalue())

    def test_settings_only_keep_restore_and_rollback(self):
        self.current_release()
        original = self.old + (b"LUMAPOS_RESTORE_SUFFIX=_restore_fake\nLUMAPOS_RESTORE_EXTERNAL=true\n"
                               b"BILLING_MIDTRANS_SIGNATURE_SECRET_KEY='test-callback-only'\n")
        self.env.write_bytes(original)
        fallback=u.BACKUPS/'rollback-main.json'
        fallback.parent.mkdir()
        fallback.write_bytes(b'prior release')
        target={**self.live,'BILLING_MIDTRANS_SIGNATURE_SECRET_KEY':'test-callback-only'}
        with patch.object(u,'verify'), patch.object(u,'check_config',return_value=target):
            u.deploy('check')
            self.assertEqual(self.env.read_bytes(),original)
            self.assertFalse(self.calls)
            u.deploy('update')
            self.assertEqual(self.calls,['stop','backup','activate'])
            self.assertEqual(fallback.read_bytes(),b'prior release')
            self.assertEqual(next(u.BACKUPS.glob('main-*/.env.local')).read_bytes(),original)
            self.assertTrue(self.env.read_bytes().startswith(original))
            self.assertEqual(self.env.read_text().count('BILLING_MIDTRANS_SIGNATURE_SECRET_KEY='),1)
            self.assertIn('# BILLING_RESEND_KEY=',self.env.read_text())
            self.assertNotIn('test-callback-only',self.output.getvalue())
            self.live.update(target)
            self.calls.clear()
            u.deploy('update')
            self.assertFalse(self.calls)

    def test_failed_preflight_restores_bytes(self):
        self.current_release()
        target={**self.live,'LUMAPOS_BILLING_WORKER':'true'}
        with patch.object(u,'verify'), patch.object(u,'check_config',side_effect=[target,u.Halt('hold')]):
            with self.assertRaises(u.Halt):
                u.deploy('update')
        self.assertEqual(self.env.read_bytes(),self.old)
        self.assertFalse(self.calls)

    def test_rls_guard(self):
        u.validate_web(self.live,self.db)
        for key,value in [('LUMAPOS_REQUIRE_RLS','false'),('PLATFORM_ADMIN_PASSWORD','test-db-only'),
                          ('DATABASE_URL','postgresql://postgres:secret@lumapos-db/example'),
                          ('AUTH_DATABASE_URL',self.live['DATABASE_URL'])]:
            with self.assertRaises(u.Halt):
                u.validate_web({**self.live,key:value},self.db)

    def test_hold_and_cancel(self):
        with patch.object(u,'status',return_value=(14,1,0)),self.assertRaises(u.Halt):
            u.deploy('update')
        with patch('builtins.input',return_value=''),self.assertRaises(u.Halt):
            u.deploy('update')
        self.assertEqual(self.calls,[])
        self.assertEqual(self.env.read_bytes(),self.old)



class Environment(unittest.TestCase):
    def test_template_covers_application_and_compose(self):
        keys = [key for _,key in u.env_config.template_keys()]
        self.assertEqual(len(keys),len(set(keys)))
        built_in={'NODE_ENV','NEXT_PHASE','NEXT_RUNTIME','NEXT_OUTPUT_STANDALONE','COMPOSE_PROJECT_NAME'}
        sources=[u.ROOT/'next.config.ts',*list((u.ROOT/'src').rglob('*.ts')), *list((u.ROOT/'src').rglob('*.tsx'))]
        required=set(u.CONNECTIONS)
        for path in sources:
            code=path.read_text()
            required.update(re.findall(r"""\benv(?:\.|\[['"])([A-Z][A-Z0-9_]*)""",code))
        for path in u.ROOT.glob('docker-compose*.yml'):
            required.update(re.findall(r'\$\{([A-Z_][A-Z0-9_]*)',path.read_text()))
        # The legacy public key is read only by the server for upgrades. Never add it to new installs.
        self.assertNotIn('NEXT_PUBLIC_ADMIN_WHATSAPP',keys)
        self.assertIn('ADMIN_WHATSAPP',keys)
        self.assertEqual(required - built_in - {'NEXT_PUBLIC_ADMIN_WHATSAPP'} - set(keys),set())
        template=u.env_config.TEMPLATE.read_bytes()
        self.assertEqual(u.env_config.supplement(template),(template,[]))
        self.assertIn(b'LUMAPOS_REQUIRE_RLS=true',template)
        self.assertNotRegex(template,rb'(?m)^(?:BILLING_|MIDTRANS_|LUMAPOS_RESTORE_|LUMAPOS_BILLING_)')

    def test_append_only_idempotent_and_no_values(self):
        original=(b"export DATABASE_URL='a=b#c'\r\n  # GEMINI_API_KEY=\r\n"
                  b"AUTH_SECRET='private'\r\nEXTRA=user-value\r\nLUMAPOS_RESTORE_EXTERNAL=true")
        new,added=u.env_config.supplement(original)
        self.assertTrue(new.startswith(original))
        for name in ('DATABASE_URL','GEMINI_API_KEY','AUTH_SECRET','LUMAPOS_RESTORE_EXTERNAL'):
            self.assertNotIn(name,added)
        self.assertTrue(all(not line or line.startswith(b'#') for line in new[len(original):].splitlines()))
        self.assertNotIn(b'GANTI_',new)
        self.assertEqual(u.env_config.supplement(new),(new,[]))

    def test_contact_changes_trigger_update(self):
        for key in ('ADMIN_WHATSAPP','NEXT_PUBLIC_SUPPORT_EMAIL','NEXT_PUBLIC_ADMIN_WHATSAPP'):
            env={key:'fixture'}
            self.assertEqual(u.env_config.changed_settings(env,{}),[key])
            self.assertEqual(u.env_config.changed_settings({},env),[key])
            self.assertEqual(u.env_config.changed_settings(env,env),[])
        old={'NEXT_PUBLIC_ADMIN_WHATSAPP':'fixture'}
        self.assertEqual(u.env_config.changed_settings({**old,'ADMIN_WHATSAPP':''},old),['ADMIN_WHATSAPP'])

    def test_payment_validation_no_leaks(self):
        env={'BILLING_MIDTRANS_MODE':'sandbox','BILLING_MIDTRANS_MERCHANT_ID':'fixture',
             'BILLING_MIDTRANS_SERVER_KEY':'SB-fake-key','BILLING_MIDTRANS_SIGNATURE_SECRET_KEY':'test-signature',
             'NEXT_PUBLIC_SITE_URL':'https://test.invalid','BILLING_PUBLIC_URL':'https://test.invalid',
             'BILLING_EMAIL_FROM':'Uji <mail@test.invalid>','BILLING_RESEND_KEY':'test-mail-key',
             'LUMAPOS_BILLING_WORKER':'true'}
        with contextlib.redirect_stdout(io.StringIO()) as output:
            report=u.env_config.payment_report
            self.assertEqual(report({}),[])
            self.assertEqual(report(env),[])
            self.assertTrue(report({**env,'BILLING_MIDTRANS_MODE':'production'}))
            self.assertTrue(report({**env,'BILLING_PUBLIC_URL':'http://test.invalid'}))
            self.assertTrue(report({**env,'BILLING_RESEND_KEY':''}))
            self.assertTrue(report({**env,'BILLING_EMAIL_FROM':'bad-address'}))
            self.assertEqual(report({'MIDTRANS_MODE':'production'}),[])
            self.assertTrue(report({**env,'BILLING_MIDTRANS_SERVER_KEY':'SB-Mid-client-fake'}))
            self.assertEqual(report({**env,'BILLING_MIDTRANS_SIGNATURE_SECRET_KEY':''}),[])
        self.assertIn('Mode lama',output.getvalue())
        for secret in env.values():
            self.assertNotIn(secret,output.getvalue())


class ArchiveCheck(unittest.TestCase):
    def test_cleanup_only_unused_exact_exports(self):
        import subprocess
        with tempfile.TemporaryDirectory() as d, contextlib.ExitStack() as stack:
            root = Path(d)
            repo = root/'repo'
            repo.mkdir()
            def git(*args):
                return subprocess.check_output(['git','-C',str(repo),*args],text=True).strip()
            git('init','-q')
            (repo/'code').write_text('example\n')
            git('add','code')
            git('-c','user.name=Test','-c','user.email=t@example.invalid','commit','-qm','test')
            revision = git('rev-parse','HEAD')
            legacy, copies = root/'old',root/'backups'
            conf = repo/'.env.local'
            conf.write_text('private')
            folders=[]
            for i in range(4):
                folder = legacy/f'20261226-11232{i}-496d96b5'
                app = folder/'app'
                app.mkdir(parents=True)
                git('archive','--output='+str(folder/'release.tar'),'HEAD')
                (app/'code').write_text('example\n')
                (app/'.env.local').symlink_to(conf)
                (folder/'progress.txt').write_text('target '+revision+' | image')
                (folder/'database.dump').write_text('must survive')
                folders.append(folder)
            (folders[1]/'app/code').write_text('manual changes')
            (folders[2]/'app/extra').write_text('outside git')
            def inspect(_):
                return {'Config':{'Labels':{}}, 'Mounts':[{'Source':str(folders[3]/'app/code')}]}
            stack.enter_context(patch.object(u.ops,'REV',revision))
            stack.enter_context(patch.multiple(u,ROOT=repo,LEGACY=legacy,BACKUPS=copies,CONFIG=conf,
                inspect=inspect,run=lambda *args:'container',git=git))
            stack.enter_context(contextlib.redirect_stdout(io.StringIO()))
            u.clean_legacy(root/'fake-downloads')
            saved=copies/'riwayat-rilis'/folders[0].name
            self.assertFalse(folders[0].exists())
            self.assertFalse((saved/'app').exists())
            self.assertFalse((saved/'release.tar').exists())
            self.assertEqual((saved/'database.dump').read_text(),'must survive')
            self.assertEqual(conf.read_text(),'private')
            for f in folders[1:]:
                self.assertTrue((f/'app').exists())
                self.assertTrue((f/'release.tar').is_file())

    def test_schema_guard(self):
        files=['15-tenant-retirement.sql','16-ledger-reconciliation.sql','17-shift-lookup.sql','18-license-management.sql','19-account-postings.sql','20-kds-status.sql','21-shift-waiver.sql','22-stock-postings.sql','23-commerce.sql','24-native-qris.sql','25-qris-mdr.sql','26-register-controls.sql','27-saas-billing.sql','28-flexible-billing.sql','29-self-service.sql','30-account-security.sql','31-security-events.sql','32-checkout-reliability.sql','33-member-care.sql','34-subscriber-email.sql']
        for i in range(len(files)+1):
            replies=['t','\n'.join(files[:i])] if i else ['f']
            with self.subTest(installed=i), patch.object(u,'sql',side_effect=replies):
                self.assertEqual([p.name for p in u.plan('temp')],files[i:])
        with patch.object(u,'sql',side_effect=['t',files[-1]]), self.assertRaises(u.Halt):
            u.plan('temp')
        with patch.object(u,'MIGRATIONS',(*u.MIGRATIONS[:-1],(files[-1],''))), self.assertRaises(u.Halt):
            u.plan('temp')
        with patch.object(u,'MIGRATIONS',(('15-untested.sql',''),)), self.assertRaises(u.Halt):
            u.plan('temp')

    def test_dynamic_site_url(self):
        self.assertTrue(u.ops.valid_site('https://lumapos.digitune.web.id'))
        self.assertTrue(u.ops.valid_site('https://pos.toko-baru.com:8443/'))
        self.assertTrue(u.ops.valid_site('http://localhost:3200'))
        self.assertFalse(u.ops.valid_site('https://bad host/path'))
        self.assertFalse(u.ops.valid_site('ftp://example.com'))
        self.assertEqual(
            u.ops.site_url({'NEXT_PUBLIC_SITE_URL': 'https://pos.toko-baru.com/'}),
            'https://pos.toko-baru.com',
        )
        self.assertIn(
            'NEXT_PUBLIC_SITE_URL',
            u.env_config.changed_settings(
                {'NEXT_PUBLIC_SITE_URL': 'https://lumapos.digitune.web.id'},
                {'NEXT_PUBLIC_SITE_URL': 'https://old.example.com'},
            ),
        )

if __name__=='__main__':
    unittest.main()
