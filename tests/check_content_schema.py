"""Verify content DDL and real collection query independently of Flutter."""
from pathlib import Path
import re
import sqlite3
source = (Path(__file__).resolve().parents[1] / 'mobile/lib/catalog.dart').read_text()
schema = source.split('Future<void> _contentSchema(DatabaseExecutor d) async {', 1)[1].split('Future<void> _videoSchema', 1)[0]
ddl = re.findall(r"await d\.execute\('([^'\n]+)'\);", schema)
assert len(ddl) == 4, ddl
assert 'await _contentSchema(d);' in source.split('Future<void> _create(', 1)[1].split('String original(', 1)[0]
collection = re.search(r"contentCollections\(\)=>db\.rawQuery\('([^'\n]+)'\)", source).group(1)
predicate = re.search(r"view\.startsWith\('content:'\)\)\{where\.add\('([^'\n]+)'\)", source).group(1)
db=sqlite3.connect(':memory:')
db.execute('PRAGMA foreign_keys=ON')
db.execute('CREATE TABLE photos(id TEXT PRIMARY KEY,trashed INTEGER DEFAULT 0)')
for sql in ddl:
    db.execute(sql)
db.executescript("""
INSERT INTO photos VALUES('a',0),('b',1);
INSERT INTO content_labels VALUES('a','animal','rules-v1',1),('a','animal','mlkit-base-v1',.9),('b','animal','rules-v1',1);
INSERT INTO content_scans VALUES('a','rules-v1',1),('a','mlkit-base-v1',1);
""")
assert db.execute(collection).fetchall()==[('animal',1)]
lookup='SELECT p.id FROM photos p WHERE p.trashed=0 AND '+predicate
assert db.execute(lookup,['animal']).fetchall()==[('a',)]
db.execute("INSERT INTO content_suppressed VALUES('a','animal')")
assert not db.execute(collection).fetchall() and not db.execute(lookup,['animal']).fetchall()
db.execute("DELETE FROM content_labels WHERE source='mlkit-base-v1'")
db.execute("INSERT INTO content_labels VALUES('a','animal','mlkit-base-v1',.99)")
assert not db.execute(collection).fetchall()
db.execute("DELETE FROM content_labels WHERE source='mlkit-base-v1'")
db.execute("DELETE FROM content_scans WHERE source='mlkit-base-v1'")
db.execute("DELETE FROM content_suppressed WHERE photo='a' AND label='animal'")
assert db.execute(collection).fetchall()==[('animal',1)]
assert db.execute('SELECT source FROM content_scans').fetchall()==[('rules-v1',)]
try:
    db.execute("INSERT INTO content_labels VALUES('a','bad','rules-v1',1.1)")
except sqlite3.IntegrityError:
    pass
else:
    raise AssertionError('invalid score accepted')
db.execute("DELETE FROM photos WHERE id='a'")
assert db.execute('SELECT COUNT(*) FROM content_scans').fetchone()==(0,)
assert db.execute('PRAGMA foreign_key_check').fetchall()==[]
print('PASS: content collection, label lookup, suppression, reclassification, model reset, constraints and cascade')
