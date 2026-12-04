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
import sqlite3
import xml.etree.ElementTree as ET
import uuid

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



def visible_bounds(xml, label, package=PACKAGE):
    """Require one exact enabled, visible accessibility match; never guess coordinates."""
    nodes = ET.fromstring(xml).iter('node')
    matches = set()
    for node in nodes:
        if node.get('package') != package or node.get('enabled') != 'true':
            continue
        if label not in (node.get('text'), node.get('content-desc')):
            continue
        bounds = re.fullmatch(r'\[(\d+),(\d+)\]\[(\d+),(\d+)\]', node.get('bounds', ''))
        if bounds:
            x1, y1, x2, y2 = map(int, bounds.groups())
            if x2 > x1 and y2 > y1:
                matches.add((x1, y1, x2, y2))
    if len(matches) > 1:
        raise ValueError('Ambiguous accessibility label: ' + label)
    return next(iter(matches), None)


def screenshot(adb, output, name):
    with (output / (name + '.png')).open('wb') as f:
        subprocess.run([*adb, 'exec-out', 'screencap', '-p'], stdout=f, check=True, timeout=30)


def capture_tree(adb, output, name):
    # A unique dump path prevents a failed dump from reusing stale evidence.
    def acquire(attempt):
        path = '/sdcard/mnemosyne-smoke-' + uuid.uuid4().hex + '.xml'
        result = command(*adb, 'shell', 'uiautomator', 'dump', path, timeout=35)
        if 'ERROR:' in result or 'dumped to:' not in result:
            raise RuntimeError('Accessibility dump unavailable: ' + result)
        xml = command(*adb, 'shell', 'cat', path, timeout=15)
        if ET.fromstring(xml).tag != 'hierarchy':
            raise ValueError('Unexpected accessibility XML root')
        command(*adb, 'shell', 'rm', '-f', path, timeout=10)
        (output / (name + '.xml')).write_text(xml, encoding='utf-8')
        return xml
    return retry_transport(acquire, lambda: reconnect_transport(adb), attempts=3)


def wait_label(adb, output, label, stage, seconds=45):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        xml = capture_tree(adb, output, stage)
        bounds = visible_bounds(xml, label)
        if bounds:
            return bounds
        time.sleep(.4)
    raise RuntimeError('Missing visible accessibility label: ' + label)


