"""Disposable local fixtures. This suite never connects to Docker or the VPS."""
import contextlib
import gzip
import io
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import restore as r

STAMP='2026-12-26_0200'
SUFFIX='_restore_1234567890abcdef'


class Restore(unittest.TestCase):
    def setUp(self):
        stack=contextlib.ExitStack()
        self.addCleanup(stack.close)
        root=Path(stack.enter_context(tempfile.TemporaryDirectory()))
        self.root=root
        self.db=root/f'lumapos-db-{STAMP}.sql.gz'
        self.db.write_bytes(gzip.compress(b'-- PostgreSQL database dump\n-- PostgreSQL database dump complete\n'))
        self.files=root/f'lumapos-uploads-{STAMP}.tar.gz'
        self.pack()
        self.config=root/'.env.local'
        self.original=b'POSTGRES_DB=lumapos_db\nAUTH_SECRET=old\n'
        self.config.write_bytes(self.original)
        stack.enter_context(patch.multiple(r,BACKUPS=root,CONFIG=self.config,PENDING=root/'pending',
                                           free=lambda path:10**10))
        stack.enter_context(contextlib.redirect_stdout(io.StringIO()))
        stack.enter_context(contextlib.redirect_stderr(io.StringIO()))

    def pack(self,name='uploads/branch/product.jpg',kind=tarfile.REGTYPE):
        with tarfile.open(self.files,'w:gz') as archive:
            item=tarfile.TarInfo(name)
            item.type=kind
            item.size=3 if kind==tarfile.REGTYPE else 0
            archive.addfile(item,io.BytesIO(b'abc'))
        self.files.chmod(0o600)
        self.db.chmod(0o600)

    def extract(self):
        folder=Path(tempfile.mkdtemp(dir=self.root))
        return r.prepare((self.db,self.files),folder)

    def test_pairs_only(self):
        self.assertEqual(list(r.pairs()),[STAMP])
        self.files.rename(self.root/'lumapos-uploads-2026-12-26_0201.tar.gz')
        self.assertFalse(r.pairs())
        self.files.symlink_to(self.db)
        self.assertFalse(r.pairs())
        with self.assertRaises(r.Halt):
            r.choose('check','../../other')

    def test_clean_tar(self):
        _,files=self.extract()
        with tarfile.open(files) as archive:
            self.assertEqual(archive.getnames(),['branch/product.jpg'])
            self.assertEqual(archive.extractfile('branch/product.jpg').read(),b'abc')

    def test_reject_links_and_unsafe_paths(self):
        for name in ('../db','/tmp/file','uploads/../tmp','uploads//photo','uploads/./test'):
            self.pack(name)
            with self.assertRaises(r.Halt):
                self.extract()
        for kind in (tarfile.SYMTYPE,tarfile.LNKTYPE,tarfile.FIFOTYPE):
            self.pack(kind=kind)
            with self.assertRaises(r.Halt):
                self.extract()

    def test_truncated_input(self):
        self.files.write_bytes(self.files.read_bytes()[:-4])
        with self.assertRaises(EOFError):
            self.extract()
        self.pack()
        self.db.write_bytes(gzip.compress(b'-- PostgreSQL database dump\n'))
        with self.assertRaises(r.Halt):
            self.extract()

    def test_repeated_config_change(self):
        config=self.original
        env={k:'example' for k in r.up.PRIVATE}
        for suffix in (SUFFIX,'_restore_abcdef1234567890'):
            config=r.config_for(config,env,suffix)
            self.assertIn(b'POSTGRES_DB=lumapos_db',config)
            self.assertEqual(config.count(b'LUMAPOS_RESTORE_SUFFIX='),1)
            self.assertIn(suffix.encode(),config)
            self.assertNotIn(b'AUTH_SECRET=old',config)

    def test_shift_block(self):
        for state in [(14,1,0),(14,0,1)]:
            with patch.object(r,'status',return_value=state),self.assertRaises(r.Halt):
                r.validate('test')

    @contextlib.contextmanager
    def simulation(self):
        def service(name,slot,path):
            return {'Id':name,'Image':name,'State':{'Running':True},
                'Config':{'Env':[k+'=example' for k in r.up.PRIVATE],
                          'Image':'lumapos-main:rev','Labels':{'com.docker.compose.project':'shop',
                                                           'com.docker.compose.service':name}},
                'Mounts':[{'Type':'volume','Destination':path,'Name':r.names('shop','')[slot]}]}
        w=service(r.WEB,1,r.UPLOAD)
        db=service(r.DB,0,r.DATA)
        self.info=('shop',r.ROOT,['docker-compose.yml'],w,db)
        self.calls=[]
        def run(*args,**kw):
            self.calls.append(args)
            if args[1] in ('stop','start'):
                w['State']['Running']=args[1]=='start'
            if args[1:3]==('volume','create'):
                return args[-1]
            if args[1:3]==('volume','inspect'):
                return SUFFIX
        with contextlib.ExitStack() as s:
            s.enter_context(patch.multiple(r,run=run,inspect=lambda name:w if name==r.WEB else db,
                status=lambda *a:(14,0,0),sql=lambda *a,**kw:'10' if 'pg_database_size' in a[1] else 'fixture',
                stage=lambda *a:('target','fixture'),confirm=lambda text:None,check_target=lambda *a:None))
            s.enter_context(patch.object(r.secrets,'token_hex',return_value=SUFFIX[9:]))
            s.enter_context(patch.object(r.sys.stdin,'isatty',return_value=True))
            s.enter_context(patch.multiple(r.ops,discover=lambda:self.info,backup=lambda *a:None))
            s.enter_context(patch.multiple(r.up,check_config=lambda *a:None,unchanged=lambda *a:None,
                git=lambda *a:{'rev-parse':'rev','branch':'main'}.get(a[0],''),plan=lambda c:[]))
            yield

    def test_check_removes_only_scratch_volumes(self):
        with self.simulation():
            r.execute('check',STAMP)
            self.assertFalse(any(c[1] in ('start','stop') for c in self.calls))
            self.assertEqual([c[-1] for c in self.calls if c[1:3]==('volume','rm')],list(r.names('shop',SUFFIX)))
            self.assertEqual(self.config.read_bytes(),self.original)

    def test_confirmation_required(self):
        with self.simulation(), patch.object(r,'confirm',side_effect=r.Halt('cancel')):
            with self.assertRaises(r.Halt):
                r.execute('restore',STAMP)
            self.assertFalse(any(c[1]=='stop' for c in self.calls))
            self.assertFalse(r.PENDING.exists())

    def test_failed_snapshot_restarts_original(self):
        with self.simulation(),patch.object(r.ops,'backup',side_effect=r.Halt('backup')):
            with self.assertRaises(r.Halt):
                r.execute('restore',STAMP)
            self.assertIn(('docker','start',r.WEB),self.calls)
            self.assertEqual(self.config.read_bytes(),self.original)
            self.assertFalse(r.PENDING.exists())

    def test_interrupted_switch_is_reversible(self):
        with self.simulation():
            with patch.object(r,'activate',side_effect=r.Halt('switch')),self.assertRaises(r.Halt):
                r.execute('restore',STAMP)
            self.assertTrue(r.PENDING.exists())
            self.assertFalse(any(c[1:3]==('volume','rm') for c in self.calls))
            with patch.object(r,'activate') as activate:
                r.rollback()
                self.assertEqual(activate.call_args.args[2],list(r.names('shop','')))
            self.assertEqual(self.config.read_bytes(),self.original)
            self.assertFalse(r.PENDING.exists())

    def test_wrong_totals_do_not_open_web(self):
        with self.simulation(),patch.object(r,'ready'),patch.object(r.up,'compose') as compose:
            with self.assertRaises(r.Halt):
                r.activate(self.info,'tag',r.names('shop',''),'different')
            self.assertEqual(compose.call_count,1)
            self.assertEqual(compose.call_args.args[-1],r.DB)

    def test_activation_order(self):
        with self.simulation(),patch.object(r,'ready'),patch.object(r.up,'compose') as compose,patch.object(r.up,'verify') as verify:
            r.activate(self.info,'tag',r.names('shop',''),'fixture')
            self.assertEqual([c.args[-1] for c in compose.call_args_list],[r.DB,r.WEB])
            verify.assert_called_once()

    def test_success_keeps_both_sets(self):
        with self.simulation(),patch.object(r,'activate') as activate:
            r.execute('restore',STAMP)
            self.assertEqual(activate.call_args.args[2],r.names('shop',SUFFIX))
            self.assertFalse(r.PENDING.exists())
            self.assertFalse(any(c[1:3]==('volume','rm') for c in self.calls))
            self.assertEqual(next(self.root.glob('before-restore-*/.env.local')).read_bytes(),self.original)


if __name__=='__main__':
    unittest.main()
