"""Inspect and launch the exact qualified APK on a dedicated CI emulator."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import time
import zipfile

PACKAGE = 'app.iris.iris'


def minimum_sdk(text):
    values=re.findall(r"^(?:sdkVersion|minSdkVersion):\s*'(\d+)'\s*$",text,re.M)
    if not values or len(set(values))!=1:
        raise ValueError('Missing or conflicting minimum SDK fields')
    return int(values[0])


def inspect_badging(text, version):
    def field(pattern):
        result = re.search(pattern, text, re.M)
        if not result:
            raise ValueError('Missing APK manifest field: ' + pattern)
        return result[1]
    name, code = version.split('+')
    package = field(r"^package: name='([^']+)'")
    if package != PACKAGE or field(r"^package: .*?versionCode='([^']+)'") != code or field(r"^package: .*?versionName='([^']+)'") != name:
        raise ValueError('APK identity mismatch')
    activity = field(r"^launchable-activity: name='([^']+)'")
    if not activity.startswith(package + '.') or not re.fullmatch(r'[A-Za-z0-9_.$]+', activity):
        raise ValueError('Unexpected launcher activity')
    minimum = minimum_sdk(text)
    target = int(field(r"^targetSdkVersion:'(\d+)"))
    if minimum < 23 or target < minimum:
        raise ValueError('Unexpected SDK configuration')
    return {'package': package, 'activity': activity, 'min_sdk': minimum, 'target_sdk': target}


def inspect_zip(path, abi):
    with zipfile.ZipFile(path) as archive:
        names = archive.namelist()
        required = {'AndroidManifest.xml', 'classes.dex', 'lib/' + abi + '/libapp.so', 'lib/' + abi + '/libflutter.so'}
        if len(set(names)) != len(names) or not required.issubset(names):
            raise ValueError('Missing or duplicate APK entries for emulator ABI')
        if any(archive.getinfo(name).file_size == 0 for name in required):
            raise ValueError('Empty required APK entry')


def command(*args, timeout=60):
    return subprocess.run(list(map(str, args)), check=True, capture_output=True, text=True, timeout=timeout).stdout.strip()


def run(qualified, output):
    output.mkdir(parents=True, exist_ok=True)
    m = json.loads((qualified / 'manifest.json').read_text())
    if m['target'] != 'apk' or Path(m['artifact']).name != m['artifact']:
        raise ValueError('Invalid APK package manifest')
    apk = qualified / m['artifact']
    with apk.open('rb') as f:
        if hashlib.file_digest(f, 'sha256').hexdigest() != m['sha256'] or apk.stat().st_size != m['bytes']:
            raise ValueError('APK hash or size mismatch')
    serials = [line.split()[0] for line in command('adb', 'devices').splitlines()[1:] if line.endswith('\tdevice')]
    if len(serials) != 1 or not serials[0].startswith('emulator-'):
        raise RuntimeError('Requires exactly one dedicated emulator')
    adb = ['adb', '-s', serials[0]]
    abi = command(*adb, 'shell', 'getprop', 'ro.product.cpu.abi')
    sdk = Path(os.environ.get('ANDROID_SDK_ROOT') or os.environ['ANDROID_HOME'])
    tools = sorted((p for p in (sdk / 'build-tools').iterdir() if (p / 'aapt2').is_file() and (p / 'apksigner').is_file()), key=lambda p: tuple(int(x) for x in re.findall(r'\d+', p.name)))
    if not tools:
        raise RuntimeError('Android build tools unavailable')
    report = {'commit': m['commit'], 'version': m['version'], 'sha256': m['sha256'], 'abi': abi, 'checks': []}
    try:
        inspect_zip(apk, abi)
        badging = command(tools[-1] / 'aapt2', 'dump', 'badging', apk)
        (output / 'apk-badging.txt').write_text(badging + '\n', encoding='utf-8')
        info = inspect_badging(badging, m['version'])
        report.update(info)
        cert = command(tools[-1] / 'apksigner', 'verify', '--verbose', '--print-certs', apk)
        (output / 'signature.txt').write_text(cert + '\n')
        report['checks'].append('package_identity_and_signature_verified')
        if command(*adb, 'shell', 'pm', 'list', 'packages', PACKAGE).splitlines().count('package:' + PACKAGE):
            raise RuntimeError('Emulator already contains Mnemosyne; refusing to modify existing installation')
        command(*adb, 'install', apk, timeout=180)
        report['checks'].append('fresh_install')
        component = PACKAGE + '/' + info['activity']
        for n in (1, 2):
            command(*adb, 'logcat', '-c')
            started = time.monotonic()
            result = command(*adb, 'shell', 'am', 'start', '-W', '-n', component, timeout=90)
            if not re.search(r'^Status:\s+ok\s*$', result, re.M):
                raise RuntimeError('Activity launch failed: ' + result)
            elapsed = round((time.monotonic() - started) * 1000)
            time.sleep(5)
            pid = command(*adb, 'shell', 'pidof', PACKAGE)
            activity = command(*adb, 'shell', 'dumpsys', 'activity', 'activities')
            if not pid or not any(PACKAGE + '/' in line and ('mResumedActivity' in line or 'topResumedActivity' in line) for line in activity.splitlines()):
                raise RuntimeError('Application not foregrounded')
            crash = command(*adb, 'logcat', '-b', 'crash', '-d')
            (output / f'crash-{n}.txt').write_text(crash + '\n')
            if re.search(r'Process: ' + re.escape(PACKAGE) + r'(?:,|:|\s)', crash) or ('Fatal signal' in crash and PACKAGE in crash):
                raise RuntimeError('Application crash detected')
            with (output / f'launch-{n}.png').open('wb') as f:
                subprocess.run([*adb, 'exec-out', 'screencap', '-p'], stdout=f, check=True, timeout=30)
            report['checks'].append({'launch': n, 'am_start_ms': elapsed, 'pid': pid})
            command(*adb, 'shell', 'am', 'force-stop', PACKAGE)
        report['checks'].append('relaunch_passed')
    except Exception as error:
        report['error'] = str(error)
        raise
    finally:
        (output / 'android-smoke.json').write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps(report, indent=2))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--qualified', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    run(args.qualified.resolve(), args.output.resolve())
