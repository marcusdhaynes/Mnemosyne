import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'mobile/tool'))
from android_smoke import inspect_badging, inspect_zip
import tempfile
import zipfile

badging = """package: name='app.iris.iris' versionCode='30' versionName='0.4.8'
sdkVersion:'23'
targetSdkVersion:'36'
launchable-activity: name='app.iris.iris.MainActivity' label='' icon=''
"""
assert inspect_badging(badging, '0.4.8+30')['target_sdk'] == 36
print('PASS correct application identity')
def reject(label, fn):
    try: fn()
    except ValueError: print('PASS ' + label)
    else: raise AssertionError(label)
reject('wrong package', lambda: inspect_badging(badging.replace('app.iris.iris','other.app'), '0.4.8+30'))
reject('wrong version', lambda: inspect_badging(badging, '0.4.8+31'))
reject('missing launcher', lambda: inspect_badging(badging.split('launchable-activity')[0], '0.4.8+30'))
reject('invalid SDK range', lambda: inspect_badging(badging.replace("targetSdkVersion:'36'", "targetSdkVersion:'22'"), '0.4.8+30'))
with tempfile.TemporaryDirectory() as tmp:
    apk = Path(tmp) / 'fixture.apk'
    with zipfile.ZipFile(apk, 'w') as z:
        for name in ('AndroidManifest.xml','classes.dex','lib/x86_64/libapp.so','lib/x86_64/libflutter.so'):
            z.writestr(name,b'fixture')
    inspect_zip(apk,'x86_64');print('PASS required emulator ABI assets')
    reject('missing ABI',lambda:inspect_zip(apk,'arm64-v8a'))
    with zipfile.ZipFile(apk,'a') as z:z.writestr('classes.dex',b'duplicate')
    reject('duplicate entries',lambda:inspect_zip(apk,'x86_64'))

# AAPT2 renamed sdkVersion to minSdkVersion; accept both, reject ambiguity.
from android_smoke import minimum_sdk
for s in ["sdkVersion:'23'", "minSdkVersion:'23'", "sdkVersion:'23'\nminSdkVersion:'23'", "minSdkVersion: '23'\r\n"]:
    assert minimum_sdk(s)==23
    print('PASS supported SDK field',repr(s))
for s in ['', "sdkVersion:'23'\nminSdkVersion:'24'", "minSdkVersion:'Q'", "targetSdkVersion:'36'"]:
    reject('missing or conflicting SDK field '+repr(s),lambda:minimum_sdk(s))
assert inspect_badging(badging.replace('sdkVersion:', 'minSdkVersion:'),'0.4.8+30')['min_sdk']==23
