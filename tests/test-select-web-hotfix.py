import importlib.util
from pathlib import Path
import subprocess
import unittest

spec = importlib.util.spec_from_file_location('selector', Path(__file__).resolve().parents[1] / 'tools/select-web-hotfix.py')
s = importlib.util.module_from_spec(spec)
spec.loader.exec_module(s)


class ScopeSelectionTests(unittest.TestCase):
    def setUp(self):
        self.env = dict(GITHUB_EVENT_NAME='push', GITHUB_REF='refs/heads/main', GITHUB_SHA='a'*40)
        self.run = dict(head_sha='b'*40, id=10, head_branch='main', event='push', status='completed', conclusion='success')
    def choose(self, runs=None, check=lambda sha, run: True):
        return s.select(self.env, lambda: [self.run] if runs is None else runs, check)
    def test_proven_baseline(self): self.assertEqual(self.choose(), ('b'*40, '10'))
    def test_unproven_baseline(self): self.assertIsNone(self.choose(check=lambda *args: False))
    def test_manual_pr_and_other_branch(self):
        for event, ref in [('workflow_dispatch','refs/heads/main'), ('pull_request','refs/pull/1/merge'), ('push','refs/heads/test')]:
            self.env.update(GITHUB_EVENT_NAME=event, GITHUB_REF=ref)
            self.assertIsNone(s.select(self.env, lambda: self.fail('API called'), lambda *args: self.fail('scope called')))
    def test_self_or_failed_or_wrong_branch(self):
        runs = [dict(self.run, head_sha='a'*40), dict(self.run, conclusion='failure'), dict(self.run, head_branch='test'), dict(self.run, event='workflow_dispatch')]
        self.assertIsNone(self.choose(runs, lambda *args: self.fail('invalid baseline checked')))
    def test_try_older_full_baseline(self):
        self.assertEqual(self.choose([self.run, dict(self.run, id=9, head_sha='c'*40)], lambda sha, run: run=='9'), ('c'*40,'9'))
    def test_api_unavailable(self):
        def fail(): raise OSError('unavailable')
        self.assertIsNone(s.select(self.env, fail, lambda *args: self.fail('scope called')))
    def test_timeout(self):
        def fail(*args): raise subprocess.TimeoutExpired('check',45)
        self.assertIsNone(self.choose(check=fail))
    def test_bounded_candidates(self):
        calls=[]
        self.assertIsNone(self.choose([dict(self.run,id=i+1) for i in range(25)], lambda *args: calls.append(args) or False))
        self.assertEqual(len(calls),20)

if __name__ == '__main__': unittest.main()
