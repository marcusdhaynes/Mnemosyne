import 'package:flutter_test/flutter_test.dart';
import 'package:iris/app_update.dart';

void main() {
  test('parses newest beta/full release APK and ignores drafts', () {
    final update = parseReleases([
      {'tag_name': 'beta-0.4.11-33-1af9da718dc9', 'draft': false, 'prerelease': true,
       'assets': [{'name': 'mnemosyne-0.4.11-33-1af9da718dc9-android.apk',
                   'browser_download_url': 'https://github.com/marcusdhaynes/Mnemosyne/releases/download/beta-0.4.11-33-1af9da718dc9/mnemosyne-0.4.11-33-1af9da718dc9-android.apk'}]},
      {'tag_name': 'v0.5.0', 'draft': true, 'prerelease': false, 'assets': []},
    ]);
    expect(update?.version, '0.4.11');
    expect(update?.build, 33);
    expect(isNewer(update!), isFalse); // installed 0.4.12+34 is newer
  });
}
