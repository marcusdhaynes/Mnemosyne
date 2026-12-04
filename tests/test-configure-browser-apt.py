import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('apt_sources', Path(__file__).resolve().parents[1] / 'tools' / 'configure-browser-apt.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
BASE = """Types: deb
URIs: mirror+file:/etc/apt/apt-mirrors.txt
Suites: noble noble-updates noble-backports
Components: main universe restricted multiverse
Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg

Types: deb
URIs: http://azure.archive.ubuntu.com/ubuntu
Suites: noble-security
Components: main universe restricted multiverse
Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg
"""

class Sources(unittest.TestCase):
    def test_preserves_all_non_uri_fields(self):
        expected = BASE.replace('mirror+file:/etc/apt/apt-mirrors.txt', module.OFFICIAL).replace('http://azure.archive.ubuntu.com/ubuntu', module.SECURITY)
        self.assertEqual(module.configure(BASE), expected)
        self.assertEqual(module.configure(expected), expected)
    def test_unknown_uri(self):
        with self.assertRaises(ValueError):
            module.configure(BASE.replace('http://azure.archive.ubuntu.com/ubuntu', 'https://other.invalid/ubuntu'))
    def test_wrong_release(self):
        with self.assertRaises(ValueError):
            module.configure(BASE.replace('noble-security', 'jammy-security'))
    def test_missing_signature(self):
        with self.assertRaises(ValueError):
            module.configure(BASE.replace('/usr/share/keyrings/ubuntu-archive-keyring.gpg','/tmp/other.gpg'))
    def test_insecure_source(self):
        with self.assertRaises(ValueError):
            module.configure(BASE.replace('Types: deb','Types: deb\nTrusted: yes'))
    def test_empty(self):
        with self.assertRaises(ValueError):
            module.configure('# empty')

if __name__ == '__main__':
    unittest.main()
