"""Real legacy -> candidate encrypted handoff on an empty CI emulator.
The fixture is synthetic. App UI alone imports, creates and restores the archive.
Root ADB is confined to the disposable emulator and reads SQLite/file proof only.
"""
from pathlib import Path
import hashlib
import re
import sqlite3
import struct
import subprocess
import time
import xml.etree.ElementTree as ET
import zlib
import android_smoke as ui

OLD = "app.iris.iris"
NEW = "app.somniel.mnemosyne.migrationtest"
PASS = "OnlySyntheticMnemo123"
ALBUM = "Mnemo transfer fixture"
PICTURE = "MnemoTransferFixture.png"
FOLDER = "MnemoTransferFixture"
ADB = ["adb"]
OUT = Path("migration-fixtures/evidence")
OUT.mkdir(parents=True, exist_ok=True)

def run(*args, timeout=60):
    return ui.command(*ADB, *args, timeout=timeout)

def tree(stage):
    # Dismiss at most one launcher-only ANR on this synthetic device and
    # retry read-only accessibility after a transient transport/UI idle issue.
    launcher_waited=False
    for attempt in range(5):
        try:
            root=ET.fromstring(ui.capture_tree(ADB, OUT, stage))
            launcher_anr=any(
                n.get("package")=="android" and n.get("text","").replace("’","'")=="Pixel Launcher isn't responding"
                for n in root.iter("node"))
            if launcher_anr:
                buttons=nodes(root,lambda n:n.get("package")=="android" and n.get("text")=="Wait")
                if launcher_waited or len(buttons)!=1:
                    raise RuntimeError("Recurring Pixel Launcher ANR in Android runner; cannot inspect app")
                print("Runner Pixel Launcher ANR: acknowledging Wait once",flush=True)
                tap(buttons[0])
                launcher_waited=True
                time.sleep(3)
                continue
            return root
        except RuntimeError as error:
            if not str(error).startswith("Accessibility dump unavailable:") or attempt==4:
                raise
            print(f"Transient Android accessibility dump at {stage}: {error}",flush=True)
            ui.wait_root_transport(ADB, seconds=30)
            time.sleep(2+attempt)
    raise RuntimeError(f"Android runner could not return an accessibility tree at {stage}")

