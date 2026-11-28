from pathlib import Path
import re
import sqlite3

source=(Path(__file__).resolve().parents[1]/'mobile/lib/catalog.dart').read_text()
schema=source.split('Future<void> _ocrSchema(DatabaseExecutor d) async {',1)[1].split('Future<void> _searchSchema',1)[0]
ddl=[m[2] for m in re.finditer(r"""await d\.execute\((['"])(.*?)\1\);""",schema)]
assert len(ddl)==2,ddl
assert 'await _ocrSchema(d);' in source.split('Future<void> _create(',1)[1].split('String original(',1)[0]
db=sqlite3.connect(':memory:')
db.execute('PRAGMA foreign_keys=ON')
db.executescript('CREATE TABLE photos(id TEXT PRIMARY KEY,trashed INTEGER DEFAULT 0); CREATE TABLE video_info(photo TEXT PRIMARY KEY REFERENCES photos(id));')
for sql in ddl: db.execute(sql)
db.executescript("""
INSERT INTO photos VALUES('a',0),('b',0),('v',0),('t',1);
INSERT INTO video_info VALUES('v');
INSERT INTO photo_text VALUES('a','test','Invoice 001',NULL,'invoice 001','invoice',0,1),('b','test','',NULL,'','empty',0,1),('t','test','receipt 1',NULL,'receipt 1','receipt',0,1);
""")
collection=re.search(r'ocrCollections\(\)=>db\.rawQuery\("([^"\n]+)"\)',source).group(1)
pending=re.search(r"pendingOcr\([^\n]+?=>db\.rawQuery\('([^'\n]+)'",source).group(1)
predicate=re.search(r'\(o\.hidden=0 AND instr\(o\.search_text,lower\(\?\)\)>0\)',source).group(0)
query='SELECT p.id FROM photos p LEFT JOIN photo_text o ON o.photo=p.id WHERE p.trashed=0 AND '+predicate
assert db.execute(query,['INVOICE']).fetchall()==[('a',)]
assert db.execute(collection).fetchall()==[('invoice',1)]
assert db.execute(pending,['','test',60]).fetchall()==[]
db.execute("UPDATE photo_text SET corrected='Receipt 250',search_text='receipt 250',kind='receipt' WHERE photo='a'")
assert db.execute(query,['250']).fetchall()==[('a',)]
assert db.execute(query,['001']).fetchall()==[]
db.execute("UPDATE photo_text SET hidden=1 WHERE photo='a'")
assert db.execute(query,['250']).fetchall()==[]
assert db.execute(collection).fetchall()==[]
assert [r[0] for r in db.execute(pending,['','other',60])]==['b']
db.execute("DELETE FROM photos WHERE id='a'")
assert not db.execute("SELECT * FROM photo_text WHERE photo='a'").fetchall()
assert not db.execute('PRAGMA foreign_key_check').fetchall()
print('PASS: text search, document groups, scan completion, correction, hidden text, cascade')
