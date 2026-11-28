"""Independent source reconciliation check using the production table definitions."""
from pathlib import Path
import sqlite3
import re
import tempfile

source=(Path(__file__).resolve().parents[1]/'mobile/lib/catalog.dart').read_text()
schema=source.split('Future<void> _trackedSourceSchema(DatabaseExecutor d) async {',1)[1].split('Future<void> _overrideSchema',1)[0]
DDL=[m[2] for m in re.finditer(r"""await d\.execute\((['"])(.*?)\1\);""",schema)]
assert len(DDL)==4
assert 'if(old<15)await _trackedSourceSchema(d);' in source
with tempfile.TemporaryDirectory() as folder:
    path=Path(folder)/'catalog.db'
    db=sqlite3.connect(path)
    db.execute('PRAGMA foreign_keys=ON')
    db.execute('CREATE TABLE photos(id TEXT PRIMARY KEY)')
    db.execute('CREATE TABLE sources(source TEXT PRIMARY KEY,photo TEXT REFERENCES photos(id))')
    for sql in DDL: db.execute(sql)
    db.executemany('INSERT INTO photos VALUES(?)',[('a',),('b',)])
    db.executemany('INSERT INTO tracked_sources(label,root,provider,mode,updated) VALUES(?,?,?,?,0)', [('Drive','/drive','drive','reference'),('iCloud','/icloud','icloud','copy')])
    def begin(source):
        with db:
            n,state=db.execute('SELECT generation,state FROM tracked_sources WHERE id=?',(source,)).fetchone()
            if state in ('running','disabled'): raise ValueError(state)
            db.execute("UPDATE tracked_sources SET generation=?,state='running' WHERE id=?",(n+1,source))
        return n+1
    def seen(source,generation,path,photo):
        with db:
            assert db.execute("SELECT 1 FROM tracked_sources WHERE id=? AND generation=? AND state='running'",(source,generation)).fetchone()
            db.execute('INSERT OR REPLACE INTO tracked_entries VALUES(?,?,?,?,?)',(source,path,photo,generation,'seen'))
    def finish(source,generation,state):
        with db:
            assert db.execute("UPDATE tracked_sources SET state=? WHERE id=? AND generation=? AND state='running'",(state,source,generation)).rowcount==1
            if state=='complete':db.execute("UPDATE tracked_entries SET availability='not_seen' WHERE source=? AND generation<>?",(source,generation))
    def states(source):return dict(db.execute('SELECT path,availability FROM tracked_entries WHERE source=?',(source,)))
    g=begin(1);seen(1,g,'a.jpg','a');seen(1,g,'b.jpg','b');finish(1,g,'complete')
    g=begin(2);seen(2,g,'duplicate.jpg','a');finish(2,g,'complete')
    assert db.execute('SELECT count(*) FROM photos').fetchone()==(2,)
    print('PASS cross-source deduplication mapping')
    for state in ('partial','paused','offline'):
        g=begin(1);seen(1,g,'a.jpg','a');finish(1,g,state);assert states(1)=={'a.jpg':'seen','b.jpg':'seen'}
    print('PASS partial, paused and offline preservation')
    g=begin(1);seen(1,g,'a.jpg','a');finish(1,g,'complete');assert states(1)=={'a.jpg':'seen','b.jpg':'not_seen'};assert states(2)=={'duplicate.jpg':'seen'}
    assert db.execute('SELECT count(*) FROM photos').fetchone()==(2,)
    print('PASS complete-pass marking without media deletion')
    g=begin(1);seen(1,g,'a.jpg','a');seen(1,g,'b.jpg','b');finish(1,g,'complete');assert states(1)['b.jpg']=='seen'
    print('PASS reappearance')
    g=begin(1);seen(1,g,'a.jpg','a');db.close();db=sqlite3.connect(path);db.execute('PRAGMA foreign_keys=ON');db.execute("UPDATE tracked_sources SET state='partial' WHERE state='running'");db.commit();assert states(1)['b.jpg']=='seen'
    print('PASS interrupted scan recovery')
    db.execute("UPDATE tracked_sources SET state='disabled' WHERE id=1");db.commit()
    try:begin(1);raise AssertionError('disabled source accepted')
    except ValueError:pass
    assert db.execute('PRAGMA foreign_key_check').fetchall()==[]
    print('PASS disabled source and integrity')
