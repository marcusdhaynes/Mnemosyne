"""Record resolved native dependency evidence without changing resolution."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import sys

TARGETS = ('apk', 'ios', 'macos', 'windows', 'linux')

def snapshot(root, output, target, commit, run_id, attempt, sdk):
    if target not in TARGETS or not re.fullmatch(r'[a-f0-9]{40}', commit):
        raise ValueError('Invalid native build identity')
    if not all(re.fullmatch(r'[1-9][0-9]*', x) for x in (run_id, attempt)):
        raise ValueError('Invalid workflow identity')
    if sdk.get('frameworkVersion') != '3.50.1':
        raise ValueError('Unexpected Flutter SDK version')
    files = {}
    for name in ('pubspec.yaml', 'pubspec.lock'):
        path = root / name
        if path.is_symlink() or not path.is_file():
            raise ValueError(f'Missing or unsafe dependency input: {name}')
        data = path.read_bytes()
        if not data.strip():
            raise ValueError(f'Empty dependency input: {name}')
        files[name] = data
    output.mkdir(parents=True, exist_ok=False)
    report = dict(target=target, commit=commit, run_id=run_id, run_attempt=attempt,
                  sdk={k:sdk.get(k) for k in ('frameworkVersion','frameworkRevision','engineRevision','dartSdkVersion')},
                  inputs={n:dict(bytes=len(b),sha256=hashlib.sha256(b).hexdigest()) for n,b in files.items()})
    for name, data in files.items():
        (output / name).write_bytes(data)
    (output / 'dependency-provenance.json').write_text(json.dumps(report, indent=2, sort_keys=True)+'\n')
    return report

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--target', choices=TARGETS, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    sdk = json.load(sys.stdin)
    if not isinstance(sdk, dict):
        raise ValueError('Expected Flutter SDK metadata object')
    print(json.dumps(snapshot(Path('.'), args.output, args.target, os.environ['GITHUB_SHA'],
                             os.environ['GITHUB_RUN_ID'], os.environ['GITHUB_RUN_ATTEMPT'], sdk), indent=2))

if __name__ == '__main__':
    main()
