from pathlib import Path
import plistlib
p=Path('ios/Runner/Info.plist')
if p.exists():
 d=plistlib.loads(p.read_bytes());d['NSPhotoLibraryUsageDescription']='Mnemosyne organizes photos you allow it to access. Originals in Photos are never deleted.';d['NSPhotoLibraryAddUsageDescription']='Mnemosyne can save photos only at your request.';d['CFBundleDisplayName']='Mnemosyne'
 # Somniel Login return deep link: com.somniel.mnemosyne://auth/return
 url_types=d.get('CFBundleURLTypes') or []
 if not any('com.somniel.mnemosyne' in (t.get('CFBundleURLSchemes') or []) for t in url_types if isinstance(t,dict)):
  url_types.append({'CFBundleURLName':'com.somniel.mnemosyne','CFBundleURLSchemes':['com.somniel.mnemosyne']});d['CFBundleURLTypes']=url_types
 p.write_bytes(plistlib.dumps(d))
p=Path('ios/Runner/AppDelegate.swift')
if p.exists():
 p.write_text(Path('tool/ios/AppDelegate.swift').read_text())
p=Path('ios/Runner/SceneDelegate.swift')
if p.exists():
 p.write_text(Path('tool/ios/SceneDelegate.swift').read_text())
p=Path('macos/Runner/Info.plist')
if p.exists():
 d=plistlib.loads(p.read_bytes());d['NSPhotoLibraryUsageDescription']='Mnemosyne indexes only authorized photos.';p.write_bytes(plistlib.dumps(d))
for p in Path('macos/Runner').glob('*.entitlements'):
 d=plistlib.loads(p.read_bytes());d['com.apple.security.files.user-selected.read-only']=True;d['com.apple.security.personal-information.photos-library']=True;p.write_bytes(plistlib.dumps(d))
p=Path('android/app/src/main/AndroidManifest.xml')
if p.exists():
 s=p.read_text()
 if 'android.permission.READ_MEDIA_IMAGES' not in s:
  idx=s.index('<application');s=s[:idx]+'''<uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />
    <uses-permission android:name="android.permission.READ_MEDIA_IMAGES" />
    <uses-permission android:name="android.permission.READ_MEDIA_VIDEO" />
    <uses-permission android:name="android.permission.READ_MEDIA_VISUAL_USER_SELECTED" />
    '''+s[idx:]
 for permission in ('android.permission.REQUEST_INSTALL_PACKAGES','android.permission.UPDATE_PACKAGES_WITHOUT_USER_ACTION'):
  if permission not in s:
   idx=s.index('<application');s=s[:idx]+f'<uses-permission android:name="{permission}" />\n    '+s[idx:]
 if 'android.permission.INTERNET' not in s:
  idx=s.index('<application');s=s[:idx]+'<uses-permission android:name="android.permission.INTERNET" />\n    '+s[idx:]
 # Somniel Login return deep link: com.somniel.mnemosyne://auth/return
 if 'com.somniel.mnemosyne' not in s:
  idx=s.index('</activity>')
  s=s[:idx]+'''<intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="com.somniel.mnemosyne" android:host="auth" android:path="/return" />
            </intent-filter>
        '''+s[idx:]
 p.write_text(s.replace('android:label="iris"','android:label="Mnemosyne"'))
 activity=p.parent/'kotlin/app/iris/iris/MainActivity.kt'
 # Flutter source lives beside the manifest under src/main/kotlin.
 activity.parent.mkdir(parents=True,exist_ok=True)
 activity.write_text(Path('tool/android/MainActivity.kt').read_text())

# ML Kit 0.13.1 requires iOS 15.5 and Android compile SDK 35.
import re
p=Path('ios/Runner.xcodeproj/project.pbxproj')
if p.exists():
 s=p.read_text()
 s=re.sub(r'IPHONEOS_DEPLOYMENT_TARGET = ([0-9.]+);',lambda m:'IPHONEOS_DEPLOYMENT_TARGET = 15.5;' if tuple(map(int,m[1].split('.')))<(15,5) else m[0],s)
 p.write_text(s)
