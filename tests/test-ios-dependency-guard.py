import importlib.util
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('guard', Path(__file__).resolve().parents[1] / 'mobile/tool/ios_dependency_guard.py')
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)


class GuardTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        (self.root / '.dart_tool').mkdir()
        (self.root / 'pubspec.yaml').write_text('name: fixture\n')
        (self.root / 'pubspec.lock').write_text('packages: {}\n')
        (self.root / '.dart_tool/package_config.json').write_text('{"configVersion":2,"packages":[{"name":"fixture"}]}')

    def drive(self, logged):
        return guard.drive_with_resolved_dependencies(self.root, 'fixture-device', ['--dart-define=BUILD_SHA=fixture'], self.root, logged=logged)

    def test_preserves_driver_target_and_timeout(self):
        calls = []
        result = self.drive(lambda *args: calls.append(args))
        self.assertEqual(result, guard.dependency_identity(self.root))
        self.assertEqual(calls, [(['flutter', 'drive', '--no-pub', '--driver=test_driver/ios_integration_driver.dart', '--target=integration_test/ios_library_test.dart', '--keep-app-running', '-d', 'fixture-device', '--dart-define=BUILD_SHA=fixture'], self.root / 'integration-test.log', 1200)])

    def test_missing_lock_prevents_driver(self):
        (self.root / 'pubspec.lock').unlink()
        with self.assertRaises(ValueError): self.drive(lambda *args: self.fail('driver started'))

    def test_invalid_config_prevents_driver(self):
        (self.root / '.dart_tool/package_config.json').write_text('{}')
        with self.assertRaises(ValueError): self.drive(lambda *args: self.fail('driver started'))

    def test_changed_lock_rejected(self):
        with self.assertRaisesRegex(ValueError, 'changed during'):
            self.drive(lambda *args: (self.root / 'pubspec.lock').write_text('changed'))

    def test_driver_failure_propagates(self):
        def failed(*args): raise RuntimeError('integration failed')
        with self.assertRaisesRegex(RuntimeError, 'integration failed'): self.drive(failed)

    def test_optional_xcode_timing(self):
        log = self.root / 'build.log'
        log.write_text('Xcode build done.   577.2s\n')
        self.assertEqual(guard.xcode_seconds(log), 577.2)
        log.write_text('no build timing\n')
        self.assertIsNone(guard.xcode_seconds(log))
        log.write_text('Xcode build done. 1.2s\nXcode build done. 2.3s\n')
        self.assertIsNone(guard.xcode_seconds(log))


if __name__ == '__main__': unittest.main()
