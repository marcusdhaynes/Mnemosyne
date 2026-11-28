"""Independent SQLite check of the production duplicate inventory query."""
import re
import sqlite3
from pathlib import Path

module=Path(__file__).resolve().parents[1]/'mobile/lib/duplicate_inventory.dart'
query=re.search(r'const duplicateInventorySql="([^"\n]+)";',module.read_text()).group(1)
db=sqlite3.connect(':memory:')
db.execute('PRAGMA foreign_keys=ON')
db.executescript('''CREATE TABLE photos(id TEXT PRIMARY KEY,bytes INTEGER,trashed INTEGER DEFAULT 0);
CREATE TABLE sources(source TEXT PRIMARY KEY,photo TEXT REFERENCES photos(id));
CREATE TABLE external_refs(path TEXT PRIMARY KEY,photo TEXT REFERENCES photos(id));''')
db.executemany('INSERT INTO photos VALUES(?,?,?)',[('a',300,0),('b',400,0),('c',400,0),('d',1000,1),('e',50,0)])
db.executemany('INSERT INTO sources VALUES(?,?)',[(f'a{i}','a') for i in range(3)]+[('b1','b'),('c1','c'),('d1','d'),('d2','d'),('e1','e')])
db.executemany('INSERT INTO external_refs VALUES(?,?)',[('a_path1','a'),('a_path2','a'),('b_path','b'),('c_path','c')])
rows=db.execute(query,(100,0)).fetchall()
assert rows==[('b',400,0,1,1),('c',400,0,1,1),('a',300,0,3,2)]
print('PASS: independent link/path counts; no join fan-out, no trash or single unreferenced item')
assert db.execute(query,(1,0)).fetchall()+db.execute(query,(1,1)).fetchall()+db.execute(query,(1,2)).fetchall()==rows
print('PASS: stable ordering and bounded pagination')
db.execute('DELETE FROM external_refs WHERE path=?',('b_path',))
assert [r[0] for r in db.execute(query,(100,0))]==['c','a']
assert db.execute('SELECT count(*) FROM photos').fetchone()==(5,)
print('PASS: removing a reference changes report without deleting media')
