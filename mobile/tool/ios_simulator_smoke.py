"""Run iOS simulator functional acceptance separately from the unsigned device archive."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
from ios_dependency_guard import drive_with_resolved_dependencies, xcode_seconds


def command(*args, timeout=90):
    result=subprocess.run([str(a) for a in args],capture_output=True,text=True,timeout=timeout)
    if result.returncode:
        raise RuntimeError(f'{args[0]} {args[1:]} failed ({result.returncode}): {result.stderr.strip()} {result.stdout.strip()}')
    return result.stdout.strip()


def choose_device(types, runtimes):
    available = [r for r in runtimes if r.get('isAvailable') is True
                 and r.get('identifier','').startswith('com.apple.CoreSimulator.SimRuntime.iOS-')]
    if not available:
        raise ValueError('No available iOS simulator runtime')
    runtime = max(available, key=lambda r: tuple(int(x) for x in re.findall(r'\d+',r['version'])))
    candidates = [d for d in types if d.get('productFamily') == 'iPhone'
                  or d.get('identifier','').startswith('com.apple.CoreSimulator.SimDeviceType.iPhone-')]
    if not candidates:
        raise ValueError('No iPhone simulator device type')
    # Prefer a known compact phone; creation failure is not a test pass.
    for name in ('iPhone 16','iPhone 15','iPhone 17'):
        match = [d for d in candidates if d.get('name')==name]
        if len(match)==1:
            return match[0]['identifier'],runtime['identifier']
    return candidates[0]['identifier'],runtime['identifier']


def bundle_identity(app, version):
    info=plistlib.loads((app/'Info.plist').read_bytes())
    name, code=version.split('+')
    bid=info['CFBundleIdentifier']
    if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9.-]+',bid) or '..' in bid:
        raise ValueError('Invalid bundle identity')
    if info.get('CFBundleShortVersionString')!=name or str(info.get('CFBundleVersion'))!=code:
        raise ValueError('Simulator version mismatch')
    exe=info['CFBundleExecutable']
    if Path(exe).name!=exe or not (app/exe).is_file():
        raise ValueError('Simulator executable missing')
    if 'iPhoneSimulator' not in info.get('CFBundleSupportedPlatforms',[]):
        raise ValueError('Not an iOS simulator bundle')
    return bid


def verify_catalog(container, expected):
    # Simulator data is a disposable test fixture. Never write to its catalog.
    found=[p for p in container.rglob('catalog.db') if p.parent.name=='Iris']
    if len(found)!=1:
        raise ValueError(f'Expected one simulator catalog, found {len(found)}')
    with sqlite3.connect(found[0].resolve().as_uri()+'?mode=ro',uri=True,timeout=3) as db:
        if db.execute('PRAGMA quick_check').fetchall()!=[('ok',)] or db.execute('PRAGMA foreign_key_check').fetchall():
            raise ValueError('Catalog integrity failure')
        names=[r[0] for r in db.execute('SELECT name FROM albums ORDER BY name')]
        if names!=sorted(expected):
            raise ValueError(f'Unexpected album inventory: {names}')
    return names


def catalog_identity(container, expected):
    """Compare durable album identities, not replaceable simulator path UUIDs."""
    verify_catalog(container, expected)
    found=[p for p in container.rglob('catalog.db') if p.parent.name=='Iris']
    if len(found)!=1:
        raise ValueError('Expected one simulator catalog')
    with sqlite3.connect(found[0].resolve().as_uri()+'?mode=ro',uri=True,timeout=3) as db:
        rows=db.execute('SELECT id,name FROM albums ORDER BY id').fetchall()
        if len(rows)!=len(expected) or any(not row[0] for row in rows):
            raise ValueError('Invalid persistent album identities')
        return {'albums':[list(row) for row in rows],
                'schema':db.execute('PRAGMA user_version').fetchone()[0]}


def require_catalog_identity(container, expected, baseline):
    actual=catalog_identity(container,expected)
    if actual!=baseline:
        raise ValueError('Persistent catalog identities or schema changed')
    return actual


def logged(args, path, timeout):
    with path.open('w',encoding='utf-8') as log:
        subprocess.run([str(a) for a in args],stdout=log,stderr=subprocess.STDOUT,
                       check=True,timeout=timeout)


def prepare_simulator_app(udid, defines, output, *, cmd=command, build=logged, clock=time.monotonic):
    """Overlap independent simulator boot and generic simulator compilation.
    The readiness gate still must pass before any device interaction.
    """
    start=clock()
    cmd('xcrun','simctl','boot',udid)
    build_start=clock()
    build(['flutter','build','ios','--simulator','--debug',*defines],
          output/'simulator-build.log',1200)
    build_end=clock()
    cmd('xcrun','simctl','bootstatus',udid,'-b',timeout=240)
    end=clock()
    return {'simulator_prepare_seconds':round(end-start,3),
            'simulator_build_seconds':round(build_end-build_start,3),
            'remaining_boot_wait_seconds':round(end-build_end,3)}


def run(output, qualified, version, commit):
    if sys.platform!='darwin' or os.environ.get('GITHUB_ACTIONS')!='true':
        raise RuntimeError('Requires a disposable GitHub macOS runner')
    output.mkdir(parents=True,exist_ok=True)
    report={'commit':commit,'version':version,'target':'ios-simulator',
            'qualification':'Simulator functional evidence only; device archive unsigned','checks':[]}
    udid=None
    try:
        manifest=json.loads((qualified/'manifest.json').read_text())
        expected={'target':'ios','commit':commit,'version':version,
                  'run_id':os.environ['GITHUB_RUN_ID'],'run_attempt':os.environ['GITHUB_RUN_ATTEMPT']}
        if any(manifest.get(k)!=v for k,v in expected.items()):
            raise ValueError('Device archive provenance mismatch')
        artifact=manifest['artifact']
        if artifact!=f"mnemosyne-{version.replace('+','-')}-{commit[:12]}-ios-unsigned.tar.gz":
            raise ValueError('Unexpected device archive name')
        archive=qualified/artifact
        with archive.open('rb') as f:
            if archive.stat().st_size!=manifest['bytes'] or hashlib.file_digest(f,'sha256').hexdigest()!=manifest['sha256']:
                raise ValueError('Device archive integrity failure')
        report['device_archive_sha256']=manifest['sha256']
        types=json.loads(command('xcrun','simctl','list','devicetypes','-j'))['devicetypes']
        runtimes=json.loads(command('xcrun','simctl','list','runtimes','-j'))['runtimes']
        dtype,runtime=choose_device(types,runtimes)
        udid=command('xcrun','simctl','create','Mnemosyne CI '+commit[:12],dtype,runtime)
        if not re.fullmatch(r'[0-9A-Fa-f-]{36}',udid):
            raise ValueError('Unexpected simulator identifier')
        report.update({'simulator':udid,'runtime':runtime,'device_type':dtype})
        defines=[f'--dart-define=BUILD_SHA={commit}','--dart-define=BUILD_CHANNEL=beta']
        with tempfile.TemporaryDirectory(prefix='mnemosyne-ios-normal-') as tmp:
            report['phase_timings']=prepare_simulator_app(udid,defines,output)
            normal=Path(tmp)/'Runner.app'
            shutil.copytree('build/ios/iphonesimulator/Runner.app',normal,symlinks=True)
            bid=bundle_identity(normal,version)
            report['bundle_id']=bid
            # Use the integration_test host driver; keep the application installed/running
            # until host-side persistence evidence is collected. Never reconstruct a catalog.
            integration_start=time.monotonic()
            report['integration_dependency_sha256']=drive_with_resolved_dependencies(
                Path('.'),udid,defines,output,logged=logged)
            report['phase_timings']['integration_seconds']=round(time.monotonic()-integration_start,3)
            report['phase_timings']['normal_simulator_xcode_seconds']=xcode_seconds(output/'simulator-build.log')
            report['phase_timings']['integration_xcode_seconds']=xcode_seconds(output/'integration-test.log')
            (output/'installed-apps-after-test.txt').write_text(command('xcrun','simctl','listapps',udid))
            report['checks'].append('simulator_widget_interaction_passed')
            container=Path(command('xcrun','simctl','get_app_container',udid,bid,'data'))
            # The integration driver explicitly keeps the process running for this proof.
            command('xcrun','simctl','io',udid,'screenshot',output/'integration-finished.png')
            command('xcrun','simctl','terminate',udid,bid)
            names=['ios first album','ios second album']
            baseline=catalog_identity(container,names)
            report['checks'].append({'persisted_after_test':verify_catalog(container,names),'catalog_identity':baseline})
            # Install normal app over the test build, preserving its sandbox.
            command('xcrun','simctl','install',udid,normal,timeout=120)
            after=Path(command('xcrun','simctl','get_app_container',udid,bid,'data'))
            # Simulator install can rotate the container directory UUID. The
            # app identity, exact existing album IDs and schema must survive;
            # no catalog is copied, reconstructed or written by this test.
            report['container_relocated']=after.resolve()!=container.resolve()
            report['checks'].append({'after_normal_install':require_catalog_identity(after,names,baseline)})
            launched=command('xcrun','simctl','launch',udid,bid)
            match=re.fullmatch(re.escape(bid)+r':\s*(\d+)',launched)
            if not match:
                raise RuntimeError('Unexpected launch result: '+launched)
            time.sleep(6)
            os.kill(int(match[1]),0)
            command('xcrun','simctl','io',udid,'screenshot',output/'normal-relaunch.png')
            command('xcrun','simctl','terminate',udid,bid)
            final=Path(command('xcrun','simctl','get_app_container',udid,bid,'data'))
            report['checks'].append({'normal_relaunch_and_integrity':require_catalog_identity(final,names,baseline)})
    except Exception as error:
        report['error']=str(error)
        if udid:
            try:
                command('xcrun','simctl','io',udid,'screenshot',output/'failure.png')
                (output/'installed-apps-on-failure.txt').write_text(command('xcrun','simctl','listapps',udid))
            except Exception as capture:
                report['capture_error']=str(capture)
        raise
    finally:
        if udid:
            for action in ('shutdown','delete'):
                result=subprocess.run(['xcrun','simctl',action,udid],capture_output=True,text=True,timeout=60)
                if result.returncode:
                    report.setdefault('cleanup_warnings',[]).append(result.stderr)
        (output/'ios-simulator-smoke.json').write_text(json.dumps(report,indent=2)+'\n')
    print(json.dumps(report,indent=2))


if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--output',required=True,type=Path)
    p.add_argument('--qualified',required=True,type=Path)
    p.add_argument('--version',required=True)
    p.add_argument('--commit',required=True)
    a=p.parse_args()
    run(a.output.resolve(),a.qualified.resolve(),a.version,a.commit)
