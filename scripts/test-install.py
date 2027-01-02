"""Simulated Docker CLI only. No daemon, network or live configuration."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


class FreshInstall(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.repo = Path(work.name)
        for path in ['.env.example','install.sh','lumapos.sh','scripts/install.mjs','scripts/manage.mjs',
                     'db/admin/auth-role.sql','db/admin/runtime-roles.sql','db/admin/readiness.sql']:
            target = self.repo / path
            target.parent.mkdir(exist_ok=True, parents=True)
            shutil.copy(ROOT/path, target)
        docker = self.repo/'docker'
        docker.write_text("""#!/bin/sh
set -eu
case "$*" in
  'compose version'|'ps -a '*) exit 0 ;;
  'volume ls '*) echo "${EXISTING:-}"; exit 0 ;;
  *'exec -T lumapos-db psql '*)
      input=$(cat)
      case "$input" in
        *to_regclass*|*'AS isolated'*) echo t ;;
        *'CREATE ROLE lumapos_app'*) echo roles >> steps ;;
      esac ;;
  *'up -d --wait lumapos-db') echo database >> steps ;;
  *'up -d --build --wait lumapos-web') echo web >> steps ;;
  *) exit 1 ;;
esac
""")
        docker.chmod(0o700)
        (self.repo/'health.cjs').write_text("""global.fetch=async url=>{
          if (url!=="http://127.0.0.1:3200/api/health")process.exit(2);
          return {ok:true,json:async()=>({database:'connected'})}
        };""")
        self.config = self.repo/'.env.local'

    def install(self,existing=''):
        return subprocess.run(['bash','install.sh','docker'],cwd=self.repo,
            env={'PATH':str(self.repo)+os.pathsep+os.environ['PATH'],'EXISTING':existing,
                 'NODE_OPTIONS':'--require ./health.cjs'},capture_output=True,text=True,timeout=15)

    def test_new_docker(self):
        result=self.install()
        self.assertEqual(result.returncode,0,result.stderr)
        self.assertEqual((self.repo/'steps').read_text().splitlines(),['database','roles','web'])
        original=self.config.read_bytes()
        pairs=dict(line.split('=',1) for line in original.decode().splitlines() if line and not line.startswith('#'))
        self.assertEqual(pairs['DATABASE_URL'],pairs['APP_DATABASE_URL'])
        self.assertIn('@lumapos-db:',pairs['DATABASE_URL'])
        self.assertNotIn('GANTI_',str(pairs))
        self.assertEqual(self.config.stat().st_mode & 0o777,0o600)
        self.assertRegex(pairs['AUTH_MFA_KEY'],r'^[0-9a-f]{64}$')
        self.assertNotEqual(pairs['AUTH_MFA_KEY'],pairs['AUTH_SECRET'])
        for key in ('PLATFORM_ADMIN_PASSWORD','POSTGRES_PASSWORD','AUTH_SECRET','AUTH_MFA_KEY'):
            self.assertNotIn(pairs[key],result.stdout+result.stderr)
        self.assertNotEqual(self.install().returncode,0)
        self.assertEqual(self.config.read_bytes(),original)

    def test_existing_volume(self):
        self.assertNotEqual(self.install('lumapos_lumapos_pgdata').returncode,0)
        self.assertFalse(self.config.exists())
        self.assertFalse((self.repo/'steps').exists())


if __name__ == '__main__':
    unittest.main()
