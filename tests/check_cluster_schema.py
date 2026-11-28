"""Run with Python 3; validates actual Dart catalog cluster DDL without Flutter."""
from pathlib import Path
import re
import sqlite3

source = (Path(__file__).resolve().parents[1] / 'mobile/lib/catalog.dart').read_text()
schema = source.split('Future<void> _clusterSchema(DatabaseExecutor d) async {', 1)[1].split('Future<void> _contentSchema', 1)[0]
ddl = re.findall(r"await d\.execute\('([^'\n]+)'\);", schema)
assert len(ddl) == 4, ddl
assert 'await _clusterSchema(d);' in source.split('Future<void> _create(', 1)[1].split('String original(', 1)[0]
for name in ('people', 'albums', 'storeEmbedding', 'identitySuggestions', 'groupClusterWindow'):
    assert len(re.findall(r'^\s+Future<[^;\n]+>\s+' + name + r'\(', source, re.M)) == 1, name

db = sqlite3.connect(':memory:')
db.execute('PRAGMA foreign_keys=ON')
db.executescript("""
CREATE TABLE photos(id TEXT PRIMARY KEY,trashed INTEGER DEFAULT 0);
CREATE TABLE people(id INTEGER PRIMARY KEY);
CREATE TABLE faces(id INTEGER PRIMARY KEY,photo TEXT NOT NULL REFERENCES photos(id),person INTEGER REFERENCES people(id),ignored INTEGER DEFAULT 0);
CREATE TABLE face_embeddings(face INTEGER NOT NULL REFERENCES faces(id) ON DELETE CASCADE,model TEXT NOT NULL,vector TEXT NOT NULL,PRIMARY KEY(face,model));
""")
for sql in ddl:
    db.execute(sql)
db.executescript("""
INSERT INTO photos(id) VALUES('a'),('b'),('c');
INSERT INTO faces(id,photo) VALUES(1,'a'),(2,'b'),(3,'c');
INSERT INTO face_embeddings VALUES(1,'m','[]'),(2,'m','[]'),(3,'m','[]');
INSERT INTO face_clusters VALUES(1,'m',0),(2,'n',0);
INSERT INTO face_cluster_members VALUES(1,'m',1),(1,'m',2);
""")

def rejects(sql):
    try:
        db.execute(sql)
    except sqlite3.IntegrityError:
        return
    raise AssertionError(sql)

rejects("INSERT INTO face_cluster_members VALUES(2,'n',3)")
rejects("INSERT INTO face_cluster_members VALUES(1,'m',1)")
rejects("INSERT INTO face_pair_rejections VALUES(2,1)")
db.execute('INSERT INTO face_pair_rejections VALUES(1,3)')
assert db.execute('SELECT a,b FROM face_pair_rejections WHERE a IN (?,?) AND b IN (?,?)', [1,3,1,3]).fetchall() == [(1,3)]
db.execute("UPDATE photos SET trashed=1 WHERE id='b'")
db.execute('DELETE FROM face_cluster_members WHERE face IN (SELECT f.id FROM faces f JOIN photos p ON p.id=f.photo WHERE f.person IS NOT NULL OR f.ignored=1 OR p.trashed=1)')
db.execute('DELETE FROM face_clusters WHERE (SELECT COUNT(*) FROM face_cluster_members m WHERE m.cluster=face_clusters.id)<2')
assert db.execute('SELECT count(*) FROM face_clusters').fetchone() == (0,)
assert db.execute('SELECT count(*) FROM face_cluster_members').fetchone() == (0,)
assert db.execute('PRAGMA foreign_key_check').fetchall() == []
print('PASS: model isolation, unique membership, canonical rejection, rejection lookup, pruning/cascade, foreign keys')
