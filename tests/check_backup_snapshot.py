"""Independent SQLite snapshot and checksum protocol test, not a Flutter test."""
from pathlib import Path
import hashlib
import json
import shutil
import sqlite3
import tempfile


def digest(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


with tempfile.TemporaryDirectory() as directory:
    root = Path(directory)
    live = root / 'live'
    backup = root / 'backup'
    restored = root / 'restored'
    for folder in (live, backup, restored):
        folder.mkdir()
    original = live / 'original.jpg'
    original.write_bytes(b'original fixture')
    ident = digest(original)
    db = sqlite3.connect(live / 'catalog.db')
    db.execute('PRAGMA journal_mode=WAL')
    db.executescript('''CREATE TABLE photos(id TEXT PRIMARY KEY, tags TEXT);
CREATE TABLE albums(name TEXT); CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE external_refs(path TEXT); CREATE TABLE scan_jobs(state TEXT);
CREATE TABLE photo_text(corrected TEXT); CREATE TABLE faces(person TEXT);''')
    db.execute('INSERT INTO photos VALUES (?,?)', (ident, 'favorite'))
    db.executescript("INSERT INTO albums VALUES('family'); INSERT INTO settings VALUES('auto','1'),('autoVolumes','1'),('volume-trust:fixture','reference'); INSERT INTO external_refs VALUES('/original.jpg'); INSERT INTO scan_jobs VALUES('queued'); INSERT INTO photo_text VALUES('corrected'); INSERT INTO faces VALUES('person');")
    db.commit()
    snap = backup / 'catalog.db'
    db.execute('VACUUM INTO ?', (str(snap),))
    with sqlite3.connect(snap) as check:
        assert check.execute('PRAGMA quick_check').fetchone() == ('ok',)
        assert check.execute('SELECT * FROM photos').fetchone() == (ident, 'favorite')
        assert check.execute('SELECT * FROM albums').fetchone() == ('family',)
        assert check.execute('SELECT * FROM photo_text').fetchone() == ('corrected',)
        assert check.execute('SELECT * FROM faces').fetchone() == ('person',)
    shutil.copyfile(original, backup / (ident + '.jpg'))
    assert digest(backup / (ident + '.jpg')) == ident
    manifest = {'catalogSha256': digest(snap), 'catalogBytes': snap.stat().st_size, 'originals': 1, 'missing': 0}
    (backup / 'backup.json').write_text(json.dumps(manifest))
    db.execute("UPDATE photos SET tags='changed after backup'")
    db.commit()
    target = restored / 'catalog.db'
    shutil.copyfile(snap, target)
    assert digest(target) == manifest['catalogSha256']
    with sqlite3.connect(target) as result:
        result.execute('DELETE FROM external_refs')
        result.execute("DELETE FROM settings WHERE key LIKE 'volume-trust:%' OR key IN ('auto','autoVolumes')")
        result.execute("UPDATE scan_jobs SET state='interrupted' WHERE state IN ('queued','running','paused')")
        assert result.execute('SELECT * FROM settings').fetchall() == []
        assert result.execute('SELECT * FROM external_refs').fetchall() == []
        assert result.execute('SELECT * FROM scan_jobs').fetchone() == ('interrupted',)
        assert result.execute('SELECT tags FROM photos').fetchone() == ('favorite',)
    assert db.execute('SELECT tags FROM photos').fetchone() == ('changed after backup',)
    assert db.execute('SELECT value FROM settings WHERE key=\'auto\'').fetchone() == ('1',)
    assert digest(original) == ident
    corrupt = restored / 'corrupt.jpg'
    shutil.copyfile(original, corrupt)
    corrupt.write_bytes(b'altered fixture!')
    assert digest(corrupt) != ident
    db.close()
print('PASS: WAL snapshot, catalog integrity, preserved metadata, original digest, snapshot isolation, permission reset, corruption detection')
