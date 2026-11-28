"""Independent SQL privacy reset protocol fixture, not native runtime testing."""
import sqlite3
for fts in (False, True):
    db=sqlite3.connect(':memory:')
    db.executescript('''PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON;
    CREATE TABLE photos(id TEXT PRIMARY KEY, tags TEXT);
    CREATE TABLE albums(id TEXT PRIMARY KEY);
    CREATE TABLE memberships(photo TEXT REFERENCES photos(id), album TEXT REFERENCES albums(id));
    CREATE TABLE people(id INTEGER PRIMARY KEY,name TEXT);
    CREATE TABLE faces(id INTEGER PRIMARY KEY,photo TEXT REFERENCES photos(id),person INTEGER REFERENCES people(id));
    CREATE TABLE face_embeddings(face INTEGER REFERENCES faces(id), model TEXT);
    CREATE TABLE face_clusters(id INTEGER PRIMARY KEY);
    CREATE TABLE face_cluster_members(cluster INTEGER REFERENCES face_clusters(id),face INTEGER REFERENCES faces(id));
    CREATE TABLE face_pair_rejections(a INTEGER REFERENCES faces(id),b INTEGER REFERENCES faces(id));
    CREATE TABLE identity_rejections(face INTEGER REFERENCES faces(id),person INTEGER REFERENCES people(id));
    CREATE TABLE face_scans(photo TEXT REFERENCES photos(id));
    CREATE TABLE photo_text(photo TEXT REFERENCES photos(id),search_text TEXT);
    CREATE TABLE content_labels(photo TEXT REFERENCES photos(id),source TEXT,label TEXT);
    CREATE TABLE content_scans(photo TEXT REFERENCES photos(id),source TEXT);
    CREATE TABLE saved_searches(query TEXT);
    CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT);
    CREATE TABLE scan_jobs(volume_id TEXT,state TEXT);
    CREATE TABLE tracked_sources(state TEXT);
    CREATE TABLE external_refs(photo TEXT REFERENCES photos(id),path TEXT);
    INSERT INTO photos VALUES('a','ordinary-tag'); INSERT INTO albums VALUES('album'); INSERT INTO memberships VALUES('a','album');
    INSERT INTO people VALUES(1,'secret person'); INSERT INTO faces VALUES(1,'a',1); INSERT INTO face_embeddings VALUES(1,'model');
    INSERT INTO face_clusters VALUES(1); INSERT INTO face_cluster_members VALUES(1,1); INSERT INTO face_scans VALUES('a');
    INSERT INTO identity_rejections VALUES(1,1); INSERT INTO face_pair_rejections VALUES(1,1);
    INSERT INTO photo_text VALUES('a','secret text'); INSERT INTO content_labels VALUES('a','mlkit-base-v1','secret label'),('a','rules-v1','ordinary label');
    INSERT INTO content_scans VALUES('a','mlkit-base-v1'),('a','rules-v1'); INSERT INTO saved_searches VALUES('secret query');
    INSERT INTO settings VALUES('auto','1'),('autoVolumes','1'),('album-rule-auto-v1','1'),('volume-trust:test','copy'),('task-v1:visual','queued'),('identityModel','model'),('ocrLanguages','eng');
    INSERT INTO scan_jobs VALUES('test','queued'),(NULL,'completed'); INSERT INTO tracked_sources VALUES('complete'); INSERT INTO external_refs VALUES('a','/original.jpg');''')
    if fts:
        db.executescript("CREATE TABLE search_docs(id INTEGER PRIMARY KEY,photo TEXT UNIQUE,body TEXT); CREATE VIRTUAL TABLE search_fts USING fts5(body,content='search_docs',content_rowid='id',tokenize='trigram'); CREATE TABLE search_dirty(photo TEXT PRIMARY KEY); CREATE TRIGGER search_doc_insert AFTER INSERT ON search_docs BEGIN INSERT INTO search_fts(rowid,body) VALUES(new.id,new.body); DELETE FROM search_dirty WHERE photo=new.photo; END; CREATE TRIGGER search_doc_delete AFTER DELETE ON search_docs BEGIN INSERT INTO search_fts(search_fts,rowid,body) VALUES('delete',old.id,old.body); INSERT OR IGNORE INTO search_dirty VALUES(old.photo); END; INSERT INTO search_docs(photo,body) VALUES('a','secret person secret text secret label ordinary label');")
    db.commit()
    with db:
        for table in ['face_cluster_members','face_clusters','face_pair_rejections','identity_rejections','face_embeddings','face_scans','faces','people','photo_text','saved_searches']:
            db.execute('DELETE FROM '+table)
        db.execute("DELETE FROM settings WHERE key IN ('identityModel','ocrLanguages')")
        for table in ('content_labels','content_scans'):
            db.execute('DELETE FROM '+table+' WHERE source=?',('mlkit-base-v1',))
        db.execute("DELETE FROM settings WHERE key LIKE 'volume-trust:%' OR key LIKE 'task-v1:%'")
        for key in ('auto','autoVolumes','album-rule-auto-v1'):
            db.execute('INSERT OR REPLACE INTO settings VALUES(?,?)',(key,'0'))
        db.execute("UPDATE scan_jobs SET state='discarded' WHERE volume_id IS NOT NULL AND state IN ('queued','interrupted','errors','paused')")
        db.execute("UPDATE tracked_sources SET state='disabled' WHERE state<>'running'")
        if fts: db.execute('DELETE FROM search_docs')
    assert all(db.execute('SELECT count(*) FROM '+table).fetchone()==(0,) for table in ['face_cluster_members','face_clusters','face_pair_rejections','identity_rejections','face_embeddings','face_scans','faces','people','photo_text','saved_searches'])
    assert db.execute('SELECT * FROM content_labels').fetchall()==[('a','rules-v1','ordinary label')]
    assert db.execute('SELECT * FROM photos').fetchall()==[('a','ordinary-tag')]
    assert db.execute('SELECT * FROM memberships').fetchall()==[('a','album')]
    assert db.execute('SELECT * FROM external_refs').fetchall()==[('a','/original.jpg')]
    assert db.execute('SELECT * FROM settings ORDER BY key').fetchall()==[('album-rule-auto-v1','0'),('auto','0'),('autoVolumes','0')]
    assert db.execute('SELECT state FROM scan_jobs ORDER BY rowid').fetchall()==[('discarded',),('completed',)]
    assert db.execute('SELECT state FROM tracked_sources').fetchone()==('disabled',)
    if fts:
        assert db.execute("SELECT count(*) FROM search_fts WHERE search_fts MATCH 'secret'").fetchone()==(0,)
        assert db.execute('SELECT photo FROM search_dirty').fetchone()==('a',)
        db.execute("INSERT INTO search_docs(photo,body) VALUES('a','ordinary label ordinary-tag')")
        assert db.execute("SELECT count(*) FROM search_fts WHERE search_fts MATCH 'ordinary'").fetchone()==(1,)
    assert db.execute('PRAGMA foreign_key_check').fetchall()==[]
    print(f'PASS: privacy reset, ordinary data and references retained, automatic access disabled, integrity and search rebuild (FTS={fts})')
