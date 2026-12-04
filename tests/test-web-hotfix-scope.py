import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / 'tools/check-web-hotfix-scope.sh'
NAMES = ['web', 'qualify-release', 'native (ubuntu-latest, apk)',
         'native (ubuntu-latest, linux)', 'native (macos-latest, ios)',
         'native (macos-latest, macos)', 'native (windows-latest, windows)']

class ScopeTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.git('init', '-q')
        self.git('config', 'user.name', 'CI fixture')
        self.git('config', 'user.email', 'ci@example.invalid')
        self.base = self.commit('web/app.js', 'base')
        self.head = self.commit('web/app.js', 'next')
        self.bin = self.root / 'bin'
        self.bin.mkdir()
        self.fake('gh', '#!/bin/bash\ncase "$2" in */attempts/*) cat "$JOB_FIXTURE";; *) cat "$RUN_FIXTURE";; esac\n')
        self.run = dict(id=1, head_sha=self.base, head_branch='main', status='completed', conclusion='success', run_attempt=2)
        self.jobs = [dict(id=i+1, name=name, head_sha=self.base, run_id=1, run_attempt=2, status='completed', conclusion='success') for i,name in enumerate(NAMES)]
    def git(self, *args):
        return subprocess.check_output(['git', *args], cwd=self.root, text=True).strip()
    def commit(self, name, contents):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(contents)
        self.git('add', name)
        self.git('commit', '-qm', name)
        return self.git('rev-parse', 'HEAD')
    def fake(self, name, contents):
        p = self.bin / name
        p.write_text(contents)
        p.chmod(0o755)
    def check(self, eligible, error=False):
        rf, jf, out = [self.root / x for x in ('run.json','jobs.json','output')]
        rf.write_text(json.dumps(self.run))
        jf.write_text(json.dumps(dict(total_count=len(self.jobs), jobs=self.jobs)))
        out.write_text('')
        env = dict(os.environ, PATH=str(self.bin)+os.pathsep+os.environ['PATH'], BASELINE=self.base,
                   BASELINE_RUN='1', GITHUB_SHA=self.head, GITHUB_REPOSITORY='fixture/repo', GITHUB_OUTPUT=str(out),
                   RUN_FIXTURE=str(rf), JOB_FIXTURE=str(jf))
        p = subprocess.run(['bash', str(SCRIPT)], cwd=self.root, env=env, capture_output=True, text=True)
        self.assertEqual(p.returncode != 0, error, p.stderr)
        self.assertEqual(out.read_text().splitlines()[-1], 'eligible='+str(eligible).lower())
    def test_web_only(self): self.check(True)
    def test_native_change(self):
        self.head = self.commit('mobile/lib/main.dart', 'changed')
        self.check(False)
    def test_workflow_change(self):
        self.head = self.commit('.github/workflows/verify.yml', 'changed')
        self.check(False)
    def test_diff_failure(self):
        import shutil
        real = shutil.which('git')
        self.fake('git', '#!/bin/bash\nif [[ "$1" == diff ]]; then exit 42; fi\nexec "'+real+'" "$@"\n')
        self.check(False, True)
    def test_missing_aggregate(self):
        self.jobs = [j for j in self.jobs if j['name'] != 'qualify-release']
        self.check(False, True)
    def test_failed_native(self):
        self.jobs[-1]['conclusion'] = 'failure'
        self.check(False, True)
    def test_wrong_attempt(self):
        self.jobs[-1]['run_attempt'] = 1
        self.check(False, True)
    def test_wrong_baseline_sha(self):
        self.run['head_sha'] = 'a'*40
        self.check(False, True)

if __name__ == '__main__': unittest.main()
