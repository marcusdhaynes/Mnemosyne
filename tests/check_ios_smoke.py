import plistlib
import sqlite3
import sys
import tempfile
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'mobile/tool'))
from ios_simulator_smoke import choose_device,bundle_identity,verify_catalog
def reject(fn):
    try: fn()
    except ValueError: return
    raise AssertionError('Invalid fixture accepted')
types=[{'name':'iPhone 16','identifier':'com.apple.CoreSimulator.SimDeviceType.iPhone-16','productFamily':'iPhone'}]
runtimes=[{'identifier':'com.apple.CoreSimulator.SimRuntime.iOS-18-0','version':'18.0','isAvailable':True},
          {'identifier':'com.apple.CoreSimulator.SimRuntime.iOS-19-0','version':'19.0','isAvailable':False}]
assert choose_device(types,runtimes)==(types[0]['identifier'],runtimes[0]['identifier'])
reject(lambda:choose_device(types,[]))
reject(lambda:choose_device([],runtimes))
with tempfile.TemporaryDirectory() as tmp:
    root=Path(tmp); app=root/'Runner.app'; app.mkdir()
    (app/'Runner').write_bytes(b'fixture')
    data={'CFBundleIdentifier':'app.iris.iris','CFBundleExecutable':'Runner','CFBundleShortVersionString':'0.4.8','CFBundleVersion':'30','CFBundleSupportedPlatforms':['iPhoneSimulator']}
    info=app/'Info.plist';info.write_bytes(plistlib.dumps(data))
    assert bundle_identity(app,'0.4.8+30')=='app.iris.iris'
    reject(lambda:bundle_identity(app,'0.4.8+31'))
    info.write_bytes(plistlib.dumps(dict(data,CFBundleSupportedPlatforms=['iPhoneOS'])))
    reject(lambda:bundle_identity(app,'0.4.8+30'))
    (root/'Iris').mkdir();db=root/'Iris/catalog.db'
    with sqlite3.connect(db) as c:
        c.execute('CREATE TABLE albums(name TEXT)')
        c.executemany('INSERT INTO albums VALUES (?)',[('ios first album',),('ios second album',)])
    assert verify_catalog(root,['ios first album','ios second album'])==['ios first album','ios second album']
    reject(lambda:verify_catalog(root,['ios first album']))
    with sqlite3.connect(db) as c:
        c.execute('CREATE TABLE parent(id INTEGER PRIMARY KEY)')
        c.execute('CREATE TABLE child(pid INTEGER REFERENCES parent(id))')
        c.execute('INSERT INTO child VALUES (123)')
    reject(lambda:verify_catalog(root,['ios first album','ios second album']))
print('PASS 9 simulator selection, identity, persistence and integrity fixtures')


from ios_simulator_smoke import catalog_identity, require_catalog_identity
import shutil
with tempfile.TemporaryDirectory() as tmp:
    first=Path(tmp)/'first'
    (first/'Iris').mkdir(parents=True)
    db=first/'Iris/catalog.db'
    with sqlite3.connect(db) as c:
        c.execute('CREATE TABLE albums(id TEXT PRIMARY KEY,name TEXT)')
        c.executemany('INSERT INTO albums VALUES (?,?)',[('id1','ios first album'),('id2','ios second album')])
        c.execute('PRAGMA user_version=12')
    names=['ios first album','ios second album']
    baseline=catalog_identity(first,names)
    moved=Path(tmp)/'new-container-uuid'
    shutil.copytree(first,moved)
    assert require_catalog_identity(moved,names,baseline)==baseline
    with sqlite3.connect(moved/'Iris/catalog.db') as c:
        c.execute("UPDATE albums SET id='new-id' WHERE id='id1'")
    reject(lambda:require_catalog_identity(moved,names,baseline))
    with sqlite3.connect(moved/'Iris/catalog.db') as c:
        c.execute("UPDATE albums SET id='id1' WHERE id='new-id'")
        c.execute('PRAGMA user_version=13')
    reject(lambda:require_catalog_identity(moved,names,baseline))
    with sqlite3.connect(moved/'Iris/catalog.db') as c:
        c.execute('PRAGMA user_version=12')
        c.execute("DELETE FROM albums WHERE id='id2'")
    reject(lambda:require_catalog_identity(moved,names,baseline))
print('PASS: relocated container, changed album ID, changed schema, missing album')


# CI-only optimization: boot can overlap generic compilation, but no device
# interaction is permitted until the unchanged readiness check succeeds.
from ios_simulator_smoke import prepare_simulator_app
calls=[]
def mock_cmd(*args, **kwargs):
    calls.append((args,kwargs))
def mock_build(args,path,timeout):
    calls.append((args,path,timeout))
ticks=iter([0,1,11,13])
defines=['--dart-define=BUILD_SHA=fixture','--dart-define=BUILD_CHANNEL=beta']
timings=prepare_simulator_app('test-device',defines,Path('/tmp'),cmd=mock_cmd,build=mock_build,clock=lambda:next(ticks))
assert calls[0][0]==('xcrun','simctl','boot','test-device')
assert calls[1][0]==['flutter','build','ios','--simulator','--debug',*defines]
assert calls[1][2]==1200
assert calls[2]==(('xcrun','simctl','bootstatus','test-device','-b'),{'timeout':240})
assert timings=={'simulator_prepare_seconds':13,'simulator_build_seconds':10,'remaining_boot_wait_seconds':2}
def failure(*args,**kwargs):
    raise RuntimeError('injected failure')
for cmd,build in [(failure,mock_build),(mock_cmd,failure)]:
    try:
        prepare_simulator_app('test-device',defines,Path('/tmp'),cmd=cmd,build=build)
    except RuntimeError:
        pass
    else:
        raise AssertionError('boot or build failure accepted')
def readiness_failure(*args,**kwargs):
    if 'bootstatus' in args:
        raise RuntimeError('readiness failure')
try:
    prepare_simulator_app('test-device',defines,Path('/tmp'),cmd=readiness_failure,build=mock_build)
except RuntimeError:
    pass
else:
    raise AssertionError('readiness failure accepted')
print('PASS: simulator boot/build overlap, unchanged readiness gate, phase timing and fail-closed behavior')
