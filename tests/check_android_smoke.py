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


from android_smoke import visible_bounds, check_catalog
import sqlite3
xml = '<hierarchy><node package="app.iris.iris" enabled="true" text="" content-desc="Library tools" bounds="[10,20][90,60]"/></hierarchy>'
assert visible_bounds(xml, 'Library tools') == (10,20,90,60)
assert visible_bounds(xml.replace('enabled="true"', 'enabled="false"'), 'Library tools') is None
assert visible_bounds(xml.replace('app.iris.iris','other.app'), 'Library tools') is None
assert visible_bounds(xml, 'Library') is None
assert visible_bounds(xml.replace('[90,60]','[10,20]'), 'Library tools') is None
reject('ambiguous controls', lambda: visible_bounds(xml.replace('</hierarchy>', '<node package="app.iris.iris" enabled="true" text="Library tools" bounds="[100,20][190,60]"/></hierarchy>'), 'Library tools'))
with tempfile.TemporaryDirectory() as tmp:
    db = Path(tmp)/'catalog.db'
    with sqlite3.connect(db) as c:
        c.execute('CREATE TABLE albums(name TEXT)')
        c.execute('INSERT INTO albums VALUES (?)', ('android first album',))
    assert check_catalog(db, ['android first album']) == ['android first album']
    reject('missing persisted album', lambda: check_catalog(db, ['android first album','android reopened album']))
    with sqlite3.connect(db) as c:
        c.execute('CREATE TABLE parent(id INTEGER PRIMARY KEY)')
        c.execute('CREATE TABLE child(parent_id REFERENCES parent(id))')
        c.execute('INSERT INTO child VALUES (123)')
    reject('invalid foreign key', lambda: check_catalog(db, ['android first album']))
print('PASS 9 additional accessibility and catalog fixtures')


from android_smoke import album_edit_bounds
dialog='<hierarchy><node package="app.iris.iris" enabled="true" text="Create" bounds="[10,10][30,30]"/><node package="app.iris.iris" enabled="true" text="Cancel" bounds="[30,10][50,30]"/><node package="app.iris.iris" enabled="true" class="android.widget.EditText" text="" bounds="[10,40][100,80]"/></hierarchy>'
assert album_edit_bounds(dialog)==(10,40,100,80)
assert album_edit_bounds(dialog,'android first album') is None
assert album_edit_bounds(dialog.replace('text=""','text="android first album"'),'android first album')==(10,40,100,80)
assert album_edit_bounds(dialog.replace('text="Create"','text="Other"')) is None
assert album_edit_bounds(dialog.replace('android.widget.EditText','android.widget.TextView')) is None
reject('ambiguous album editors',lambda:album_edit_bounds(dialog.replace('</hierarchy>','<node package="app.iris.iris" enabled="true" class="android.widget.EditText" bounds="[10,90][100,110]"/></hierarchy>')))
print('PASS 6 album editor fixtures')


from android_smoke import retry_transport, transient_adb_error
import subprocess
offline=subprocess.CalledProcessError(1,['adb','pull'],stderr='error: device offline')
denied=subprocess.CalledProcessError(1,['adb','pull'],stderr='Permission denied')
assert transient_adb_error(offline)
assert not transient_adb_error(denied)
calls=[]
def flaky(attempt):
    calls.append(attempt)
    if attempt==0: raise offline
    return ['original album']
assert retry_transport(flaky,lambda:calls.append('reconnect'))==['original album']
assert calls==[0,'reconnect',1]
for error,expected_calls in [(offline,4),(denied,1),(ValueError('bad catalog'),1)]:
    seen=[]
    def broken(attempt):
        seen.append(attempt)
        raise error
    try: retry_transport(broken,lambda:None)
    except (subprocess.CalledProcessError,ValueError) as actual:
        assert actual is error
    else: raise AssertionError('Unexpected pass')
    assert len(seen)==expected_calls
