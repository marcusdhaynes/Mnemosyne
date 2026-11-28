"""Independent SQLite transaction and membership-invariant fixture."""
import sqlite3
import time

N = 5000
db = sqlite3.connect(':memory:')
db.execute('PRAGMA foreign_keys=ON')
db.executescript('''CREATE TABLE photos(id TEXT PRIMARY KEY, tags TEXT NOT NULL DEFAULT '', primary_album TEXT, favorite INTEGER NOT NULL DEFAULT 0, trashed INTEGER NOT NULL DEFAULT 0);
CREATE TABLE albums(id TEXT PRIMARY KEY);
CREATE TABLE memberships(photo TEXT REFERENCES photos(id) ON DELETE CASCADE, album TEXT REFERENCES albums(id), PRIMARY KEY(photo,album));''')
ids = [f'{i:064x}' for i in range(N)]
db.executemany('INSERT INTO photos(id) VALUES(?)', ((i,) for i in ids))
db.executemany('INSERT INTO albums VALUES(?)', [('a',), ('b',)])
db.commit()
start = time.perf_counter()
with db:
    for i in ids:
        db.execute('INSERT INTO memberships VALUES(?,?)', (i,'a'))
        db.execute('UPDATE photos SET primary_album=? WHERE id=?', ('a',i))
assert db.execute('SELECT COUNT(*) FROM memberships').fetchone() == (N,)
assert db.execute("SELECT COUNT(*) FROM photos WHERE primary_album='a'").fetchone() == (N,)
print(f'PASS: {N} memberships and primary assignments in {(time.perf_counter()-start)*1000:.1f} ms')
with db:
    for i in ids:
        db.execute('INSERT INTO memberships VALUES(?,?)', (i,'b'))
        db.execute('UPDATE photos SET primary_album=? WHERE id=?', ('b',i))
    db.execute("DELETE FROM memberships WHERE album='b'")
    db.execute("UPDATE photos SET primary_album='a' WHERE primary_album='b'")
assert db.execute('SELECT count(*) FROM photos p WHERE primary_album IS NOT NULL AND NOT EXISTS(SELECT 1 FROM memberships m WHERE m.photo=p.id AND m.album=p.primary_album)').fetchone() == (0,)
print('PASS: primary membership preserved after removal')
try:
    with db:
        db.execute("UPDATE photos SET favorite=1 WHERE id=?", (ids[0],))
        db.execute('INSERT INTO memberships VALUES(?,?)', (ids[1], 'missing'))
    raise AssertionError('invalid foreign key accepted')
except sqlite3.IntegrityError:
    pass
assert db.execute('SELECT SUM(favorite) FROM photos').fetchone() == (0,)
print('PASS: transaction rolls back preceding writes after foreign key failure')
with db:
    db.execute('UPDATE photos SET trashed=1 WHERE id=?', (ids[0],))
    db.execute('UPDATE photos SET favorite=1 WHERE trashed=0')
assert db.execute('SELECT SUM(favorite), SUM(trashed) FROM photos').fetchone() == (N-1,1)
with db:
    db.execute('UPDATE photos SET trashed=0 WHERE id=?', (ids[0],))
assert db.execute('SELECT COUNT(*) FROM photos WHERE trashed=0').fetchone() == (N,)
assert db.execute('SELECT COUNT(*) FROM memberships').fetchone() == (N,)
assert db.execute('PRAGMA foreign_key_check').fetchall() == []
print('PASS: trash isolation, restoration, catalog and membership integrity')
