"""Execute the actual bootstrap patch against an isolated synthetic plugin."""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

configure=Path(__file__).resolve().parents[1]/'mobile/tool/configure.py'
with tempfile.TemporaryDirectory() as folder:
    root=Path(folder)
    plugin=root/'plugin'
    android=plugin/'android'
    manifest=android/'src/main/AndroidManifest.xml'
    manifest.parent.mkdir(parents=True)
    gradle=android/'build.gradle'
    gradle.write_text('buildscript { repositories { jcenter() } }\nandroid { compileSdkVersion 33 }\n')
    manifest.write_text('<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="example.plugin"><application/></manifest>')
    config=root/'.dart_tool/package_config.json'
    config.parent.mkdir()
    config.write_text(json.dumps({'packages':[{'name':'video_thumbnail','rootUri':plugin.as_uri()}]}))
    def run(): subprocess.run([sys.executable,str(configure)],cwd=root,check=True)
    run()
    patched=gradle.read_text(); migrated=manifest.read_text()
    assert 'mavenCentral()' in patched and 'jcenter()' not in patched
    assert "namespace 'example.plugin'" in patched
    assert 'compileSdkVersion 36' in patched and 'compileSdkVersion 33' not in patched
    assert 'package=' not in migrated and '<application/>' in migrated
    print('PASS: plugin repository and namespace migration')
    run()
    assert gradle.read_text()==patched and manifest.read_text()==migrated
    print('PASS: bootstrap patch idempotence')
