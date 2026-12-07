"""Cross-process guard proof with a disposable SQLite photo catalog."""
import hashlib
from pathlib import Path
import sqlite3
import subprocess
import tempfile

guard = Path(__file__).resolve().parent
cls = "app.somniel.mnemosyne.update.IdleGuardProbe"
with tempfile.TemporaryDirectory() as tmp:
    base=Path(tmp)
    lease_dir=base/"private-no-backup"
    lease_dir.mkdir()
    classes=base/"classes"
    classes.mkdir()
    subprocess.run(["javac","--release","17","-d",str(classes),str(guard/"AndroidUpdateIdleGuard.java"),
                    str(guard/"IdleGuardProbe.java")],check=True)
    java=["java","-cp",str(classes),cls,str(lease_dir)]
    writer="CATALOG_WRITER"
    updater="INSTALLER"
    def probe(role,state="UNKNOWN",check=True):
        return subprocess.run([*java,role,state,"probe"],text=True,capture_output=True,check=check,timeout=15)
    def hold(role,mode):
        p=subprocess.Popen([*java,role,"UNKNOWN",mode],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
        assert p.stdout.readline().strip()=="ACQUIRED"
        return p
    def exclusive(p):
        assert p.strip() in {"ACQUIRED","BLOCKED"}
        return p.strip()
    catalog=sqlite3.connect(base/"catalog.db")
    photo=b"synthetic-photo-bytes"
    ident=hashlib.sha256(photo).hexdigest()
    stage=base/"photo-stage"
    original=base/(ident+".png")
    writer_p=hold(writer,"hold")
    try:
        assert exclusive(probe(updater).stdout)=="BLOCKED"  # app started before first write
        catalog.executescript("CREATE TABLE photos(id TEXT PRIMARY KEY, title TEXT);"
                              "CREATE TABLE edits(photo TEXT REFERENCES photos(id), tag TEXT);")
        catalog.execute("BEGIN")
        stage.write_bytes(photo)
        catalog.execute("INSERT INTO photos VALUES(?, ?)",(ident,"fixture"))
        assert exclusive(probe(updater).stdout)=="BLOCKED"  # import is midtransaction
        stage.replace(original)
        catalog.execute("INSERT INTO edits VALUES(?, ?)",(ident,"tag"))
        catalog.commit()
        # The lease belongs to the process, not an Activity foreground callback.
        assert exclusive(probe(updater).stdout)=="BLOCKED"
        with sqlite3.connect(base/"backup.db") as backup:
            catalog.backup(backup)
            assert exclusive(probe(updater).stdout)=="BLOCKED"  # after backup, app not quiesced
            assert backup.execute("SELECT * FROM edits").fetchall()==[(ident,"tag")]
        assert hashlib.sha256(original.read_bytes()).hexdigest()==ident
        assert exclusive(probe(writer).stdout)=="BLOCKED"      # second app process cannot enter
    finally:
        writer_p.communicate("\n",timeout=15)
        catalog.close()
    assert writer_p.returncode==0
    installer=hold(updater,"reserve")
    assert exclusive(probe(writer).stdout)=="BLOCKED"
    installer.kill()   # emulate the OS terminating test installer after commit
    installer.communicate(timeout=15)
    assert exclusive(probe(writer,"LIVE").stdout)=="BLOCKED"
    assert exclusive(probe(updater,"UNKNOWN").stdout)=="BLOCKED"
    assert exclusive(probe(writer,"TERMINAL").stdout)=="ACQUIRED"
    assert exclusive(probe(updater).stdout)=="ACQUIRED"
    marker=lease_dir/"installer-session.v1"
    marker.write_text("damaged crash marker",encoding="ascii")
    failed=probe(writer,"TERMINAL",check=False)
    assert failed.returncode!=0 and "Malformed installer reservation" in failed.stderr
    assert marker.read_text()=="damaged crash marker"
print("PASS: installer excluded during real SQLite/media/backup work; durable live/unknown reserve survives worker death; unsafe marker fails closed.")
