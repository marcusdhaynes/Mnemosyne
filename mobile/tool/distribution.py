"""Stage a verified beta release and validate the server's asset inventory."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
from verify_release import verify


def digest(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def stage(root, report_path, output, commit, version, run_id, attempt):
    report = json.loads(report_path.read_text(encoding='utf-8'))
    qualified_attempt = report.get('verification_attempt')
    if not isinstance(qualified_attempt, str) or not qualified_attempt.isdigit() or not 1 <= int(qualified_attempt) <= int(attempt):
        raise ValueError('Invalid qualification attempt')
    if verify(root, commit, version, run_id, qualified_attempt) != report:
        raise ValueError('Qualification report differs from current package set')
    output.mkdir(parents=True, exist_ok=False)
    for package in report['packages']:
        filename = package['artifact']
        source = root / ('mnemosyne-beta-' + package['target'] + '-' + commit) / filename
        target = output / filename
        shutil.copyfile(source, target)
        if target.stat().st_size != package['bytes'] or digest(target) != package['sha256']:
            raise ValueError('Staged asset differs from qualification')
    shutil.copyfile(report_path, output / 'release-qualification.json')
    files = sorted(output.iterdir())
    (output / 'SHA256SUMS.txt').write_text(''.join(digest(f) + '  ' + f.name + '\n' for f in files), encoding='utf-8')


def verify_remote(output, remote, commit, tag):
    if remote.get('tag_name') != tag or remote.get('target_commitish') != commit or remote.get('draft') is not True or remote.get('prerelease') is not True:
        raise ValueError('Unexpected draft release identity')
    local = {p.name: p for p in output.iterdir()}
    assets = remote.get('assets', [])
    if len(assets) != len(local) or {a.get('name') for a in assets} != set(local):
        raise ValueError('Remote asset set differs')
    for asset in assets:
        p = local[asset['name']]
        if asset.get('state') != 'uploaded' or asset.get('size') != p.stat().st_size or asset.get('digest') != 'sha256:' + digest(p):
            raise ValueError('Remote asset integrity mismatch: ' + p.name)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest='command', required=True)
    create = sub.add_parser('stage')
    for arg in ('root','report','output','commit','version','run-id','attempt'):
        create.add_argument('--'+arg, required=True)
    check = sub.add_parser('verify-remote')
    for arg in ('output','remote','commit','tag'):
        check.add_argument('--'+arg, required=True)
    a = parser.parse_args()
    if a.command == 'stage':
        stage(Path(a.root), Path(a.report), Path(a.output), a.commit, a.version, a.run_id, a.attempt)
    else:
        verify_remote(Path(a.output), json.loads(Path(a.remote).read_text(encoding='utf-8')), a.commit, a.tag)
    print('Distribution verification passed: ' + a.command)
