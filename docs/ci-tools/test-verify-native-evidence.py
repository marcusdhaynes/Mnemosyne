import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
import zipfile

spec = importlib.util.spec_from_file_location('verify', Path(__file__).with_name('verify-native-evidence.py'))
v = importlib.util.module_from_spec(spec)
spec.loader.exec_module(v)


class EvidenceTests(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.root = Path(t.name)
        self.identity = dict(commit='a'*40, run_id='1', run_attempt='2')
        self.index = dict(self.identity, targets={})
        for target in v.TARGETS:
            self.add(target)

    def archive(self, name, contents):
        path = self.root / name
        with zipfile.ZipFile(path, 'w') as z:
            for n, b in contents.items(): z.writestr(n, b)
        return dict(file=name, sha256=v.sha(path.read_bytes()))

    def add(self, target, lock=b'packages: {}\n', wrong=False, unchanged=True):
        manifest = b'name: fixture\r\n' if target == 'windows' else b'name: fixture\n'
        contents = {'pubspec.yaml': manifest, 'pubspec.lock': lock}
        inputs = {n: dict(bytes=len(b), sha256=v.sha(b)) for n,b in contents.items()}
        report = dict(self.identity, target=target, inputs=inputs, sdk=dict(frameworkVersion='3.50.1', frameworkRevision='a', engineRevision='b', dartSdkVersion='c'))
        if wrong: report['run_attempt']='3'
        contents['dependency-provenance.json']=json.dumps(report)
        entry=self.archive(target+'.zip', contents)
        entry['post_build']=self.archive(target+'-post.zip', {'post-build-dependency.json':json.dumps(dict(self.identity, target=target, inputs=inputs, unchanged=unchanged))})
        self.index['targets'][target]=entry

    def check(self): return v.verify(self.index,self.root)
    def test_complete_and_crlf(self):
        self.assertEqual(self.check()['status'],'VERIFIED_POST_BUILD')
        self.assertEqual(self.check()['targets']['windows']['crlf_count'],1)
    def test_missing_target(self):
        del self.index['targets']['ios']
        with self.assertRaises(ValueError): self.check()
    def test_lock_drift(self):
        self.add('linux',lock=b'packages: {changed: yes}\n')
        with self.assertRaises(ValueError): self.check()
    def test_wrong_attempt(self):
        self.add('ios',wrong=True)
        with self.assertRaises(ValueError): self.check()
    def test_failed_post(self):
        self.add('apk',unchanged=False)
        with self.assertRaises(ValueError): self.check()
    def test_digest_mismatch(self):
        self.index['targets']['macos']['sha256']='b'*64
        with self.assertRaises(ValueError): self.check()
    def test_pre_only_explicit(self):
        self.index['require_post_build']=False
        self.assertEqual(self.check()['status'],'VERIFIED_PRE_BUILD_ONLY')
    def test_missing_post(self):
        del self.index['targets']['windows']['post_build']
        with self.assertRaises(KeyError): self.check()

if __name__ == '__main__': unittest.main()
