import importlib.util
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('assets', Path(__file__).resolve().parents[1] / 'tools/verify-staged-assets.py')
assets = importlib.util.module_from_spec(spec)
spec.loader.exec_module(assets)


class AssetTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        (self.root / 'a').write_bytes(b'alpha')
        (self.root / 'b').write_bytes(b'beta')
        self.expected = assets.inventory(self.root)

    def test_unchanged(self):
        self.assertEqual(assets.verify(self.root, self.expected), self.expected)

    def test_mutated_bytes(self):
        (self.root / 'a').write_bytes(b'ALPHA')
        with self.assertRaises(ValueError): assets.verify(self.root, self.expected)

    def test_extra_file(self):
        (self.root / 'c').touch()
        with self.assertRaises(ValueError): assets.verify(self.root, self.expected)

    def test_missing_file(self):
        (self.root / 'a').unlink()
        with self.assertRaises(ValueError): assets.verify(self.root, self.expected)

    def test_symlink(self):
        (self.root / 'c').symlink_to(self.root / 'a')
        with self.assertRaises(ValueError): assets.verify(self.root, self.expected)

    def test_single_fixture(self):
        expected = assets.inventory(self.root, 'a')
        (self.root / 'b').unlink()
        self.assertEqual(assets.verify(self.root, expected, 'a'), expected)
        (self.root / 'a').unlink()
        with self.assertRaises(ValueError): assets.verify(self.root, expected, 'a')


if __name__ == '__main__': unittest.main()
