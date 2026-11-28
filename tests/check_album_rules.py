"""SQLite protocol fixture using the production album-rule predicate."""
import sqlite3
from pathlib import Path
import re

module=Path(__file__).resolve().parents[1]/'mobile/lib/album_rules.dart'
predicate=re.search(r'const albumRulePredicate="([^"\n]+)";',module.read_text()).group(1)

db=sqlite3.connect(':memory:')
db.execute('PRAGMA foreign_keys=ON')
db.executescript('''CREATE TABLE photos(id TEXT PRIMARY KEY,name TEXT,trashed INTEGER DEFAULT 0,primary_album TEXT);
CREATE TABLE albums(id TEXT PRIMARY KEY);
CREATE TABLE memberships(photo TEXT REFERENCES photos(id),album TEXT REFERENCES albums(id),PRIMARY KEY(photo,album));
CREATE TABLE sources(source TEXT PRIMARY KEY,photo TEXT REFERENCES photos(id));
CREATE TABLE video_info(photo TEXT PRIMARY KEY REFERENCES photos(id));''')
db.executemany('INSERT INTO albums VALUES(?)',[('family',),('trip',)])
db.executemany('INSERT INTO photos VALUES(?,?,?,?)',[('a','Trip.JPG',0,'family'),('b','Trip.mp4',0,None),('c','Trip.jpg',1,None),('d','Trip.jpg',0,None),('e','Other.jpg',0,None),('f','100%_literal.jpg',0,None)])
db.executemany('INSERT INTO sources VALUES(?,?)',[(f'DCIM/{i}',i) for i in 'abcef']+[('Other/d','d')])
db.execute("INSERT INTO video_info VALUES('b')")
db.execute("INSERT INTO memberships VALUES('a','family')")
db.commit()
def args(kind='all',name='',source='',album='trip'):
    return (kind,kind,kind,name,name,source,source,album)
def preview(params):
    return [r[0] for r in db.execute('SELECT p.id FROM photos p WHERE '+predicate+' ORDER BY p.id LIMIT 5001',params)]
def assign(ids,params):
    count=0
    with db:
        for i in ids:
            if not db.execute('SELECT p.id FROM photos p WHERE p.id=? AND '+predicate,(i,*params)).fetchone():continue
            album=params[-1]
            db.execute('INSERT OR IGNORE INTO memberships VALUES(?,?)',(i,album))
            db.execute('UPDATE photos SET primary_album=? WHERE id=? AND primary_album IS NULL',(album,i));count+=1
    return count
p=args('photo','trip','dcim')
assert preview(p)==['a'];print('PASS combined type, filename, source and trash exclusion')
assert preview(args('video','trip'))==['b'];assert preview(args(name='%_'))==['f'];print('PASS video type and literal wildcard characters')
approved=preview(p)
db.execute("INSERT INTO photos(id,name) VALUES('new','Trip.jpg')");db.execute("INSERT INTO sources VALUES('DCIM/new','new')");db.commit()
assert assign(approved,p)==1
assert db.execute("SELECT primary_album FROM photos WHERE id='a'").fetchone()==('family',)
assert preview(p)==['new'];assert assign(approved,p)==0;print('PASS approved identities only, primary preserved and idempotence')
assert assign(['b'],args('video'))==1
assert db.execute("SELECT primary_album FROM photos WHERE id='b'").fetchone()==('trip',);print('PASS missing primary assignment')
db.execute("UPDATE photos SET trashed=1 WHERE id='new'");db.commit()
assert assign(['new'],p)==0;print('PASS stale preview revalidation')
try:
    with db:
        db.execute("INSERT INTO memberships VALUES('d','family')")
        db.execute("INSERT INTO memberships VALUES('e','missing')")
    raise AssertionError('foreign key did not fail')
except sqlite3.IntegrityError:pass
assert db.execute("SELECT COUNT(*) FROM memberships WHERE photo='d'").fetchone()==(0,)
assert db.execute('PRAGMA foreign_key_check').fetchall()==[];print('PASS transaction rollback and foreign-key integrity')
