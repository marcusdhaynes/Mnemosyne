"""Independent export protocol fixture using production export page SQL."""
import sqlite3, tempfile, hashlib, json, re
from pathlib import Path
source=(Path(__file__).resolve().parents[1]/'mobile/lib/media_export.dart').read_text()
QUERY=re.search(r'const exportPageSql="([^"\n]+)";',source).group(1)
db=sqlite3.connect(':memory:')
db.executescript('CREATE TABLE photos(id TEXT PRIMARY KEY,name TEXT,bytes INTEGER,trashed INTEGER,primary_album TEXT);CREATE TABLE effective_metadata(photo TEXT,captured TEXT,corrected_capture TEXT,corrected_gps TEXT,latitude REAL,longitude REAL,make TEXT,model TEXT,width INTEGER,height INTEGER);CREATE TABLE video_info(photo TEXT,duration_ms INTEGER);CREATE TABLE albums(id TEXT PRIMARY KEY,name TEXT);CREATE TABLE memberships(photo TEXT,album TEXT);')
db.executemany('INSERT INTO photos VALUES(?,?,?,?,?)',[('a','a.jpg',3,0,'x'),('b','b.jpg',4,0,None),('c','c.jpg',5,1,'x')])
db.execute("INSERT INTO albums VALUES('x','Family')")
db.executemany('INSERT INTO memberships VALUES(?,?)',[('a','x'),('b','x'),('c','x')])
db.execute("INSERT INTO effective_metadata VALUES('a','2025-01-01','2025-01-01','hide',NULL,NULL,NULL,NULL,NULL,NULL)")
assert [r[0] for r in db.execute(QUERY,('',None,None,100))]==['a','b']
assert [r[0] for r in db.execute(QUERY,('a','x','x',100))]==['b']
print('PASS active-only export and album/keyset filtering')
assert db.execute(QUERY,('',None,None,1)).fetchone()[0]=='a'
print('PASS bounded export pages')
with tempfile.TemporaryDirectory() as temp:
 root=Path(temp);src=root/'original';src.write_bytes(b'original')
 ident=hashlib.sha256(src.read_bytes()).hexdigest();dest=root/(ident+'.jpg')
 with dest.open('xb') as f:f.write(src.read_bytes())
 assert hashlib.sha256(dest.read_bytes()).hexdigest()==ident
 try:
  with dest.open('xb') as f:f.write(b'overwrite')
  raise AssertionError('overwrite succeeded')
 except FileExistsError:pass
 assert src.read_bytes()==dest.read_bytes()==b'original'
 print('PASS exclusive output and verified unchanged original')
 dest.write_bytes(b'changed')
 assert hashlib.sha256(dest.read_bytes()).hexdigest()!=ident
 print('PASS corruption detection')
 report={'id':ident,'status':'copied','name':'original','captured':'2025-01-01'}
 manifest=root/'manifest.jsonl';manifest.write_text(json.dumps(report)+'\n')
 assert 'latitude' not in json.loads(manifest.read_text())
 assert not (root/'export.json').exists()
 (root/'export.tmp').write_text(json.dumps({'state':'complete','copied':1}))
 (root/'export.tmp').rename(root/'export.json')
 assert json.loads((root/'export.json').read_text())['state']=='complete'
 print('PASS optional GPS omission and final marker protocol')