print('PASS transport retry, bounded exhaustion, permission and integrity failures')

# Reconnect failures count toward the same bounded retry budget.
transport_timeout=subprocess.TimeoutExpired(['adb','wait-for-device'],90)
assert transient_adb_error(transport_timeout)
seen=[]
def acquire_after_reconnect(attempt):
    seen.append(('acquire',attempt))
    if attempt==0: raise offline
    return ['verified album']
def reconnect_flaky():
    seen.append('reconnect')
    if seen.count('reconnect')==1: raise transport_timeout
assert retry_transport(acquire_after_reconnect,reconnect_flaky)==['verified album']
assert seen==[('acquire',0),'reconnect','reconnect',('acquire',2)]
seen=[]
def permanent_disconnect():
    seen.append('reconnect');raise transport_timeout
try: retry_transport(acquire_after_reconnect,permanent_disconnect)
except subprocess.TimeoutExpired: pass
else: raise AssertionError('Permanent transport failure incorrectly passed')
assert seen==[('acquire',0),'reconnect','reconnect','reconnect']
print('PASS reconnect timeout recovery and fail-closed bounded exhaustion')


# Fresh accessibility dumps must not reuse a stale path and must validate XML.
from unittest.mock import patch
import android_smoke as smoke
with tempfile.TemporaryDirectory() as tmp:
    paths=[]
    def fake_command(*args,**kwargs):
        if 'dump' in args:
            paths.append(args[-1])
            return 'UI hierchary dumped to: '+args[-1]
        if 'cat' in args: return xml
        if 'rm' in args: return ''
        raise AssertionError(args)
    with patch.object(smoke,'command',side_effect=fake_command):
        assert smoke.capture_tree(['adb','-s','emulator-5554'],Path(tmp),'fresh1')==xml
        assert smoke.capture_tree(['adb','-s','emulator-5554'],Path(tmp),'fresh2')==xml
    assert len(set(paths))==2
    with patch.object(smoke,'command',return_value='ERROR: could not get idle state'):
        try: smoke.capture_tree(['adb'],Path(tmp),'failed')
        except RuntimeError: pass
        else: raise AssertionError('Failed dump accepted')
    assert not (Path(tmp)/'failed.xml').exists()
# Root must be established once before the UI flow, never as part of evidence retry.
with patch.object(smoke,'command',side_effect=['2000','restarting adbd as root']) as cmd, patch.object(smoke,'wait_root_transport') as ready:
    smoke.establish_root(['adb','-s','emulator-5554'])
    assert cmd.call_count==2 and ready.call_count==1
with patch.object(smoke,'command',return_value='0') as cmd,patch.object(smoke,'wait_root_transport') as ready:
    smoke.establish_root(['adb','-s','emulator-5554'])
    assert cmd.call_count==1 and ready.call_count==1
print('PASS fresh accessibility evidence, failed dump rejection and preflight root establishment')

# Actual emulator disconnect messages can include a quoted serial.
for detail, expected in [
    ("adb: device 'emulator-5554' not found", True),
    ("adb: error: failed to get feature set: device 'emulator-5554' not found", True),
    ('device "emulator-5556" not found', True),
    ('error: device offline', True),
    ('Permission denied', False),
    ('remote object catalog.db does not exist', False),
    ("device 'physical-device' not found", False),
]:
    error = subprocess.CalledProcessError(1, ['adb', 'pull'], stderr=detail)
    assert transient_adb_error(error) == expected, detail
    calls = []
    def acquire_quoted(attempt):
        calls.append(attempt)
        if attempt == 0:
            raise error
        return ['verified album']
    try:
        assert retry_transport(acquire_quoted, lambda: calls.append('reconnect')) == ['verified album']
        assert expected and calls == [0, 'reconnect', 1]
    except subprocess.CalledProcessError:
        assert not expected and calls == [0]
print('PASS quoted emulator disconnect classification and fail-closed negative cases')
