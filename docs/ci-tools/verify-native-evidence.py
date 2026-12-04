"""Independently verify native provenance archives from a single exact run."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import zipfile

TARGETS = ('apk', 'ios', 'linux', 'macos', 'windows')
FILES = {'pubspec.yaml', 'pubspec.lock', 'dependency-provenance.json'}


def sha(data):
    return hashlib.sha256(data).hexdigest()


def read_archive(path, digest, expected):
    data = path.read_bytes()
    if not re.fullmatch(r'[a-f0-9]{64}', digest) or sha(data) != digest:
        raise ValueError(f'Archive digest mismatch: {path}')
    with zipfile.ZipFile(path) as archive:
        names = archive.namelist()
        if len(names) != len(expected) or set(names) != expected:
            raise ValueError(f'Unexpected archive inventory: {path}')
        if archive.testzip() is not None:
            raise ValueError(f'Archive CRC failure: {path}')
        return {name: archive.read(name) for name in names}


def verify(index, root):
    identity = {k: index[k] for k in ('commit', 'run_id', 'run_attempt')}
    if not re.fullmatch(r'[a-f0-9]{40}', identity['commit']) or not all(re.fullmatch(r'[1-9][0-9]*', identity[k]) for k in ('run_id', 'run_attempt')):
        raise ValueError('Invalid run identity')
    if set(index['targets']) != set(TARGETS):
        raise ValueError('Require exactly five native targets')
    baseline = None
    output = {}
    for target in TARGETS:
        entry = index['targets'][target]
        expected = dict(identity, target=target)
        contents = read_archive(root / entry['file'], entry['sha256'], FILES)
        report = json.loads(contents['dependency-provenance.json'])
        if any(report.get(k) != v for k, v in expected.items()):
            raise ValueError(f'Wrong provenance identity: {target}')
        inputs = {name: {'bytes': len(contents[name]), 'sha256': sha(contents[name])} for name in ('pubspec.yaml', 'pubspec.lock')}
        if not all(contents[name].strip() for name in inputs) or inputs != report['inputs']:
            raise ValueError(f'Input integrity mismatch: {target}')
        sdk = report['sdk']
        if sdk.get('frameworkVersion') != '3.50.1' or not all(isinstance(sdk.get(k), str) and sdk[k] for k in ('frameworkRevision', 'engineRevision', 'dartSdkVersion')):
            raise ValueError(f'Missing or unexpected SDK identity: {target}')
        manifest = contents['pubspec.yaml'].replace(b'\r\n', b'\n')
        current = (manifest, contents['pubspec.lock'], sdk)
        if baseline is None:
            baseline = current
        elif baseline != current:
            raise ValueError(f'Cross-platform dependency or SDK mismatch: {target}')
        if index.get('require_post_build', True):
            post = entry['post_build']
            final = json.loads(read_archive(root / post['file'], post['sha256'], {'post-build-dependency.json'})['post-build-dependency.json'])
            if any(final.get(k) != v for k, v in expected.items()) or final.get('unchanged') is not True or final.get('inputs') != inputs:
                raise ValueError(f'Invalid final dependency evidence: {target}')
        output[target] = {'inputs': inputs, 'crlf_count': contents['pubspec.yaml'].count(b'\r\n'), 'post_build_verified': index.get('require_post_build', True)}
    return dict(identity, targets=output, normalized_manifest_sha256=sha(baseline[0]), lock_sha256=sha(baseline[1]), sdk=baseline[2], status='VERIFIED_POST_BUILD' if index.get('require_post_build', True) else 'VERIFIED_PRE_BUILD_ONLY')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('index', type=Path)
    args = parser.parse_args()
    print(json.dumps(verify(json.loads(args.index.read_text()), args.index.parent), indent=2, sort_keys=True))
