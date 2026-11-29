"""Exercise the exact macOS release bundle on a disposable CI desktop."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import sqlite3
import subprocess
import sys
import tarfile
import tempfile
import time


def manifest_check(manifest, commit, run, attempt, version):
    name = manifest.get('artifact', '')
    if (manifest.get('target'), manifest.get('commit'), manifest.get('run_id'),
        manifest.get('run_attempt'), manifest.get('version')) != ('macos', commit, run, attempt, version):
        raise ValueError('Unexpected macOS artifact provenance')
    if not re.fullmatch(r'[0-9a-f]{40}', commit):
        raise ValueError('Invalid commit')
    if name != f"mnemosyne-{version.replace('+','-')}-{commit[:12]}-macos.tar.gz":
        raise ValueError('Unexpected archive name')
    return name


def inspect_bundle(root, version):
    apps = list(root.glob('*.app'))
    if len(apps) != 1 or not apps[0].is_dir() or apps[0].is_symlink():
        raise ValueError('Expected exactly one macOS application bundle')
    app = apps[0]
    info = plistlib.loads((app/'Contents/Info.plist').read_bytes())
    bid = info['CFBundleIdentifier']
    executable = info['CFBundleExecutable']
    if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9.-]+', bid) or '..' in bid:
        raise ValueError('Invalid bundle identifier')
    if not re.fullmatch(r'[A-Za-z0-9_-]+', executable):
        raise ValueError('Invalid executable name')
    name, code = version.split('+')
    if info.get('CFBundleShortVersionString') != name or str(info.get('CFBundleVersion')) != code:
        raise ValueError('Bundle version mismatch')
    exe = app/'Contents/MacOS'/executable
    if not exe.is_file() or exe.is_symlink() or not exe.stat().st_size or not os.access(exe, os.X_OK):
        raise ValueError('Missing executable')
    if not (app/'Contents/Frameworks/FlutterMacOS.framework').is_dir():
        raise ValueError('Missing Flutter engine')
    return app, exe, bid


def library_candidates(home, bid):
    support = home/'Library/Application Support'
    sandbox = home/'Library/Containers'/bid/'Data/Library/Application Support'
    return {base/'Iris' for base in (support, support/bid, sandbox, sandbox/bid)}


def inventory(path, expected=None, integrity=False):
    with sqlite3.connect(path.resolve().as_uri()+'?mode=ro', uri=True, timeout=1) as db:
        names = [r[0] for r in db.execute('SELECT name FROM albums ORDER BY name')]
        if expected is not None and names != sorted(expected):
            raise ValueError(f'Unexpected album inventory: {names}')
        if integrity:
            if db.execute('PRAGMA quick_check').fetchall() != [('ok',)]:
                raise ValueError('SQLite quick_check failed')
            if db.execute('PRAGMA foreign_key_check').fetchall():
                raise ValueError('SQLite foreign key check failed')
        return names


def wait_for(fn, label, process, seconds=45):
    until = time.monotonic()+seconds
    while time.monotonic()<until:
        if process.poll() is not None:
            raise RuntimeError(f'Application exited {process.returncode} before {label}')
        try:
            value = fn()
            if value:
                return value
        except sqlite3.OperationalError:
            pass
        time.sleep(.3)
    raise RuntimeError('Timed out: '+label)


def command(*args, timeout=30):
    result=subprocess.run([str(a) for a in args], capture_output=True, text=True, timeout=timeout)
    if result.returncode:
        raise RuntimeError(f'{Path(str(args[0])).name} failed ({result.returncode}): {result.stderr.strip()} {result.stdout.strip()}')
    return result.stdout.strip()


def screen(output, name):
    command('/usr/sbin/screencapture','-x',output/(name+'.png'))


def run(qualified, output, helper, commit, run_id, attempt, version):
    if sys.platform != 'darwin' or os.environ.get('GITHUB_ACTIONS') != 'true':
        raise RuntimeError('Requires a disposable GitHub macOS GUI runner')
    output.mkdir(parents=True, exist_ok=True)
    report = {'target':'macos','commit':commit,'run_id':run_id,'attempt':attempt,'version':version,'checks':[]}
    process = None
    try:
        manifest = json.loads((qualified/'manifest.json').read_text())
        archive = qualified/manifest_check(manifest,commit,run_id,attempt,version)
        if archive.stat().st_size != manifest['bytes'] or manifest['bytes'] <= 0:
            raise ValueError('Archive length mismatch')
        with archive.open('rb') as f:
            if hashlib.file_digest(f,'sha256').hexdigest()!=manifest['sha256']:
                raise ValueError('Archive checksum mismatch')
        report['sha256']=manifest['sha256']
        with tempfile.TemporaryDirectory(prefix='mnemosyne-mac-smoke-') as temp:
            root=Path(temp)
            with tarfile.open(archive,'r:gz') as tar:
                tar.extractall(root,filter='data')
            app, exe, bid=inspect_bundle(root,version)
            report['bundle_id']=bid
            paths=library_candidates(Path.home(),bid)
            if any(p.exists() or p.is_symlink() or (p.parent/'Iris-library-selection').exists() for p in paths):
                raise RuntimeError('Existing library detected; refusing to modify it')
            driver=root/'gui-driver'
            command('swiftc',helper,'-o',driver,timeout=120)
            command(driver,'preflight')
            report['checks'].append('archive_bundle_and_gui_preflight_passed')
            def catalog():
                found=[p/'catalog.db' for p in paths if (p/'catalog.db').is_file()]
                if len(found)>1:
                    raise RuntimeError('Ambiguous catalog location')
                if found:
                    inventory(found[0])
                    return found[0]
            expected=[]
            try:
                for phase, album in enumerate(('mac first album','mac reopened album'),1):
                    with (output/f'launch-{phase}.log').open('wb') as log:
                        started=time.monotonic()
                        process=subprocess.Popen([str(exe)],cwd=exe.parent,stdout=log,stderr=subprocess.STDOUT)
                        db=wait_for(catalog,'catalog initialization',process)
                        command('/usr/bin/open','-a',app)
                        command(driver,'activate',process.pid,timeout=45)
                        if phase==2:
                            inventory(db,expected,integrity=True)
                            report['checks'].append('first_album_persisted_after_restart')
                        else:
                            inventory(db,[])
                        report['checks'].append({'phase':phase,'launch_and_catalog_ms':round((time.monotonic()-started)*1000)})
                        time.sleep(1.5)
                        screen(output,f'{phase}-before-input')
                        (output/f'{phase}-before-bridge.ax.txt').write_text(command(driver,'tree',process.pid,timeout=90))
                        bridge=command(driver,'enable-bridge',process.pid,timeout=90)
                        (output/f'{phase}-bridge.txt').write_text(bridge)
                        (output/f'{phase}-before-input.ax.txt').write_text(command(driver,'tree',process.pid,timeout=90))
                        report['checks'].append({'phase':phase,'accessibility_bridge':'controls_exposed'})
                        command(driver,'new',process.pid,timeout=90)
                        time.sleep(.8)
                        screen(output,f'{phase}-dialog')
                        (output/f'{phase}-dialog.ax.txt').write_text(command(driver,'tree',process.pid,timeout=90))
                        command(driver,'type',process.pid,album,timeout=90)
                        time.sleep(.3)
                        screen(output,f'{phase}-typed')
                        (output/f'{phase}-typed.ax.txt').write_text(command(driver,'tree',process.pid,timeout=90))
                        command(driver,'submit',process.pid,timeout=90)
                        time.sleep(.5)
                        screen(output,f'{phase}-submitted')
                        expected.append(album)
                        wait_for(lambda:album in inventory(db),'album creation through UI',process)
                        inventory(db,expected,integrity=True)
                        screen(output,f'{phase}-confirmed')
                        report['checks'].append({'phase':phase,'album_created':album})
                        command(driver,'quit',process.pid)
                        process.wait(timeout=30)
                        if process.returncode!=0:
                            raise RuntimeError(f'Unexpected exit {process.returncode}')
                        process=None
                        inventory(db,expected,integrity=True)
                        report['checks'].append({'phase':phase,'normal_exit_and_integrity':'passed'})
            finally:
                if process is not None and process.poll() is None:
                    try:
                        (output/'last-accessibility-tree.txt').write_text(command(driver,'tree',process.pid,timeout=90))
                        screen(output,'last-live-window')
                    except Exception as capture:
                        report['last_live_capture_error']=str(capture)
                    process.terminate()
                    try:
                        process.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        process.wait(timeout=5)
    except Exception as error:
        report['error']=str(error)
        try:
            screen(output,'failure')
        except Exception as capture:
            report['capture_error']=str(capture)
        raise
    finally:
        (output/'macos-smoke.json').write_text(json.dumps(report,indent=2)+'\n')
    print(json.dumps(report,indent=2))


if __name__=='__main__':
    p=argparse.ArgumentParser()
    for arg in ('qualified','output','helper'):
        p.add_argument('--'+arg,type=Path,required=True)
    for arg in ('commit','run-id','attempt','version'):
        p.add_argument('--'+arg,required=True)
    a=p.parse_args()
    run(a.qualified.resolve(),a.output.resolve(),a.helper.resolve(),a.commit,a.run_id,a.attempt,a.version)
