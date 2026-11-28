"""Exercise the production override DDL and effective metadata view in SQLite."""
import sqlite3
import re
from pathlib import Path

source=(Path(__file__).resolve().parents[1]/'mobile/lib/catalog.dart').read_text()
section=source.split('Future<void> _overrideSchema(DatabaseExecutor d)async{',1)[1].split('Future<void> _configure',1)[0]
ddl=re.findall(r'await d\.execute\("([^"\n]+)"\);',section)
assert len(ddl)==2
for fts in (False,True):
    db=sqlite3.connect(':memory:')
    db.execute('PRAGMA foreign_keys=ON')
    db.executescript('CREATE TABLE photos(id TEXT PRIMARY KEY,date INTEGER);CREATE TABLE photo_metadata(photo TEXT PRIMARY KEY REFERENCES photos(id) ON DELETE CASCADE,format TEXT,captured TEXT,make TEXT,model TEXT,width INTEGER,height INTEGER,orientation INTEGER,latitude REAL,longitude REAL,screenshot INTEGER);')
    for q in ddl: db.execute(q)
    db.executescript("INSERT INTO photos VALUES('a',0),('b',0);INSERT INTO photo_metadata(photo,captured,latitude,longitude) VALUES('a','2024-06-10 09:00:00',40.1,-74.1);")
    def effective(id): return db.execute('SELECT captured,latitude,longitude,corrected_gps FROM effective_metadata WHERE photo=?',(id,)).fetchone()
    assert effective('a')==('2024-06-10 09:00:00',40.1,-74.1,'inherit')
    assert effective('b')==(None,None,None,'inherit')
    if fts:
        db.executescript("CREATE TABLE search_docs(id INTEGER PRIMARY KEY,photo TEXT UNIQUE,body TEXT);CREATE VIRTUAL TABLE search_fts USING fts5(body,content='search_docs',content_rowid='id',tokenize='trigram');CREATE TABLE search_dirty(photo TEXT PRIMARY KEY);CREATE TRIGGER search_doc_insert AFTER INSERT ON search_docs BEGIN INSERT INTO search_fts(rowid,body) VALUES(new.id,new.body); DELETE FROM search_dirty WHERE photo=new.photo; END; CREATE TRIGGER search_doc_delete AFTER DELETE ON search_docs BEGIN INSERT INTO search_fts(search_fts,rowid,body) VALUES('delete',old.id,old.body); INSERT OR IGNORE INTO search_dirty VALUES(old.photo); END;INSERT INTO search_docs(photo,body) VALUES('a','2024-06-10');")
    with db:
        db.execute("INSERT INTO metadata_overrides VALUES('a','2025-01-01 12:00:00','hide',NULL,NULL)")
        if fts: db.execute("DELETE FROM search_docs WHERE photo='a'")
    assert effective('a')==('2025-01-01 12:00:00',None,None,'hide')
    assert db.execute("SELECT captured,latitude,longitude FROM photo_metadata WHERE photo='a'").fetchone()==('2024-06-10 09:00:00',40.1,-74.1)
    if fts:
        assert db.execute("SELECT count(*) FROM search_fts WHERE search_fts MATCH '2024'").fetchone()==(0,)
        assert db.execute('SELECT photo FROM search_dirty').fetchone()==('a',)
        db.execute("INSERT INTO search_docs(photo,body) SELECT photo,captured FROM effective_metadata WHERE photo='a'")
        assert db.execute("SELECT count(*) FROM search_fts WHERE search_fts MATCH '2025'").fetchone()==(1,)
    db.execute("UPDATE photo_metadata SET captured='2024-06-11 08:00:00',latitude=41 WHERE photo='a'")
    assert effective('a')==('2025-01-01 12:00:00',None,None,'hide')
    db.execute("INSERT INTO metadata_overrides VALUES('b',NULL,'set',-90,180)")
    assert effective('b')==(None,-90.0,180.0,'set')
    try:
        db.execute("UPDATE metadata_overrides SET latitude=91 WHERE photo='b'")
        raise AssertionError('invalid GPS accepted')
    except sqlite3.IntegrityError: pass
    db.execute("DELETE FROM metadata_overrides WHERE photo='a'")
    assert effective('a')==('2024-06-11 08:00:00',41.0,-74.1,'inherit')
    db.execute("DELETE FROM photos WHERE id='b'")
    assert db.execute("SELECT count(*) FROM metadata_overrides WHERE photo='b'").fetchone()==(0,)
    assert db.execute('PRAGMA foreign_key_check').fetchall()==[]
    print(f'PASS raw/effective separation, hide, reset, rescan preservation, GPS bounds, cascade and index invalidation (FTS={fts})')