def tap_label(adb, output, label, stage):
    x1, y1, x2, y2 = wait_label(adb, output, label, stage)
    command(*adb, 'shell', 'input', 'tap', (x1+x2)//2, (y1+y2)//2)


def album_edit_bounds(xml, expected=None):
    """Flutter can expose the hint on a different node; match the focused edit."""
    if visible_bounds(xml, 'Create') is None or visible_bounds(xml, 'Cancel') is None:
        return None
    matches = set()
    for node in ET.fromstring(xml).iter('node'):
        if node.get('package') != PACKAGE or node.get('enabled') != 'true':
            continue
        if node.get('class') != 'android.widget.EditText':
            continue
        if expected is not None and node.get('text') != expected:
            continue
        bounds = re.fullmatch(r'\[(\d+),(\d+)\]\[(\d+),(\d+)\]', node.get('bounds', ''))
        if bounds:
            x1,y1,x2,y2=map(int,bounds.groups())
            if x2>x1 and y2>y1:
                matches.add((x1,y1,x2,y2))
    if len(matches)>1:
        raise ValueError('Ambiguous album editor')
    return next(iter(matches),None)


def wait_edit(adb, output, stage, expected=None, seconds=45):
    deadline=time.monotonic()+seconds
    while time.monotonic()<deadline:
        bounds=album_edit_bounds(capture_tree(adb,output,stage),expected)
        if bounds:
            return bounds
        time.sleep(.4)
    raise RuntimeError('Album editor or exact typed text unavailable')


def create_album(adb, output, name, phase):
    wait_label(adb, output, 'Library tools', f'{phase}-ready')
    tap_label(adb, output, 'Library tools', f'{phase}-toolbar')
    tap_label(adb, output, 'New album', f'{phase}-menu')
    x1,y1,x2,y2=wait_edit(adb,output,f'{phase}-dialog')
    command(*adb,'shell','input','tap',(x1+x2)//2,(y1+y2)//2)
    command(*adb, 'shell', 'input', 'text', name.replace(' ', '%s'))
    wait_edit(adb,output,f'{phase}-typed',expected=name)
    screenshot(adb, output, f'{phase}-typed')
    tap_label(adb, output, 'Create', f'{phase}-submit')
    wait_label(adb, output, 'Library tools', f'{phase}-returned')
    screenshot(adb, output, f'{phase}-returned')


def check_catalog(path, expected):
    # Only inspect a copied database, never write into the Android catalog.
    with sqlite3.connect(path.as_uri() + '?mode=ro', uri=True) as db:
        if db.execute('PRAGMA quick_check').fetchall() != [('ok',)]:
            raise ValueError('Catalog quick_check failed')
        if db.execute('PRAGMA foreign_key_check').fetchall():
            raise ValueError('Catalog foreign key violation')
        names = [row[0] for row in db.execute('SELECT name FROM albums ORDER BY name')]
        if names != sorted(expected):
            raise ValueError(f'Unexpected persisted albums: {names}')
        return names


def transient_adb_error(error):
    if isinstance(error, subprocess.TimeoutExpired):
        return True
    if not isinstance(error, subprocess.CalledProcessError):
        return False
    detail = ' '.join(str(v or '') for v in (error.stderr, error.stdout)).lower()
    return any(message in detail for message in (
        'device offline', 'device still connecting', 'transport is closing',
        'connection reset by peer', 'closed transport', 'device not found'
    )) or bool(re.search(r"\bdevice ['\"]emulator-\d+['\"] not found\b", detail))


def retry_transport(operation, reconnect, attempts=4):
    """Retry only read-only evidence acquisition on recognized transport errors."""
    for attempt in range(attempts):
        try:
            if attempt:
                reconnect()
            return operation(attempt)
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as error:
            if not transient_adb_error(error) or attempt+1==attempts:
                raise
            print(f'ADB evidence transport interrupted on attempt {attempt+1}: {error}', flush=True)


def wait_root_transport(adb, seconds=90):
    deadline=time.monotonic()+seconds
    stable=0
    while time.monotonic()<deadline:
        try:
            if (command(*adb,'get-state',timeout=5)=='device'
                and command(*adb,'shell','id','-u',timeout=5)=='0'
                and command(*adb,'shell','getprop','sys.boot_completed',timeout=5)=='1'):
                stable+=1
                if stable>=3: return
            else: stable=0
        except (subprocess.CalledProcessError,subprocess.TimeoutExpired) as error:
            stable=0
            if isinstance(error,subprocess.CalledProcessError) and not transient_adb_error(error):
                raise
        time.sleep(1)
    raise subprocess.TimeoutExpired([*adb,'root transport readiness'],seconds)


def reconnect_transport(adb, root_required=True):
    try:
        command(*adb,'reconnect',timeout=15)
    except (subprocess.CalledProcessError,subprocess.TimeoutExpired) as error:
        if not transient_adb_error(error): raise
    command(*adb,'wait-for-device',timeout=90)
    if root_required: wait_root_transport(adb)

def establish_root(adb):
    # Root once before any installation or UI action, never restart adbd mid-test.
    if command(*adb,'shell','id','-u',timeout=15)!='0':
        command(*adb,'root',timeout=30)
    wait_root_transport(adb)

def snapshot_catalog(adb, output, phase, expected):
    # Root is restricted to the disposable emulator after stopping the app.
    # Each retry takes a complete fresh snapshot, never mixes SQLite sidecars.
    root = '/data/user/0/' + PACKAGE + '/files/Iris/'
    def acquire(attempt):
        wait_root_transport(adb)
        pid = subprocess.run([*adb, 'shell', 'pidof', PACKAGE], capture_output=True, text=True, timeout=30)
        if pid.returncode not in (0,1) or pid.stderr.strip():
            pid.check_returncode()
            raise RuntimeError('Unexpected process inspection error: '+pid.stderr)
        if pid.stdout.strip():
            raise RuntimeError('Cannot establish stopped application')
        dest = output / f'catalog-{phase}-attempt-{attempt+1}'
        dest.mkdir()
        for filename in ('catalog.db', 'catalog.db-wal', 'catalog.db-shm'):
            exists = command(*adb, 'shell', 'if', 'test', '-f', root + filename, ';', 'then', 'echo', 'yes', ';', 'fi')
            if exists == 'yes':
                command(*adb, 'pull', root + filename, dest / filename)
            elif filename == 'catalog.db':
                raise RuntimeError('Catalog database not found')
        # Validate the complete snapshot once; integrity errors are never retried.
        return check_catalog((dest / 'catalog.db').resolve(), expected)
    return retry_transport(acquire,lambda: reconnect_transport(adb))


def run(qualified, output):
    output.mkdir(parents=True, exist_ok=True)
    m = json.loads((qualified / 'manifest.json').read_text())
    if m['target'] != 'apk' or Path(m['artifact']).name != m['artifact'] or any(m.get(key) != os.environ.get(env) for key, env in [('commit', 'GITHUB_SHA'), ('run_id', 'GITHUB_RUN_ID'), ('run_attempt', 'GITHUB_RUN_ATTEMPT')]):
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
        retry_transport(lambda _: establish_root(adb),lambda: reconnect_transport(adb,root_required=False),attempts=3)
        report['checks'].append('stable_root_transport_before_install')
        command(*adb, 'install', apk, timeout=180)
        report['checks'].append('fresh_install')
        component = PACKAGE + '/' + info['activity']
        names = []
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
            name = 'android first album' if n == 1 else 'android reopened album'
            create_album(adb, output, name, n)
            names.append(name)
            crash = command(*adb, 'logcat', '-b', 'crash', '-d')
            (output / f'crash-{n}.txt').write_text(crash + '\n')
            if re.search(r'Process: ' + re.escape(PACKAGE) + r'(?:,|:|\s)', crash) or ('Fatal signal' in crash and PACKAGE in crash):
                raise RuntimeError('Application crash detected')
            with (output / f'launch-{n}.png').open('wb') as f:
                subprocess.run([*adb, 'exec-out', 'screencap', '-p'], stdout=f, check=True, timeout=30)
            report['checks'].append({'launch': n, 'am_start_ms': elapsed, 'pid': pid})
            command(*adb, 'shell', 'am', 'force-stop', PACKAGE)
            observed = snapshot_catalog(adb, output, n, names)
            report['checks'].append({'phase': n, 'persisted_albums': observed, 'catalog_integrity': 'passed'})
        report['checks'].append('relaunch_and_album_persistence_passed')
    except Exception as error:
        report['error'] = str(error)
        try:
            screenshot(adb, output, 'failure')
            capture_tree(adb, output, 'failure')
        except Exception as capture_error:
            report['capture_error'] = str(capture_error)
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
