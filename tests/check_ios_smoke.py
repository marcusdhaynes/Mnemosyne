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
