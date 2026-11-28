import sys
import tempfile
import sqlite3
import plistlib
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'mobile/tool'))
from macos_package_smoke import manifest_check, inspect_bundle, inventory, library_candidates
def reject(fn):
    try: fn()
    except (ValueError, FileNotFoundError): return
    raise AssertionError('Invalid fixture accepted')
sha='a'*40
version='0.4.8+30'
manifest={'target':'macos','commit':sha,'run_id':'7','run_attempt':'1','version':version,'artifact':'mnemosyne-0.4.8-30-aaaaaaaaaaaa-macos.tar.gz'}
assert manifest_check(manifest,sha,'7','1',version)==manifest['artifact']
for k,v in [('target','ios'),('commit','b'*40),('run_id','8'),('run_attempt','2'),('version','0.4.8+31'),('artifact','../other.tar.gz')]:
    reject(lambda:manifest_check(dict(manifest,**{k:v}),sha,'7','1',version))
with tempfile.TemporaryDirectory() as tmp:
    root=Path(tmp)
    app=root/'iris.app'
    exe=app/'Contents/MacOS/iris'
    exe.parent.mkdir(parents=True)
    exe.write_bytes(b'fixture')
    exe.chmod(0o755)
    (app/'Contents/Frameworks/FlutterMacOS.framework').mkdir(parents=True)
    info=app/'Contents/Info.plist'
    data={'CFBundleIdentifier':'app.iris.iris','CFBundleExecutable':'iris','CFBundleShortVersionString':'0.4.8','CFBundleVersion':'30'}
    info.write_bytes(plistlib.dumps(data))
    assert inspect_bundle(root,version)==(app,exe,'app.iris.iris')
    reject(lambda:inspect_bundle(root,'0.4.8+31'))
    info.write_bytes(plistlib.dumps(dict(data,CFBundleExecutable='../iris')))
    reject(lambda:inspect_bundle(root,version))
    info.write_bytes(plistlib.dumps(data))
    exe.chmod(0o644)
    reject(lambda:inspect_bundle(root,version))
    db=root/'fixture.db'
    with sqlite3.connect(db) as c:
        c.execute('CREATE TABLE albums(name TEXT)')
        c.execute("INSERT INTO albums VALUES ('mac first album')")
    assert inventory(db,['mac first album'],True)==['mac first album']
    reject(lambda:inventory(db,[],True))
    with sqlite3.connect(db) as c:
        c.execute('CREATE TABLE p(id INTEGER PRIMARY KEY)')
        c.execute('CREATE TABLE child(pid INTEGER REFERENCES p(id))')
        c.execute('INSERT INTO child VALUES (1)')
    reject(lambda:inventory(db,['mac first album'],True))
    assert len(library_candidates(root,'app.iris.iris'))==4
print('PASS macOS provenance, bundle, inventory, integrity and path fixtures')
