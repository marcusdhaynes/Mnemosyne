"""Install isolated emulator fixture into generated Android app, never default bootstrap."""
import argparse
import re
from pathlib import Path
import xml.etree.ElementTree as ET

def main():
    p = argparse.ArgumentParser()
    p.add_argument("--sha", default="0"*64)
    p.add_argument("--signer", default="0"*64)
    p.add_argument("--size", type=int, default=0)
    a = p.parse_args()
    if any(not re.fullmatch("[0-9a-f]{64}", v) for v in (a.sha, a.signer)) or not 0 <= a.size <= 512*1024*1024:
        p.error("Invalid isolated fixture identity")
    app = Path("android/app")
    gradle = [x for x in app.glob("build.gradle*") if x.is_file()]
    if len(gradle) != 1 or "app.somniel.mnemosyne.migrationtest" not in gradle[0].read_text():
        raise SystemExit("Updater probe may only be generated for the disposable package")
    source = Path("tool/MigrationReplay.java").read_text()
    path = app / "src/main/java/app/iris/iris/MigrationReplay.java"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(source.replace("__APK_SHA__", a.sha).replace("__CERT_SHA__", a.signer).replace("__APK_SIZE__", str(a.size)))
    file = app / "src/main/AndroidManifest.xml"
    ns = "http://schemas.android.com/apk/res/android"
    ET.register_namespace("android", ns)
    name = f"{{{ns}}}name"
    xml = ET.parse(file)
    manifest = xml.getroot()
    activity_parent = manifest.find("application")
    cls = "app.iris.iris.MigrationReplay"
    activity_parent.set(name, cls)
    activity_parent.set(f"{{{ns}}}usesCleartextTraffic", "true")
    for permission in ("INTERNET", "REQUEST_INSTALL_PACKAGES", "UPDATE_PACKAGES_WITHOUT_USER_ACTION"):
        full = "android.permission." + permission
        if not any(x.get(name) == full for x in manifest.findall("uses-permission")):
            manifest.insert(list(manifest).index(activity_parent), ET.Element("uses-permission", {name: full}))
    for tag, suffix in (("service", "$ProbeJob"), ("receiver", "$ReplayResult")):
        if not any(x.get(name) == cls + suffix for x in activity_parent.findall(tag)):
            attributes = {name: cls + suffix, f"{{{ns}}}exported": "false"}
            if tag == "service":
                attributes[f"{{{ns}}}permission"] = "android.permission.BIND_JOB_SERVICE"
            ET.SubElement(activity_parent, tag, attributes)
    xml.write(file, encoding="unicode")

if __name__ == "__main__":
    main()
