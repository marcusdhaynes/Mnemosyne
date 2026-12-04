import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / 'tools/install-linux-ci-deps.sh'

class AptTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.log = self.root / 'calls.jsonl'
        sudo = self.root / 'sudo'
        sudo.write_text('#!/usr/bin/env python3\nimport json,os,sys\nwith open(os.environ["CALL_LOG"],"a") as f: f.write(json.dumps(sys.argv[1:])+"\\n")\nif os.environ.get("FAIL_PHASE") in sys.argv[1:]: sys.exit(42)\n')
        sudo.chmod(0o755)
        self.env = dict(os.environ, PATH=str(self.root)+os.pathsep+os.environ['PATH'], GITHUB_ACTIONS='true', RUNNER_OS='Linux', CALL_LOG=str(self.log))
    def run_phase(self, phase, **changes):
        return subprocess.run(['bash',str(SCRIPT),phase],env=self.env|changes,capture_output=True,text=True,timeout=10)
    def calls(self):
        return [json.loads(line) for line in self.log.read_text().splitlines()] if self.log.exists() else []
    def check_packages(self, phase, packages):
        self.assertEqual(self.run_phase(phase).returncode,0)
        update,install = self.calls()
        for call in (update,install):
            for opt in ('Acquire::Retries=3','Acquire::http::Timeout=30','Acquire::https::Timeout=30','DPkg::Lock::Timeout=60'):
                self.assertIn(opt,call)
        self.assertIn('APT::Update::Error-Mode=any',update)
        self.assertEqual(update[-1],'update')
        self.assertEqual(install[install.index('install')+1:],['-y',*packages])
    def test_build_packages(self): self.check_packages('build',['clang','cmake','ninja-build','pkg-config','libgtk-3-dev','liblzma-dev','libsqlite3-dev'])
    def test_smoke_packages(self): self.check_packages('smoke',['xvfb','xauth','openbox','xdotool','scrot','gdb','gsettings-desktop-schemas'])
    def test_update_failure_stops_install(self):
        self.assertEqual(self.run_phase('build',FAIL_PHASE='update').returncode,42)
        self.assertEqual(len(self.calls()),1)
    def test_install_failure_propagates(self):
        self.assertEqual(self.run_phase('smoke',FAIL_PHASE='install').returncode,42)
        self.assertEqual(len(self.calls()),2)
    def test_untrusted_environment(self):
        self.assertNotEqual(self.run_phase('build',GITHUB_ACTIONS='false').returncode,0)
        self.assertEqual(self.calls(),[])
    def test_unknown_phase(self):
        self.assertNotEqual(self.run_phase('other').returncode,0)
        self.assertEqual(self.calls(),[])

if __name__ == '__main__': unittest.main()
