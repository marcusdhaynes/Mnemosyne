import hashlib
import json
import os
import subprocess
import sys
import importlib.util
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('provenance', Path(__file__).resolve().parents[1]/'mobile/tool/dependency_provenance.py')
p = importlib.util.module_from_spec(spec)
spec.loader.exec_module(p)

class EvidenceTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        (self.root/'pubspec.yaml').write_bytes(b'name: fixture\n')
        (self.root/'pubspec.lock').write_bytes(b'packages: {}\n')
        self.out = self.root/'evidence'
        self.sdk = {'frameworkVersion':'3.50.1','frameworkRevision':'fixture'}
    def run_snapshot(self, **kwargs):
        args = dict(root=self.root,output=self.out,target='ios',commit='a'*40,run_id='1',attempt='1',sdk=self.sdk)
        return p.snapshot(**(args|kwargs))
    def test_exact_bytes_and_identity(self):
        result = self.run_snapshot()
        self.assertEqual(result['commit'],'a'*40)
        for name in ('pubspec.yaml','pubspec.lock'):
            data = (self.root/name).read_bytes()
            self.assertEqual((self.out/name).read_bytes(),data)
            self.assertEqual(result['inputs'][name]['sha256'],hashlib.sha256(data).hexdigest())
        self.assertTrue((self.out/'dependency-provenance.json').is_file())
    def test_missing_lock(self):
        (self.root/'pubspec.lock').unlink()
        with self.assertRaises(ValueError): self.run_snapshot()
    def test_wrong_sdk(self):
        with self.assertRaises(ValueError): self.run_snapshot(sdk={'frameworkVersion':'0'})
    def test_wrong_run_identity(self):
        with self.assertRaises(ValueError): self.run_snapshot(attempt='0')
    def test_empty_lock(self):
        (self.root/'pubspec.lock').write_bytes(b'')
        with self.assertRaises(ValueError): self.run_snapshot()
    def test_existing_output_not_overwritten(self):
        self.out.mkdir()
        with self.assertRaises(FileExistsError): self.run_snapshot()

    def invoke_cli(self, data):
        return subprocess.run([sys.executable, str(Path(p.__file__).resolve()), '--target', 'windows', '--output', str(self.out)],
                              input=data, text=True, capture_output=True, cwd=self.root,
                              env=dict(os.environ, GITHUB_SHA='a'*40, GITHUB_RUN_ID='1', GITHUB_RUN_ATTEMPT='1'), timeout=15)
    def test_cli_reads_sdk_from_stdin(self):
        result = self.invoke_cli(json.dumps(self.sdk))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout)['target'], 'windows')
        self.assertTrue((self.out/'dependency-provenance.json').is_file())
    def test_invalid_stdin_fails(self):
        for data in ('', 'not json', '[]', '{"frameworkVersion":"wrong"}'):
            self.assertNotEqual(self.invoke_cli(data).returncode, 0)
            self.assertFalse(self.out.exists())

if __name__ == '__main__': unittest.main()

