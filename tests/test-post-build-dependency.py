import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('verify', Path(__file__).resolve().parents[1] / 'mobile/tool/verify_dependency_provenance.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class DependencyTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.evidence = self.root / 'evidence'
        self.evidence.mkdir()
        self.identity = dict(target='linux', commit='a'*40, run_id='1', run_attempt='2')
        inputs = {}
        for name, data in [('pubspec.yaml', b'name: fixture\n'), ('pubspec.lock', b'packages: {}\n')]:
            (self.root / name).write_bytes(data)
            (self.evidence / name).write_bytes(data)
            inputs[name] = dict(bytes=len(data), sha256=hashlib.sha256(data).hexdigest())
        self.report = dict(self.identity, inputs=inputs)
        self.write_report()

    def write_report(self):
        (self.evidence / 'dependency-provenance.json').write_text(json.dumps(self.report))

    def check(self):
        return module.verify(self.root, self.evidence, 'linux', 'a'*40, '1', '2')

    def test_unchanged(self):
        self.assertTrue(self.check()['unchanged'])
        self.assertEqual(self.check()['inputs'], self.report['inputs'])

    def test_changed_lock(self):
        (self.root / 'pubspec.lock').write_bytes(b'changed')
        with self.assertRaises(ValueError): self.check()

    def test_changed_manifest(self):
        (self.root / 'pubspec.yaml').write_bytes(b'changed')
        with self.assertRaises(ValueError): self.check()

    def test_missing_file(self):
        (self.root / 'pubspec.lock').unlink()
        with self.assertRaises(ValueError): self.check()

    def test_tampered_evidence(self):
        self.report['inputs']['pubspec.lock']['sha256'] = 'b'*64
        self.write_report()
        with self.assertRaises(ValueError): self.check()

    def test_wrong_attempt(self):
        self.report['run_attempt'] = '3'
        self.write_report()
        with self.assertRaises(ValueError): self.check()

    def test_symlink_rejected(self):
        (self.evidence / 'pubspec.lock').unlink()
        (self.evidence / 'pubspec.lock').symlink_to(self.root / 'pubspec.lock')
        with self.assertRaises(ValueError): self.check()


if __name__ == '__main__':
    unittest.main()
