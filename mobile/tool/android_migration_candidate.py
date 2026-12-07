"""Assign a test-only Mnemosyne Android identity after Flutter bootstrap.

The legacy app and the product Android build are never modified by this tool.
"""
from pathlib import Path
import re
import sys

LEGACY = "app.iris.iris"
CANDIDATE = "app.somniel.mnemosyne.migrationtest"
APP_ID = re.compile(r'^(\s*applicationId\s*(?:=\s*)?)(["\'])([^"\']+)(\2)\s*$', re.M)

def migrate_identity(source):
    matches = list(APP_ID.finditer(source))
    if len(matches) != 1 or matches[0][3] not in (LEGACY, CANDIDATE):
        raise ValueError("Expected exactly one recognized Android applicationId")
    match = matches[0]
    return source[:match.start(3)] + CANDIDATE + source[match.end(3):]

def configure(root):
    paths = [root / "android/app" / name for name in ("build.gradle.kts", "build.gradle")]
    found = [p for p in paths if p.is_file()]
    if len(found) != 1:
        raise ValueError("Expected one generated Android app Gradle file")
    p = found[0]
    source = p.read_text(encoding="utf-8")
    p.write_text(migrate_identity(source), encoding="utf-8", newline="\n")

if __name__ == "__main__":
    if len(sys.argv) == 2 and sys.argv[1] == "--self-test":
        for line in ('    applicationId = "app.iris.iris"', "  applicationId 'app.iris.iris'"):
            sample = 'android {\n    namespace = "app.iris.iris"\n' + line + '\n}\n'
            result = migrate_identity(sample)
            assert CANDIDATE in result and 'namespace = "app.iris.iris"' in result
            assert migrate_identity(result) == result
        for invalid in ("", 'applicationId = "other.app"', line + "\n" + line):
            try:
                migrate_identity(invalid)
            except ValueError:
                pass
            else:
                raise AssertionError("Accepted unknown or ambiguous applicationId")
        print("PASS: distinct candidate identity; legacy namespace retained; unknown and ambiguous input rejected")
    elif len(sys.argv) == 1:
        configure(Path("."))
    else:
        raise SystemExit("usage: android_migration_candidate.py [--self-test]")
