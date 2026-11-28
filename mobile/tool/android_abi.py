"""Qualify architecture-specific APK candidates without promoting them."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import tempfile
import zipfile

ABIS = ('armeabi-v7a', 'arm64-v8a', 'x86_64')
ABI_CODES = dict(zip(ABIS, (1, 2, 3)))


def inspect_archive(path, expected):
    with zipfile.ZipFile(path) as z:
        names = z.namelist()
        if len(names) != len(set(names)):
            raise ValueError('Duplicate ZIP entries')
        files = {n for n in names if not n.endswith('/')}
        found = {n.split('/')[1] for n in files if n.startswith('lib/') and len(n.split('/')) >= 3}
        if found != set(expected):
            raise ValueError(f'Unexpected native architectures: {found}')
        required = {'AndroidManifest.xml', 'classes.dex'}
        for abi in expected:
            required.update({f'lib/{abi}/libapp.so', f'lib/{abi}/libflutter.so'})
        if not required <= files or any(z.getinfo(n).file_size == 0 for n in required):
            raise ValueError('Missing or empty required application entries')
        if z.testzip() is not None:
            raise ValueError('Corrupted APK ZIP entry')
        sizes = {abi: sum(z.getinfo(n).compress_size for n in files if n.startswith(f'lib/{abi}/')) for abi in expected}
        return {'native_compressed_bytes': sizes, 'bytes': path.stat().st_size,
                'sha256': digest(path)}


def digest(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def run(*args):
    return subprocess.run([str(a) for a in args], check=True, capture_output=True,
                          text=True, timeout=180).stdout


def identity(path, tools):
    text = run(tools / 'aapt2', 'dump', 'badging', path)
    match = re.search(r"^package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'", text, re.M)
    if not match:
        raise ValueError('Missing Android package identity')
    sig = run(tools / 'apksigner', 'verify', '--verbose', '--print-certs', path)
    certs = sorted(re.findall(r'Signer #\d+ certificate SHA-256 digest: ([0-9a-fA-F]+)', sig))
    if not certs:
        raise ValueError('Missing verified signing certificate')
    return {'package': match[1], 'version_code': int(match[2]), 'version_name': match[3],
            'certificates': certs}


def qualify(universal, splits, tools, output, commit, version):
    name, code = version.split('+')
    code = int(code)
    baseline = inspect_archive(universal, ABIS)
    base_identity = identity(universal, tools)
    if (base_identity['package'], base_identity['version_name'], base_identity['version_code']) != ('app.iris.iris', name, code):
        raise ValueError('Universal APK identity mismatch')
    report = {'commit': commit, 'version': version, 'universal': baseline, 'candidates': {},
              'qualification': 'archive and signature checks only; device installation pending'}
    for abi in ABIS:
        apk = splits / f'app-{abi}-release.apk'
        result = inspect_archive(apk, [abi])
        ident = identity(apk, tools)
        if (ident['package'], ident['version_name'], ident['certificates']) != (base_identity['package'], name, base_identity['certificates']):
            raise ValueError(f'Package/version/signing mismatch: {abi}')
        if ident['version_code'] not in (code, ABI_CODES[abi] * 1000 + code):
            raise ValueError(f'Unexpected version code: {abi}')
        if result['bytes'] >= baseline['bytes']:
            raise ValueError(f'No size reduction for {abi}')
        result['identity'] = ident
        result['saved_bytes'] = baseline['bytes'] - result['bytes']
        result['reduction_percent'] = round(100 * result['saved_bytes'] / baseline['bytes'], 2)
        report['candidates'][abi] = result
    output.mkdir(parents=True, exist_ok=True)
    (output / 'abi-report.json').write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps(report, indent=2))


def self_test():
    with tempfile.TemporaryDirectory() as d:
        root = Path(d)
        def make(name, abis, missing=False, duplicate=False):
            path = root / name
            with zipfile.ZipFile(path, 'w') as z:
                z.writestr('AndroidManifest.xml', b'manifest')
                z.writestr('classes.dex', b'code')
                for abi in abis:
                    z.writestr(f'lib/{abi}/libapp.so', b'app')
                    if not missing:
                        z.writestr(f'lib/{abi}/libflutter.so', b'engine')
                if duplicate:
                    z.writestr('classes.dex', b'duplicate')
            return path
        universal = make('universal.apk', ABIS)
        base = inspect_archive(universal, ABIS)
        assert len(base['sha256']) == 64
        for abi in ABIS:
            split = make(abi + '.apk', [abi])
            assert inspect_archive(split, [abi])['bytes'] < base['bytes']
        for file, expected in [(universal, [ABIS[0]]), (make('missing.apk', [ABIS[0]], missing=True), [ABIS[0]]), (make('duplicate.apk', [ABIS[0]], duplicate=True), [ABIS[0]])]:
            try:
                inspect_archive(file, expected)
            except ValueError:
                continue
            raise AssertionError('Invalid APK fixture accepted')
    print('PASS: universal, 3 ABI splits, unexpected ABI, missing library, duplicate entry')


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('--self-test', action='store_true')
    for arg in ('universal', 'splits', 'tools', 'output'):
        p.add_argument('--' + arg, type=Path)
    p.add_argument('--commit')
    p.add_argument('--version')
    a = p.parse_args()
    if a.self_test:
        self_test()
    else:
        if not all((a.universal, a.splits, a.tools, a.output, a.commit, a.version)):
            p.error('All qualification arguments are required')
        if not re.fullmatch(r'[0-9a-f]{40}', a.commit):
            p.error('Full commit SHA required')
        qualify(a.universal, a.splits, a.tools, a.output, a.commit, a.version)