p=Path('ios/Podfile')
if p.exists():
 s=p.read_text()
 s=re.sub(r"(?m)^\s*#?\s*platform :ios, ['\"][0-9.]+['\"]", "platform :ios, '15.5'",s,count=1)
 if "platform :ios," not in s:s="platform :ios, '15.5'\n"+s
 if 'mnemosyne_mlkit_target' not in s:
  s=s.replace('post_install do |installer|','''post_install do |installer|
  # mnemosyne_mlkit_target
  installer.pods_project.build_configurations.each do |config|
    config.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = '15.5'
    config.build_settings['EXCLUDED_ARCHS[sdk=*]'] = 'armv7'
  end''')
  s=s.replace('flutter_additional_ios_build_settings(target)','''flutter_additional_ios_build_settings(target)
    target.build_configurations.each do |config|
      current = config.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] || '0'
      if Gem::Version.new(current) < Gem::Version.new('15.5')
        config.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = '15.5'
      end
    end''')
 p.write_text(s)
for p in [Path('android/app/build.gradle'),Path('android/app/build.gradle.kts')]:
 if p.exists():
  s=p.read_text()
  s=re.sub(r'(minSdk(?:Version)?\s*(?:=\s*)?)flutter.minSdkVersion',r'\g<1>23',s)
  p.write_text(s)

# Align TensorFlow Lite 0.11.0 Java bytecode with Flutter's Kotlin JVM 17.
# Only patch the resolved, pinned plugin, not global Gradle validation.
import json
from urllib.parse import urlparse, unquote
from urllib.request import url2pathname
config=Path('.dart_tool/package_config.json')
if config.exists():
 packages=json.loads(config.read_text())['packages']
 plugin=next((x for x in packages if x['name']=='tflite_flutter'),None)
 if plugin:
  uri=urlparse(plugin['rootUri'])
  root=Path(url2pathname(uri.path)) if uri.scheme=='file' else (config.parent/unquote(plugin['rootUri'])).resolve()
  gradle=root/'android/build.gradle'
  if gradle.exists():
   s=gradle.read_text()
   if 'mnemosyne_jvm17' not in s:
    s += '''
// mnemosyne_jvm17: align Java with Flutter's Kotlin target.
android {
    compileOptions {
        sourceCompatibility JavaVersion.VERSION_17
        targetCompatibility JavaVersion.VERSION_17
    }
}
'''
    gradle.write_text(s)

# Gradle 9 removed jcenter(). Patch only the resolved video_thumbnail plugin.
# Keep the version pinned and use Maven Central instead of the retired repository.
if config.exists():
 plugin=next((x for x in packages if x['name']=='video_thumbnail'),None)
 if plugin:
  uri=urlparse(plugin['rootUri'])
  root=Path(url2pathname(uri.path)) if uri.scheme=='file' else (config.parent/unquote(plugin['rootUri'])).resolve()
  gradle=root/'android/build.gradle'
  if gradle.exists():
   s=gradle.read_text()
   updated=re.sub(r'\bjcenter\s*\(\s*\)', 'mavenCentral()', s)
   # AndroidX dependencies now require API 34+, including in library modules.
   updated,count=re.subn(r'(\s*compileSdk(?:Version)?\s*(?:=\s*)?)\d+\b',r'\g<1>36',updated)
   if count!=1:raise RuntimeError('Unexpected video_thumbnail compile SDK declaration')
   # AGP 8+ requires namespace in build.gradle, not the manifest.
   manifest=root/'android/src/main/AndroidManifest.xml'
   if not re.search(r'(?m)^\s*namespace\s*[= ]',updated):
    if not manifest.exists(): raise RuntimeError('video_thumbnail manifest missing')
    ms=manifest.read_text()
    package=re.search(r'\bpackage\s*=\s*["\x27]([A-Za-z_][A-Za-z0-9_.]*)["\x27]',ms)
    if not package: raise RuntimeError('video_thumbnail package missing')
    updated,n=re.subn(r'\bandroid\s*\{',lambda m:m[0]+"\n    namespace '"+package[1]+"'",updated,count=1)
    if n!=1: raise RuntimeError('video_thumbnail android block missing')
   if manifest.exists():
    ms=manifest.read_text()
    cleaned=re.sub(r'(<manifest\b[^>]*?)\s+package\s*=\s*["\x27][A-Za-z_][A-Za-z0-9_.]*["\x27]',r'\1',ms,count=1)
    if cleaned!=ms: manifest.write_text(cleaned)
   if updated!=s: gradle.write_text(updated)

