"""Package exactly one successful native build with immutable provenance."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import tarfile

TARGETS = {
    'apk': ('build/app/outputs/flutter-apk/app-release.apk', 'android.apk'),
    'ios': ('build/ios/iphoneos/Runner.app', 'ios-unsigned.tar.gz'),
    'macos': ('build/macos/Build/Products/Release/iris.app', 'macos.tar.gz'),
    'windows': ('build/windows/x64/runner/Release', 'windows.tar.gz'),
    'linux': ('build/linux/x64/release/bundle', 'linux.tar.gz'),
}

def sha256(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()

def package(root, output, target, commit, run_id, attempt):
    if not re.fullmatch(r'[0-9a-f]{40}', commit):
        raise ValueError('Expected a full Git commit SHA')
    path, suffix = TARGETS[target]
    source = root / path
    if target == 'macos' and not source.exists():
        apps = list(source.parent.glob('*.app'))
        if len(apps) == 1:
            source = apps[0]
    if target == 'apk':
        if not source.is_file() or source.stat().st_size == 0:
            raise FileNotFoundError(source)
    elif not source.is_dir() or not any(p.is_file() for p in source.rglob('*')):
        raise FileNotFoundError(source)
    version = re.search(r'^version:\s*(\S+)', (root / 'pubspec.yaml').read_text(), re.M).group(1)
    output.mkdir(parents=True, exist_ok=True)
    artifact = output / ('mnemosyne-' + version.replace('+','-') + '-' + commit[:12] + '-' + suffix)
    if target == 'apk':
        shutil.copyfile(source, artifact)
    else:
        with tarfile.open(artifact, 'w:gz', dereference=False) as archive:
            archive.add(source, arcname=source.name)
    manifest = {'version': version, 'commit': commit, 'target': target,
                'run_id': run_id, 'run_attempt': attempt, 'artifact': artifact.name,
                'bytes': artifact.stat().st_size, 'sha256': sha256(artifact),
                'channel': 'stable', 'qualification': 'build artifact only; device acceptance not established',
                'signing': 'unsigned' if target == 'ios' else 'not independently verified'}
    (output / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
    print(json.dumps(manifest))
    return manifest

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--target', choices=TARGETS, required=True)
    parser.add_argument('--root', type=Path, default=Path('.'))
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    package(args.root, args.output, args.target, os.environ['GITHUB_SHA'], os.environ['GITHUB_RUN_ID'], os.environ['GITHUB_RUN_ATTEMPT'])
