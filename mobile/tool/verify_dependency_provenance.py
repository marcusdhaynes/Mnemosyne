"""Check native dependency identity again after all mandatory acceptance steps."""
import argparse
import hashlib
import json
import os
from pathlib import Path


def verify(root, evidence, target, commit, run_id, attempt):
    def read(path):
        if path.is_symlink() or not path.is_file():
            raise ValueError(f'Missing or unsafe evidence: {path}')
        return path.read_bytes()
    report = json.loads(read(evidence / 'dependency-provenance.json'))
    expected = dict(target=target, commit=commit, run_id=run_id, run_attempt=attempt)
    if any(report.get(k) != v for k, v in expected.items()):
        raise ValueError('Dependency provenance identity mismatch')
    verified = {}
    for name in ('pubspec.yaml', 'pubspec.lock'):
        before = read(evidence / name)
        after = read(root / name)
        digest = dict(bytes=len(before), sha256=hashlib.sha256(before).hexdigest())
        if not before.strip() or digest != report['inputs'][name] or before != after:
            raise ValueError(f'Dependency identity changed or invalid: {name}')
        verified[name] = digest
    return dict(expected, inputs=verified, unchanged=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--target', choices=('apk', 'ios', 'macos', 'windows', 'linux'), required=True)
    parser.add_argument('--evidence', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    report = verify(Path('.'), args.evidence, args.target, os.environ['GITHUB_SHA'],
                    os.environ['GITHUB_RUN_ID'], os.environ['GITHUB_RUN_ATTEMPT'])
    with args.output.open('x', encoding='utf-8') as stream:
        json.dump(report, stream, indent=2, sort_keys=True)
        stream.write('\n')
    print(json.dumps(report, sort_keys=True))


if __name__ == '__main__':
    main()