# file_picker 11.0.3 on AGP 9 with legacy Kotlin: upstream issue #2200.
# Read the actual Gradle flag, not only the AGP major version.
if config.exists():
 plugin=next((x for x in packages if x['name']=='file_picker'),None)
 if plugin:
  uri=urlparse(plugin['rootUri'])
  root=Path(url2pathname(uri.path)) if uri.scheme=='file' else (config.parent/unquote(plugin['rootUri'])).resolve()
  gradle=root/'android/build.gradle'
  if gradle.exists():
   s=gradle.read_text()
   if 'mnemosyne_filepicker_kotlin' not in s:
    anchor="if (!isAgp9OrAbove) {"
    if anchor not in s: raise RuntimeError('Unexpected file_picker Gradle Kotlin condition')
    s=s.replace(anchor,"if (!isAgp9OrAbove || !providers.gradleProperty('android.builtInKotlin').map { it.toBoolean() }.orElse(true).get()) {")
    s+="""
// mnemosyne_filepicker_kotlin: align Kotlin bytecode to Java 17.
plugins.withId('org.jetbrains.kotlin.android') {
    tasks.withType(org.jetbrains.kotlin.gradle.tasks.KotlinCompile).configureEach {
        compilerOptions { jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17 }
    }
}
"""
    gradle.write_text(s)

# Temporary AGP 9 compatibility for pinned TensorFlow Lite 2.11.0 AARs
# sharing org.tensorflow.lite. Remove after a verified dependency migration.
# https://developer.android.com/build/releases/agp-9-0-0-release-notes
if config.exists() and any(x['name']=='tflite_flutter' for x in packages):
 props=Path('android/gradle.properties')
 if props.exists():
  s=props.read_text()
  s=re.sub(r'(?m)^\s*android\.uniquePackageNames\s*=.*(?:\n|$)','',s)
  props.write_text(s.rstrip()+'\n# Temporary TFLite namespace compatibility\nandroid.uniquePackageNames=false\n' if '# Temporary TFLite namespace compatibility' not in s else s.rstrip()+'\nandroid.uniquePackageNames=false\n')

# Release AAR/R8 failures from pinned tflite_flutter 0.11.0 and ML Kit.
# Keep R8 validation enabled; supply the actual missing API classes.
if config.exists():
 for plugin_name in ('tflite_flutter','google_mlkit_text_recognition'):
  plugin=next((x for x in packages if x['name']==plugin_name),None)
  if plugin is None: continue
  uri=urlparse(plugin['rootUri'])
  root=Path(url2pathname(uri.path)) if uri.scheme=='file' else (config.parent/unquote(plugin['rootUri'])).resolve()
  gradle=root/'android/build.gradle'
  if not gradle.exists(): continue
  s=gradle.read_text()
  if plugin_name=='tflite_flutter':
   s=re.sub(r'\b(compileSdk(?:Version)?\s*(?:=\s*)?)31\b',r'\g<1>36',s)
   if 'mnemosyne_gpu_api' not in s:
    s+="\n// mnemosyne_gpu_api\nandroid { compileSdkVersion 36 }\ndependencies { implementation 'org.tensorflow:tensorflow-lite-gpu-api:2.11.0' }\n"
  elif 'mnemosyne_ocr_classes' not in s:
   s+="\n// mnemosyne_ocr_classes\ndependencies {\n"+''.join("    implementation 'com.google.mlkit:text-recognition-"+script+":16.0.1'\n" for script in ('chinese','devanagari','japanese','korean'))+"}\n"
  gradle.write_text(s)

# Linux package smoke observed SIGSEGV at shutdown after resizing, with
# Impeller/OpenGLESDF and failed DRI3 acceleration under Xvfb. Test the
# documented legacy renderer fallback on Linux only; retain strict exit checks.
# https://docs.flutter.dev/perf/impeller
runner=Path('linux/runner/my_application.cc')
if runner.exists():
 s=runner.read_text()
 anchor='g_autoptr(FlDartProject) project = fl_dart_project_new();'
 setting='fl_dart_project_set_enable_impeller(project, FALSE);'
 if setting not in s:
  if s.count(anchor)!=1: raise RuntimeError('Unexpected Linux runner template')
  runner.write_text(s.replace(anchor,anchor+'\n  '+setting))
