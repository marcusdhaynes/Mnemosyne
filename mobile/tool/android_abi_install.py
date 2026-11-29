"""Qualify exact same-run x86_64 APK on an isolated Android emulator."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import time

from android_abi import ABIS, ABI_CODES, digest, inspect_archive, identity
from android_smoke import PACKAGE, command, inspect_badging, create_album, snapshot_catalog, screenshot, capture_tree


def validate_report(report, commit, version, universal, split, abi):
    if report.get('commit') != commit or report.get('version') != version:
        raise ValueError('ABI report provenance mismatch')
    if abi not in ABIS:
        raise ValueError('Unsupported ABI')
    for path, record in ((universal, report['universal']), (split, report['candidates'][abi])):
        if path.stat().st_size != record['bytes'] or digest(path) != record['sha256']:
            raise ValueError('APK changed after archive qualification')


def version_code(adb):
    value=command(*adb,'shell','dumpsys','package',PACKAGE)
    codes=set(re.findall(r'^\s*versionCode=(\d+)\b',value,re.M))
    if len(codes)!=1:
        raise ValueError('Cannot determine exact installed version code')
    return int(codes.pop())


def require_install(adb, apk, code, replace=False):
    result=command(*adb,'install',*(['-r'] if replace else []),apk,timeout=180)
    if result.splitlines()[-1:]!=['Success'] or version_code(adb)!=code:
        raise RuntimeError('APK installation or installed version mismatch')


def launch_and_create(adb, output, component, name, phase, expected):
    command(*adb,'logcat','-c')
    result=command(*adb,'shell','am','start','-W','-n',component,timeout=90)
    if not re.search(r'^Status:\s+ok\s*$',result,re.M):
        raise RuntimeError('App failed to launch: '+result)
    time.sleep(5)
    activity=command(*adb,'shell','dumpsys','activity','activities')
    if not command(*adb,'shell','pidof',PACKAGE) or not any(PACKAGE+'/' in l and ('mResumedActivity' in l or 'topResumedActivity' in l) for l in activity.splitlines()):
        raise RuntimeError('App not foregrounded')
    create_album(adb,output,name,phase)
    crash=command(*adb,'logcat','-b','crash','-d')
    (output/f'crash-{phase}.txt').write_text(crash)
    if PACKAGE in crash:
        raise RuntimeError('App crash detected')
    command(*adb,'shell','am','force-stop',PACKAGE)
    return snapshot_catalog(adb,output,phase,expected)


def run(root, universal, splits, output, version):
    if os.environ.get('GITHUB_ACTIONS')!='true':
        raise RuntimeError('Requires dedicated CI emulator')
    output.mkdir(parents=True,exist_ok=True)
    report={'commit':os.environ['GITHUB_SHA'],'version':version,'checks':[]}
    adb=None
    try:
        serials=[line.split()[0] for line in command('adb','devices').splitlines()[1:] if line.endswith('\tdevice')]
        if len(serials)!=1 or not serials[0].startswith('emulator-'):
            raise RuntimeError('Requires exactly one dedicated emulator')
        adb=['adb','-s',serials[0]]
        abi=command(*adb,'shell','getprop','ro.product.cpu.abi')
        if abi!='x86_64':
            raise RuntimeError('Expected native x86_64 emulator, not translation')
        split=splits/f'app-{abi}-release.apk'
        qualified=json.loads((root/'abi-report.json').read_text())
        validate_report(qualified,report['commit'],version,universal,split,abi)
        sdk=Path(os.environ.get('ANDROID_SDK_ROOT') or os.environ['ANDROID_HOME'])
        tools=sorted((p for p in (sdk/'build-tools').iterdir() if (p/'aapt2').is_file() and (p/'apksigner').is_file()),key=lambda p:tuple(int(x) for x in re.findall(r'\d+',p.name)))[-1]
        inspect_archive(universal,ABIS)
        inspect_archive(split,[abi])
        u=identity(universal,tools,output);s=identity(split,tools,output)
        name,code=version.split('+');code=int(code);split_code=code+1000*ABI_CODES[abi]
        if (u['package'],u['version_name'],u['version_code'])!=(PACKAGE,name,code) or (s['package'],s['version_name'],s['version_code'],s['certificates'])!=(PACKAGE,name,split_code,u['certificates']):
            raise ValueError('APK identity or signing mismatch')
        report.update({'abi':abi,'universal_sha256':digest(universal),'split_sha256':digest(split),'split_code':split_code})
        if 'package:'+PACKAGE in command(*adb,'shell','pm','list','packages',PACKAGE).splitlines():
            raise RuntimeError('Existing app detected; refusing to modify it')
        info=inspect_badging(command(tools/'aapt2','dump','badging',universal),version)
        split_info=inspect_badging(command(tools/'aapt2','dump','badging',split),name+'+'+str(split_code))
        if info['activity']!=split_info['activity']:
            raise ValueError('Launcher changed')
        component=PACKAGE+'/'+info['activity']
        require_install(adb,universal,code)
        report['checks'].append({'universal_album':launch_and_create(adb,output,component,'universal album','universal',['universal album'])})
        require_install(adb,split,split_code,replace=True)
        report['checks'].append({'upgrade_retained_catalog':snapshot_catalog(adb,output,'upgrade-before-launch',['universal album'])})
        report['checks'].append({'split_album':launch_and_create(adb,output,component,'split album','split',['universal album','split album'])})
        # Reject accidental downgrade without an override; never use -d.
        attempt=subprocess.run([*adb,'install','-r',str(universal)],capture_output=True,text=True,timeout=180)
        (output/'downgrade.txt').write_text(attempt.stdout+'\n'+attempt.stderr)
        if attempt.returncode==0 or 'INSTALL_FAILED_VERSION_DOWNGRADE' not in attempt.stdout+attempt.stderr or version_code(adb)!=split_code:
            raise RuntimeError('Expected version downgrade rejection')
        report['checks'].append({'downgrade_rejected_catalog_retained':snapshot_catalog(adb,output,'downgrade',['universal album','split album'])})
        # Only uninstall the test app we installed on this disposable emulator.
        if command(*adb,'uninstall',PACKAGE)!='Success':
            raise RuntimeError('Test app uninstall failed')
        require_install(adb,split,split_code)
        report['checks'].append({'fresh_split_album':launch_and_create(adb,output,component,'fresh split album','fresh-split',['fresh split album'])})
        report['qualification']='x86_64 fresh install, universal-to-split update, downgrade rejection, real UI and catalog persistence passed'
    except Exception as error:
        report['error']=str(error)
        if adb:
            try:
                screenshot(adb,output,'failure')
                capture_tree(adb,output,'failure')
            except Exception as capture:
                report['capture_error']=str(capture)
        raise
    finally:
        (output/'abi-install-report.json').write_text(json.dumps(report,indent=2)+'\n')
    print(json.dumps(report,indent=2))


if __name__=='__main__':
    p=argparse.ArgumentParser()
    for key in ('root','universal','splits','output'):
        p.add_argument('--'+key,required=True,type=Path)
    p.add_argument('--version',required=True)
    a=p.parse_args()
    run(a.root.resolve(),a.universal.resolve(),a.splits.resolve(),a.output.resolve(),a.version)
