import importlib.util
import json
from pathlib import Path
import subprocess
import unittest

path = Path(__file__).with_name('wait-pages-artifact.py')
if not path.exists():
    path = Path(__file__).resolve().parents[1] / 'tools' / 'wait-pages-artifact.py'
spec = importlib.util.spec_from_file_location('guard', path)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


def response(items):
    return subprocess.CompletedProcess([], 0, json.dumps({'artifacts': items, 'total_count': len(items)}), '')


def item(**changes):
    return dict(id=123, name='github-pages', expired=False, size_in_bytes=42) | changes


class GuardTests(unittest.TestCase):
    def exercise(self, results, attempts=3):
        calls, delays = [], []
        def call(args, **kwargs):
            calls.append(args)
            value = results.pop(0)
            if isinstance(value, Exception):
                raise value
            return value
        result = module.wait_for_artifact('owner/repo', '42', attempts=attempts, call=call, sleep=delays.append)
        return result, calls, delays

    def test_immediate(self):
        value, calls, delays = self.exercise([response([item()])])
        self.assertEqual((value, len(calls), delays), (123, 1, []))
        self.assertIn('/42/artifacts?', calls[0][-1])

    def test_propagation_and_transient(self):
        value, calls, delays = self.exercise([response([]), subprocess.CompletedProcess([], 1, '', 'HTTP 503'), response([item()])])
        self.assertEqual((value, len(calls), delays), (123, 3, [1, 2]))

    def test_timeout(self):
        self.assertEqual(self.exercise([subprocess.TimeoutExpired('gh', 15), response([item()])])[0], 123)

    def test_missing_exhausts(self):
        with self.assertRaisesRegex(RuntimeError, 'bounded attempts'):
            self.exercise([response([])] * 3)

    def test_denied_fails_closed(self):
        with self.assertRaisesRegex(RuntimeError, 'Non-transient'):
            self.exercise([subprocess.CompletedProcess([], 1, '', 'HTTP 403')])

    def test_expired_empty_duplicate(self):
        for entries in [[item(expired=True)], [item(size_in_bytes=0)], [item(), item(id=456)]]:
            with self.subTest(entries=entries), self.assertRaises(RuntimeError):
                self.exercise([response(entries)])


if __name__ == '__main__':
    unittest.main()
