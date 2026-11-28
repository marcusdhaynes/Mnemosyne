from pathlib import Path
import plistlib
p=Path('ios/Runner/Info.plist')
if p.exists():
 d=plistlib.loads(p.read_bytes());d['NSPhotoLibraryUsageDescription']='Mnemosyne organizes photos you allow it to access. Originals in Photos are never deleted.';d['NSPhotoLibraryAddUsageDescription']='Mnemosyne can save photos only at your request.';d['CFBundleDisplayName']='Mnemosyne';p.write_bytes(plistlib.dumps(d))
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
 p.write_text(s.replace('android:label="iris"','android:label="Mnemosyne"'))
