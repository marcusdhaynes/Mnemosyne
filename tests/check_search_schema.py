"""Independent SQLite checks for the production search schema and candidate query."""
from pathlib import Path
import re
import sqlite3
import sys
import time
import statistics

source=(Path(__file__).resolve().parents[1]/'mobile/lib/catalog.dart').read_text()
schema=source.split('Future<void> _searchSchema(DatabaseExecutor d) async {',1)[1].split('Future<void> _configure',1)[0]
db=sqlite3.connect(':memory:')
db.execute('PRAGMA foreign_keys=ON')
db.executescript("""
CREATE TABLE photos(id TEXT PRIMARY KEY,name TEXT NOT NULL,tags TEXT NOT NULL DEFAULT '',date INTEGER NOT NULL,extension TEXT NOT NULL,trashed INTEGER DEFAULT 0,favorite INTEGER DEFAULT 0);
CREATE TABLE photo_metadata(photo TEXT PRIMARY KEY REFERENCES photos(id) ON DELETE CASCADE,make TEXT,model TEXT,format TEXT,captured TEXT,width INTEGER,height INTEGER,orientation INTEGER,latitude REAL,longitude REAL,screenshot INTEGER);
CREATE TABLE video_info(photo TEXT PRIMARY KEY REFERENCES photos(id) ON DELETE CASCADE,container TEXT,duration_ms INTEGER);
CREATE TABLE photo_text(photo TEXT PRIMARY KEY REFERENCES photos(id) ON DELETE CASCADE,hidden INTEGER,search_text TEXT,kind TEXT);
CREATE TABLE albums(id TEXT PRIMARY KEY,name TEXT);
CREATE TABLE memberships(photo TEXT REFERENCES photos(id) ON DELETE CASCADE,album TEXT REFERENCES albums(id) ON DELETE CASCADE,PRIMARY KEY(photo,album));
CREATE TABLE people(id INTEGER PRIMARY KEY,name TEXT);
CREATE TABLE faces(id INTEGER PRIMARY KEY,photo TEXT REFERENCES photos(id) ON DELETE CASCADE,person INTEGER REFERENCES people(id) ON DELETE SET NULL,ignored INTEGER);
CREATE INDEX faces_photo ON faces(photo);
CREATE TABLE content_labels(photo TEXT REFERENCES photos(id) ON DELETE CASCADE,label TEXT,source TEXT,PRIMARY KEY(photo,label,source));
CREATE TABLE content_suppressed(photo TEXT REFERENCES photos(id) ON DELETE CASCADE,label TEXT,PRIMARY KEY(photo,label));
""")
# Static statements are extracted from the real Dart code. The loop-generated
# invalidation triggers below mirror the production loop.
for m in re.finditer(r"""await d\.execute\((?:'([^'\n]*)'|"([^"\n]*)")\);""",schema):
    db.execute(m[1] or m[2])
for table in ['photo_metadata','video_info','photo_text','memberships','faces','content_labels','content_suppressed']:
    for action in ['INSERT','UPDATE','DELETE']:
        targets='old.photo,new.photo' if action=='UPDATE' else 'old.photo' if action=='DELETE' else 'new.photo'
        db.execute(f'CREATE TRIGGER search_invalidate_{table}_{action.lower()} AFTER {action} ON {table} BEGIN DELETE FROM search_docs WHERE photo IN ({targets}); END')

