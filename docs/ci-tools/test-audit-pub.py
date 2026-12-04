import importlib.util
from pathlib import Path
import unittest
import yaml

spec = importlib.util.spec_from_file_location('audit', Path(__file__).with_name('audit-pub.py'))
audit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(audit)

class AuditTests(unittest.TestCase):
    def setUp(self):
        self.doc = {'packages': {'alpha': {'source':'hosted','version':'1.2.3','description':{'name':'alpha','url':'https://pub.dev','sha256':'a'*64}}, 'flutter':{'source':'sdk','version':'0.0.0'}}}
    def inv(self): return audit.inventory(yaml.safe_dump(self.doc).encode())
    def test_inventory(self):
        inv = self.inv()
        self.assertEqual(inv['hosted'][0]['version'], '1.2.3')
        self.assertEqual(inv['sdk_not_scanned'][0]['name'], 'flutter')
    def test_unknown_source_rejected(self):
        self.doc['packages']['alpha']['source'] = 'git'
        with self.assertRaises(ValueError): self.inv()
    def test_untrusted_registry_rejected(self):
        self.doc['packages']['alpha']['description']['url'] = 'https://other.invalid'
        with self.assertRaises(ValueError): self.inv()
    def test_empty_result(self):
        self.assertEqual(audit.scan(self.inv(), lambda q:{'results':[{}]}), {})
    def test_pages(self):
        responses = iter([{'results':[{'vulns':[{'id':'A'}],'next_page_token':'next'}]}, {'results':[{'vulns':[{'id':'B'}]}]}])
        self.assertEqual(audit.scan(self.inv(), lambda q:next(responses)), {'alpha':['A','B']})
    def test_truncated_response(self):
        with self.assertRaises(ValueError): audit.scan(self.inv(), lambda q:{'results':[]})
    def test_repeated_page(self):
        with self.assertRaises(ValueError): audit.scan(self.inv(), lambda q:{'results':[{'next_page_token':'same'}]})
    def test_network_error_propagates(self):
        def fail(q): raise OSError('unreachable')
        with self.assertRaises(OSError): audit.scan(self.inv(), fail)

if __name__ == '__main__': unittest.main()
