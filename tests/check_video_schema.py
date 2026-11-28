from pathlib import Path
import re
import sqlite3
source=(Path(__file__).resolve().parents[1]/'mobile/lib/catalog.dart').read_text()
schema=source.split('Future<void> _videoSchema(DatabaseExecutor d) async {',1)[1].split('Future<void> _configure',1)[0]
ddl=re.findall(r"await d\.execute\('([^'\n]+)'\);",schema)
assert len(ddl)==2,ddl
assert 'await _videoSchema(d);}' in source.split('Future<void> _create(',1)[1].split('String original(',1)[0]
db=sqlite3.connect(':memory:')
db.execute('PRAGMA foreign_keys=ON')
db.execute('CREATE TABLE photos(id TEXT PRIMARY KEY,trashed INTEGER DEFAULT 0)')
for sql in ddl: db.execute(sql)
db.executemany('INSERT INTO photos VALUES(?,?)',[('image',0),('short',0),('boundary',0),('long',0),('unknown',0),('trash',1)])
db.executemany('INSERT INTO video_info(photo,duration_ms) VALUES(?,?)',[('short',9000),('boundary',180000),('long',180001),('unknown',None),('trash',1000)])
expected={'images':{'image'},'videos':{'short','boundary','long','unknown'},'shorts':{'short','boundary'},'long-videos':{'long'},'unknown-duration':{'unknown'}}
for view,ids in expected.items():
    predicate=re.search(r"if\(view=='"+view+r"'\)where\.add\('([^'\n]+)'\)",source).group(1)
    assert {r[0] for r in db.execute('SELECT p.id FROM photos p LEFT JOIN video_info v ON v.photo=p.id WHERE p.trashed=0 AND '+predicate)}==ids,view
try: db.execute("UPDATE video_info SET duration_ms=0 WHERE photo='short'")
except sqlite3.IntegrityError: pass
else: raise AssertionError('invalid duration accepted')
db.execute("DELETE FROM photos WHERE id='short'")
assert not db.execute("SELECT * FROM video_info WHERE photo='short'").fetchall()
assert not db.execute('PRAGMA foreign_key_check').fetchall()
print('PASS: photo/video separation, shorts boundary, long and unknown durations, invalid duration, cascade')