def tap(bounds):
    x1,y1,x2,y2 = bounds
    run("shell","input","tap",(x1+x2)//2,(y1+y2)//2)

def nodes(root, predicate):
    result = set()
    for node in root.iter("node"):
        b = re.fullmatch(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", node.get("bounds",""))
        if b and predicate(node):
            x1,y1,x2,y2 = map(int,b.groups())
            if x2>x1 and y2>y1:
                result.add((x1,y1,x2,y2))
    return sorted(result,key=lambda b:(b[1],b[0],b[3],b[2]))

def label_pred(labels, package):
    def match(n):
        p=n.get("package","")
        return (p == package if package else (p.endswith(".documentsui") or p.endswith(".permissioncontroller"))) and (
            n.get("text") in labels or n.get("content-desc") in labels
        ) and n.get("enabled") == "true"
    return match

def wait(stage, predicate, *, count=1, timeout=50, optional=False):
    end=time.monotonic()+timeout
    while time.monotonic()<end:
        hits=nodes(tree(stage),predicate)
        if len(hits)==count:
            return hits
        time.sleep(.6)
    if optional:
        return []
    raise AssertionError("Missing or ambiguous UI at "+stage)

def choose(stage, text, package=None, timeout=50):
    labels=(text,) if isinstance(text,str) else text
    tap(wait(stage,label_pred(labels,package),timeout=timeout)[0])

def media_picker(stage, filename):
    file_label=label_pred((filename,),None)
    direct=wait(stage+"-direct",file_label,timeout=5,optional=True)
    if not direct:
        if not wait(stage+"-downloads-open",label_pred(("Downloads",),None),timeout=4,optional=True):
            choose(stage+"-roots",("Show roots","Open navigation drawer"))
        choose(stage+"-downloads","Downloads")
        choose(stage+"-folder",FOLDER)
        choose(stage+"-file",filename)
    else:
        tap(direct[0])

def archive_picker(storage, filename):
    # DownloadsProvider showed only the indexed PNG. The Android internal
    # storage root is separately visible and exposes the actual shared export.
    stage="candidate-archive-picker"
    choose(stage+"-roots",("Show roots","Open navigation drawer"))
    model=run("shell","getprop","ro.product.model")
    assert model and "\n" not in model
    choose(stage+"-internal-storage",model)
    predicate=label_pred((storage,),None)
    for attempt in range(6):
        root=tree(stage+f"-storage-{attempt}")
        matches=nodes(root,lambda n:predicate(n) and n.get("resource-id")=="android:id/title")
        if len(matches)==1:
            tap(matches[0])
            break
        candidates=nodes(root,lambda n:n.get("resource-id","").endswith(":id/dir_list") and n.get("scrollable")=="true")
        if len(candidates)!=1:
            raise AssertionError("Could not find the internal storage folder: "+storage)
        x1,y1,x2,y2=candidates[0]
        x=(x1+x2)//2
        run("shell","input","swipe",x,y1+(y2-y1)*3//4,x,y1+(y2-y1)//2,500)
    else:
        raise AssertionError("No internal storage folder in DocumentsUI: "+storage)
    choose(stage+"-folder",FOLDER)
    choose(stage+"-exact-archive",filename)

def internal_backup_folder():
    for attempt in range(7):
        root=tree("export-storage-directory")
        # Physical internal storage can render Download just below the clipped
        # grid, while Documents may already be visible. Both are owner-shared.
        for location, labels in (("Download", ("Download","Downloads")), ("Documents", ("Documents",))):
            hits=nodes(root,label_pred(labels,None))
            if len(hits)==1:
                tap(hits[0])
                return location
        directories=nodes(root,lambda n: n.get("resource-id","").endswith(":id/dir_list") and n.get("scrollable")=="true")
        if not directories and attempt==0:
            links=nodes(root,label_pred(("Show roots","Open navigation drawer"),None))
            if len(links)==1:
                tap(links[0])
                choose("export-downloads-drawer",("Download","Downloads"))
                return "Download"
        assert len(directories)==1, "DocumentsUI storage grid could not be identified"
        x1,y1,x2,y2=directories[0]
        x=(x1+x2)//2
        run("shell","input","swipe",x,y1+(y2-y1)*4//5,x,y1+(y2-y1)*2//5,450)
        time.sleep(.4)
    raise AssertionError("No Download or Documents location in the DocumentsUI internal storage grid")

def create_png(path):
    def chunk(kind,data):
        return struct.pack(">I", len(data))+kind+data+struct.pack(">I",zlib.crc32(kind+data))
    pixels=b"".join(b"\0"+b"\x02\x50\xc8" * 16 for _ in range(16))
    path.write_bytes(b"\x89PNG\r\n\x1a\n"+chunk(b"IHDR",struct.pack(">IIBBBBB",16,16,8,2,0,0,0))
                      +chunk(b"IDAT",zlib.compress(pixels))+chunk(b"IEND",b""))
    return hashlib.sha256(path.read_bytes()).hexdigest()

def start(pkg):
    assert "Status: ok" in run("shell","am","start","-W","-n",f"{pkg}/{OLD}.MainActivity")
    wait(pkg+"-app-ready", label_pred(("Library tools",),pkg))

def password_dialog(pkg, count):
    for i in range(count):
        fields=wait("password-fields-"+str(i),lambda n:n.get("package")==pkg and n.get("class")=="android.widget.EditText",count=count)
        tap(fields[i])
        run("shell","input","text",PASS)
    predicate=label_pred(("Continue",),pkg)
    hits=wait("password-continue",predicate,timeout=5,optional=True)
    if not hits:
        run("shell","input","keyevent","KEYCODE_BACK")
        hits=wait("password-continue-no-keyboard",predicate)
    tap(hits[0])

def backup_menu(pkg, label):
    choose(pkg+"-tools","Library tools",pkg)
    choose(pkg+"-backup-recovery","Backup and recovery",pkg)
    choose(pkg+"-encrypted-mode",label,pkg)

def snapshot(pkg, library, name, fixture_digest):
    root=f"/data/user/0/{pkg}/files/{library}"
    target=OUT/name
    target.mkdir()
    run("shell","am","force-stop",pkg)
    for f in ("catalog.db","catalog.db-wal","catalog.db-shm"):
        if run("shell","if","test","-f",root+"/"+f,";","then","echo","yes",";","fi")=="yes":
            run("pull", root+"/"+f, target/f)
    url=(target/"catalog.db").resolve().as_uri()+"?mode=ro"
    with sqlite3.connect(url,uri=True) as db:
        assert db.execute("PRAGMA quick_check").fetchall()==[("ok",)]
        assert not db.execute("PRAGMA foreign_key_check").fetchall()
        row=db.execute("SELECT id,name,bytes,extension FROM photos WHERE id=?",(fixture_digest,)).fetchone()
        assert row and row[1]==PICTURE and row[3]==".png", "fixture catalog row absent"
        assert db.execute("SELECT COUNT(*) FROM albums WHERE name=?",(ALBUM,)).fetchone()==(1,)
        run("pull",root+"/originals/"+row[0]+row[3],target/PICTURE)
        data=(target/PICTURE).read_bytes()
        assert len(data)==row[2] and hashlib.sha256(data).hexdigest()==fixture_digest
        return row

def main():
    ui.establish_root(ADB)
    # Let the launcher and DocumentsUI finish lazy cold-boot initialization
    # before the first app launch; normal app state checks still apply.
    time.sleep(8)
    run("install","migration-fixtures/legacy.apk",timeout=160)
    run("install","migration-fixtures/candidate.apk",timeout=160)
    location="/sdcard/Download/"+FOLDER
    run("shell","mkdir","-p",location,"/sdcard/Documents/"+FOLDER)
    image=OUT/PICTURE
    digest=create_png(image)
    run("push",image,location+"/"+PICTURE)
    start(OLD)
    ui.create_album(ADB,OUT,ALBUM,"legacy-create-album")
    choose("legacy-import-options","Import options",OLD)
    choose("legacy-import-media","Select media",OLD)
    media_picker("legacy-media-picker",PICTURE)
    wait("legacy-import-present",label_pred((PICTURE,),OLD),timeout=100)
    print("Legacy app imported the original through its normal UI",flush=True)
    backup_menu(OLD,"Create encrypted backup")
    password_dialog(OLD,2)
    storage=internal_backup_folder()
    export_location="/sdcard/"+storage+"/"+FOLDER
    choose("export-subfolder",FOLDER)
    choose("export-folder",("Use this folder","USE THIS FOLDER"))
    choose("export-folder-confirm",("Allow","ALLOW"))
    end=time.monotonic()+160
    while time.monotonic()<end:
        matches=run("shell","find",export_location,"-maxdepth","1","-type","f","-name","'*.mnbak'").splitlines()
        if len(matches)==1:
            archive=matches[0]
            break
        time.sleep(2)
    else:
        root=tree("legacy-archive-not-created")
        failed=[n.get("text","") for n in root.iter("node") if "backup failed" in n.get("text","").lower()]
        raise AssertionError("Legacy app did not save an encrypted archive in an owner-selected DocumentsUI folder: "+str(failed))
    print("Legacy app produced an encrypted archive through DocumentsUI in "+storage,flush=True)
    archive_digest=run("shell","sha256sum",archive).split()[0]
    assert re.fullmatch(r"[0-9a-f]{64}",archive_digest)
    before=snapshot(OLD,"Iris","legacy",digest)
    # Keep the exact previously verified legacy viewport; enlarge only the receiver.
    run("shell","wm","size","1080x2160")
    run("shell","wm","density","300")
    start(NEW)
    backup_menu(NEW,"Restore encrypted backup")
    wait("candidate-unlock-dialog",label_pred(("Unlock encrypted backup",),NEW))
    password_dialog(NEW,1)
    archive_picker(storage,Path(archive).name)
    wait("candidate-authenticated-restore",
         label_pred(("Authenticated restore complete",),NEW),timeout=160)
    choose("candidate-preserve-current","Keep current",NEW)
    restored=run("shell","find",f"/data/user/0/{NEW}/files","-maxdepth","1","-type","d","-name","'Iris-restored-*'").splitlines()
    assert len(restored)==1, "Missing or ambiguous restored library"
    assert snapshot(NEW,Path(restored[0]).name,"candidate",digest)==before
    assert snapshot(OLD,"Iris","legacy-after",digest)==before
    assert run("shell","sha256sum",archive).split()[0]==archive_digest
    print("PASS: encrypted UI export/restore across app IDs preserved SQLite album, media metadata and original hash; legacy data intact.",flush=True)

if __name__=="__main__":
    main()
