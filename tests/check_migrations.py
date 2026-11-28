"""Verify every historical catalog migration using the Dart source's SQL."""
import re
import sqlite3
from pathlib import Path

source = (Path(__file__).resolve().parents[1] / 'mobile/lib/catalog.dart').read_text()
latest = int(re.search(r'static const schema=(\d+);', source)[1])
steps = [(int(v), name) for v, name in re.findall(r'if\(old<(\d+)\)await (_\w+Schema)\(d\);', source)]
assert [v for v, _ in steps] == list(range(2, latest + 1)), steps

def body(name):
    start = re.search(r'Future<void> ' + name + r'\([^\n]+?\)\s*async\s*\{', source).end()
    end = re.search(r'\n  (?:Future<|String |bool |int )', source[start:])
    return source[start:start + end.start()] if end else source[start:]

def statements(name):
    return [m[2].replace(r"\'", "'") for m in re.finditer(r'''await d\.execute\((['"])((?:\\.|(?!\1).)*?)\1\);''', body(name)) if "'+" not in m[2] and "+'" not in m[2]]

assert re.findall(r'await (_\w+Schema)\(d\);', body('_create')) == [name for _, name in steps]

def apply(db, version, fts=True):
    name = '_create' if version == 1 else dict(steps)[version]
    if name == '_searchQueueSchema' and not fts:
        db.execute(f'PRAGMA user_version={version}')
        return
    sqls = statements(name)
    assert sqls, name
    for sql in sqls:
        if 'CREATE VIRTUAL TABLE' in sql and not fts:
            break
        db.execute(sql)
    if name == '_searchSchema' and fts:
        for table in ['photo_metadata','video_info','photo_text','memberships','faces','content_labels','content_suppressed']:
            for action in ['INSERT','UPDATE','DELETE']:
                targets = 'old.photo,new.photo' if action == 'UPDATE' else 'old.photo' if action == 'DELETE' else 'new.photo'
                db.execute(f'CREATE TRIGGER IF NOT EXISTS search_invalidate_{table}_{action.lower()} AFTER {action} ON {table} BEGIN DELETE FROM search_docs WHERE photo IN ({targets}); END')
    db.execute(f'PRAGMA user_version={version}')

def connect():
    db = sqlite3.connect(':memory:')
    db.execute('PRAGMA foreign_keys=ON')
    return db

def seed(db, v, fts):
    db.execute("INSERT INTO photos(id,name,bytes,date,extension,tags) VALUES('a','fixture.jpg',5,1000,'.jpg','original-tag')")
    db.execute("INSERT INTO albums VALUES('album','Family')")
    db.execute("INSERT INTO memberships VALUES('a','album')")
    db.execute("INSERT INTO settings VALUES('fixture','preserve')")
    if v >= 2: db.execute("INSERT INTO external_refs VALUES('/original.jpg','a')")
    if v >= 3: db.execute("INSERT INTO scan_jobs(id,root,mode,state,created,updated) VALUES(1,'/root','reference','completed',1,1)")
    if v >= 5: db.execute("INSERT INTO photo_metadata(photo,make,model) VALUES('a','Canon','R6')")
    if v >= 6: db.execute("INSERT INTO visual_hashes VALUES('a','0000000000000000')")
    if v >= 7:
        db.execute("INSERT INTO people(id,name) VALUES(1,'Person')")
        db.execute("INSERT INTO faces(id,photo,person,origin) VALUES(1,'a',1,'manual')")
    if v >= 8: db.execute("INSERT INTO face_embeddings VALUES(1,'model','[]')")
    if v >= 10: db.execute("INSERT INTO content_labels VALUES('a','landscape','rules-v1',1)")
    if v >= 11:
        db.execute("INSERT INTO photos(id,name,bytes,date,extension) VALUES('v','clip.mp4',9,1000,'.mp4')")
        db.execute("INSERT INTO video_info(photo,duration_ms) VALUES('v',180000)")
    if v >= 12: db.execute("INSERT INTO photo_text VALUES('a','fixture','Invoice','Corrected','corrected','invoice',0,1)")
    if v >= 13:
        db.execute("INSERT INTO saved_searches(name,query,view) VALUES('Saved','type:photo','all')")
        if fts: db.execute("INSERT INTO search_docs(photo,body) VALUES('a','fixture original-tag')")

def snapshot(db):
    return db.execute("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").fetchall()

for fts in (True, False):
    fresh = connect()
    for v in range(1, latest+1): apply(fresh, v, fts)
    expected = snapshot(fresh)
    fresh.close()
    for start in range(1, latest+1):
        db = connect()
        for v in range(1, start+1): apply(db, v, fts)
        seed(db, start, fts)
        for v in range(start+1, latest+1): apply(db, v, fts)
        assert snapshot(db) == expected, (start, fts, 'schema mismatch')
        assert db.execute('PRAGMA user_version').fetchone() == (latest,)
        assert db.execute("SELECT name,tags FROM photos WHERE id='a'").fetchone() == ('fixture.jpg','original-tag')
        assert db.execute("SELECT * FROM memberships").fetchall() == [('a','album')]
        assert db.execute("SELECT value FROM settings WHERE key='fixture'").fetchone() == ('preserve',)
        if start >= 12: assert db.execute("SELECT corrected FROM photo_text WHERE photo='a'").fetchone() == ('Corrected',)
        if start >= 13: assert db.execute("SELECT name FROM saved_searches").fetchone() == ('Saved',)
        assert db.execute('PRAGMA foreign_key_check').fetchall() == []
        assert db.execute('PRAGMA integrity_check').fetchone() == ('ok',)
        if fts:
            db.execute("DELETE FROM search_docs WHERE photo='a'")
            db.execute("INSERT INTO search_docs(photo,body) VALUES('a','fixture secret')")
            assert db.execute("SELECT count(*) FROM search_fts WHERE search_fts MATCH 'secret'").fetchone() == (1,)
            db.execute("UPDATE photos SET tags='changed' WHERE id='a'")
            assert db.execute("SELECT photo FROM search_dirty WHERE photo='a'").fetchone() == ('a',)
            assert db.execute("SELECT count(*) FROM search_fts WHERE search_fts MATCH 'secret'").fetchone() == (0,)
        db.execute("DELETE FROM photos WHERE id='a'")
        assert db.execute('SELECT count(*) FROM memberships').fetchone() == (0,)
        assert db.execute('PRAGMA foreign_key_check').fetchall() == []
        db.close()
    print(f'PASS: {latest} fresh/upgrade paths, preserved data, integrity and cascade (FTS={fts})')
