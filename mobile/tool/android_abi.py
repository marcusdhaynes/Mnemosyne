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
# Flutter reserves ABI slot 3 for x86; x86_64 occupies slot 4.
ABI_CODES = {'armeabi-v7a': 1, 'arm64-v8a': 2, 'x86_64': 4}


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


def signing_certificates(text):
    """Accept legacy and scheme-qualified labels, fail closed on ambiguity."""
    if not re.search(r'^Verifies[ \t]*\r?$', text, re.M):
        raise ValueError('Signature verification not confirmed')
    counts=re.findall(r'^Number of signers:[ \t]*(\d+)[ \t]*\r?$', text,re.M)
    if counts!=['1']:
        raise ValueError('Expected exactly one verified signer')
    values=re.findall(r'^(?:Signer #1|V(?:1|2|3(?:\.[12])?|4) Signer(?: #1)?):? certificate SHA-256 digest:[ \t]*([0-9a-fA-F]{64})[ \t]*\r?$',text,re.M)
    digests={v.lower() for v in values}
    if len(digests)!=1:
        raise ValueError('Missing or inconsistent signing certificate')
    return sorted(digests)


def identity(path, tools, output):
    text = run(tools / 'aapt2', 'dump', 'badging', path)
    (output / (path.name + '.badging.txt')).write_text(text, encoding='utf-8')
    match = re.search(r"^package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'", text, re.M)
    if not match:
        raise ValueError('Missing Android package identity')
    sig = run(tools / 'apksigner', 'verify', '--verbose', '--print-certs', path)
    (output / (path.name + '.signature.txt')).write_text(sig, encoding='utf-8')
    certs = signing_certificates(sig)
    return {'package': match[1], 'version_code': int(match[2]), 'version_name': match[3],
            'certificates': certs}


def qualify(universal, splits, tools, output, commit, version):
    name, code = version.split('+')
    code = int(code)
    output.mkdir(parents=True, exist_ok=True)
    baseline = inspect_archive(universal, ABIS)
    base_identity = identity(universal, tools, output)
    if (base_identity['package'], base_identity['version_name'], base_identity['version_code']) != ('app.iris.iris', name, code):
        raise ValueError('Universal APK identity mismatch')
    report = {'commit': commit, 'version': version, 'universal': baseline, 'candidates': {},
              'qualification': 'archive and signature checks only; device installation pending'}
    for abi in ABIS:
        apk = splits / f'app-{abi}-release.apk'
        result = inspect_archive(apk, [abi])
        ident = identity(apk, tools, output)
        if (ident['package'], ident['version_name'], ident['certificates']) != (base_identity['package'], name, base_identity['certificates']):
            raise ValueError(f'Package/version/signing mismatch: {abi}')
        expected_code = ABI_CODES[abi] * 1000 + code
        if ident['version_code'] != expected_code:
            raise ValueError(f'Unexpected version code: {abi}: {ident["version_code"]}, expected {expected_code}')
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

    header='Verifies\nNumber of signers: 1\n'
    cert='a'*64
    for label in ('Signer #1','V2 Signer:','V3.1 Signer:','V3 Signer #1:'):
        assert signing_certificates(header+label+' certificate SHA-256 digest: '+cert+'\n')==[cert]
    assert signing_certificates(header+'V2 Signer: certificate SHA-256 digest: '+cert+'\nV3 Signer: certificate SHA-256 digest: '+cert.upper()+'\n')==[cert]
    for bad in (header,header.replace('1','2')+'V2 Signer: certificate SHA-256 digest: '+cert,header+'V2 Signer: certificate SHA-256 digest: abc\n',header+'V2 Signer: public key SHA-256 digest: '+cert+'\n',header+'V2 Signer: certificate SHA-256 digest: '+cert+'\nV3 Signer: certificate SHA-256 digest: '+'b'*64+'\n','DOES NOT VERIFY\nNumber of signers: 1\nV2 Signer: certificate SHA-256 digest: '+cert+'\n'):
        try: signing_certificates(bad)
        except ValueError: continue
        raise AssertionError('Invalid certificate fixture accepted')
    print('PASS: 11 signing-output compatibility and rejection fixtures')
    assert {abi: ABI_CODES[abi] * 1000 + 30 for abi in ABIS} == {'armeabi-v7a': 1030, 'arm64-v8a': 2030, 'x86_64': 4030}
    print('PASS: exact observed Flutter split APK version-code mapping')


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
