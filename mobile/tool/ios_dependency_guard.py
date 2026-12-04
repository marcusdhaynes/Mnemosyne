"""CI-only dependency consistency and timing checks for the iOS driver."""
import hashlib
import json
from pathlib import Path
import re

INPUTS = ('pubspec.yaml', 'pubspec.lock', '.dart_tool/package_config.json')


def dependency_identity(root):
    result = {}
    for name in INPUTS:
        path = root / name
        if path.is_symlink() or not path.is_file():
            raise ValueError(f'Missing or unsafe resolved dependency input: {name}')
        data = path.read_bytes()
        if not data.strip():
            raise ValueError(f'Empty dependency input: {name}')
        if name.endswith('package_config.json'):
            config = json.loads(data)
            if config.get('configVersion') != 2 or not isinstance(config.get('packages'), list) or not config['packages']:
                raise ValueError('Invalid resolved Dart package configuration')
        result[name] = hashlib.sha256(data).hexdigest()
    return result


def drive_with_resolved_dependencies(root, udid, defines, output, *, logged):
    before = dependency_identity(root)
    # The successful normal simulator build already resolved dependencies.
    # Keep the actual integration build and all test/persistence assertions.
    logged(['flutter', 'drive', '--no-pub', '--driver=test_driver/ios_integration_driver.dart',
            '--target=integration_test/ios_library_test.dart', '--keep-app-running',
            '-d', udid, *defines], output / 'integration-test.log', 1200)
    if dependency_identity(root) != before:
        raise ValueError('Resolved dependency inputs changed during iOS integration test')
    return before


def xcode_seconds(path):
    """Optional reported Xcode time, not the entire Flutter command duration."""
    matches = re.findall(r'Xcode build done\.\s+([0-9]+(?:\.[0-9]+)?)s\b', path.read_text(errors='replace'))
    return float(matches[0]) if len(matches) == 1 else None