count=50000 if '--benchmark' in sys.argv else 1000
db.executemany('INSERT INTO photos(id,name,tags,date,extension) VALUES(?,?,?,?,?)',((f'{i:08d}',f'IMG_{i:06d}.jpg','holiday summer' if i%3==0 else 'family',1700000000000+i*1000,'.jpg') for i in range(count)))
db.executemany('INSERT INTO photo_metadata(photo,make,model,format,captured) VALUES(?,?,?,?,?)',((f'{i:08d}','Canon','R6','JPEG',None) for i in range(0,count,2)))
db.executemany('INSERT INTO photo_text VALUES(?,?,?,?)',((f'{i:08d}',0,'invoice zirconium 250' if i%1000==0 else 'ordinary document with text','invoice') for i in range(0,count,5)))
db.executescript("""
INSERT INTO albums VALUES('a','Archive');
INSERT INTO people VALUES(1,'Amethyst');
INSERT INTO memberships VALUES('00000001','a');
INSERT INTO faces VALUES(1,'00000002',1,0);
INSERT INTO content_labels VALUES('00000003','nightscape','test');
""")
fill=re.search(r'final rows=await t\.rawQuery\("(SELECT p\.id,COALESCE\(p\.name.*?LIMIT \?)",\[count\]\)',source).group(1)
candidate=re.search(r"where\.add\('(p\.id IN \(SELECT d\.photo FROM search_fts[^'\n]+)'\);",source).group(1)
timeline=re.search(r'const timeline="([^"\n]+)";',source).group(1)
exact_line=next(line.strip() for line in source.splitlines() if 'where.add("(instr(lower(p.name)' in line)
exact=exact_line.split('where.add("',1)[1].rsplit('");',1)[0].replace('"+timeline+"',timeline)
base='SELECT p.id,'+timeline+' AS search_time FROM photos p LEFT JOIN effective_metadata m ON m.photo=p.id LEFT JOIN video_info v ON v.photo=p.id LEFT JOIN photo_text o ON o.photo=p.id WHERE p.trashed=0 AND '
end=' ORDER BY '+timeline+' DESC,p.id DESC LIMIT ?'
def query(term,accelerated=True,limit=121):
    return db.execute(base+(candidate+' AND ' if accelerated else '')+exact+end,([f'"{term.lower()}"'] if accelerated else [])+[term]*7+[limit]).fetchall()
def index():
    rows=db.execute(fill,[128]).fetchall()
    db.executemany('INSERT INTO search_docs(photo,body) VALUES(?,?)',rows)
    return len(rows)
indexed=index()
assert query('zirconium')==query('zirconium',False)
start=time.perf_counter()
while (n:=index()): indexed+=n
assert indexed==count
assert db.execute('SELECT count(*) FROM search_dirty').fetchone()==(0,)
print(f'Prepared {count:,} rows; remaining index build {time.perf_counter()-start:.3f} s')
for term in ['zirconium','Canon','Amethyst','Archive','nightscape','summer','IMG']:
    assert query(term)==query(term,False),term
for term in ['zirconium','summer']:
    for accelerated in [False,True]:
        times=[]
        for _ in range(7):
            start=time.perf_counter()
            result=query(term,accelerated)
            times.append((time.perf_counter()-start)*1000)
        print(f'{term}: {"trigram" if accelerated else "exact"} median {statistics.median(times):.2f} ms, {len(result)} rows')
db.execute("UPDATE photo_text SET hidden=1 WHERE photo='00000000'")
assert '00000000' not in [r[0] for r in query('zirconium')]
assert query('zirconium')==query('zirconium',False)
db.execute("UPDATE people SET name='Ruby' WHERE id=1")
assert query('Amethyst')==[] and query('Ruby')[0][0]=='00000002'
db.execute("UPDATE albums SET name='Portfolio' WHERE id='a'")
assert query('Archive')==[] and query('Portfolio')[0][0]=='00000001'
db.execute("INSERT INTO content_suppressed VALUES('00000003','nightscape')")
assert query('nightscape')==[]
db.execute("UPDATE photos SET tags='specialtag' WHERE id='00000004'")
assert query('specialtag')[0][0]=='00000004'
db.execute("DELETE FROM photos WHERE id='00000005'")
assert db.execute("SELECT count(*) FROM search_dirty WHERE photo='00000005'").fetchone()==(0,)
while index(): pass
assert query('Ruby')==query('Ruby',False) and query('nightscape')==[]
rows=db.execute(base+'1'+end,[241]).fetchall()
last=rows[119]
nextrows=db.execute(base+'('+timeline+'<? OR ('+timeline+'=? AND p.id<?))'+end,[last[1],last[1],last[0],120]).fetchall()
assert nextrows==rows[120:240]
assert db.execute('PRAGMA foreign_key_check').fetchall()==[]
print('PASS: partial/full index parity, OCR privacy, rename, suppression, tag edits, deletion, reindex, keyset and integrity')
