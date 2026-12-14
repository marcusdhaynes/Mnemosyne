// Iris-style silent update check against GitHub Releases.
// The native Android side verifies package, increasing versionCode, and the
// identical signing certificate before PackageInstaller commits, so a
// differently-signed (e.g. ephemeral debug/beta) build can never break an
// existing install; it is reported instead.
import 'dart:convert';
import 'dart:io';
import 'package:flutter/services.dart';

const mnemosyneVersion = '0.4.12';
const mnemosyneBuild = 35;

class AppUpdate {
  final String version;
  final int build;
  final String tag;
  final String apkUrl;
  final bool prerelease;
  const AppUpdate(this.version, this.build, this.tag, this.apkUrl, this.prerelease);
  String get label => 'v$version';
}

AppUpdate? parseReleases(Object? data) {
  if (data is! List) return null;
  AppUpdate? best;
  for (final entry in data) {
    if (entry is! Map || entry['draft'] == true) continue;
    final tag = entry['tag_name']?.toString() ?? '';
    final match = RegExp(r'^(?:beta-|v)(\d+\.\d+\.\d+)(?:-(\d+)-[0-9a-f]+)?$').firstMatch(tag);
    if (match == null) continue;
    final version = match.group(1)!;
    final build = int.tryParse(match.group(2) ?? '0') ?? 0;
    final assets = entry['assets'];
    if (assets is! List) continue;
    String? apk;
    for (final asset in assets) {
      if (asset is Map && asset['name']?.toString().endsWith('-android.apk') == true) {
        apk = asset['browser_download_url']?.toString();
      }
    }
    if (apk == null || !apk.startsWith('https://github.com/marcusdhaynes/Mnemosyne/releases/download/')) continue;
    final candidate = AppUpdate(version, build, tag, apk, entry['prerelease'] == true);
    if (best == null || compareBuild(candidate, best) > 0) best = candidate;
  }
  return best;
}

int compareBuild(AppUpdate a, AppUpdate b) {
  final pa = a.version.split('.').map(int.parse).toList();
  final pb = b.version.split('.').map(int.parse).toList();
  for (var i = 0; i < 3; i++) {
    if (pa[i] != pb[i]) return pa[i].compareTo(pb[i]);
  }
  return a.build.compareTo(b.build);
}

bool isNewer(AppUpdate update) =>
    compareBuild(update, const AppUpdate(mnemosyneVersion, mnemosyneBuild, '', '', false)) > 0;

Future<AppUpdate?> checkForUpdate() async {
  final client = HttpClient();
  try {
    final request = await client.getUrl(Uri.parse(
        'https://api.github.com/repos/marcusdhaynes/Mnemosyne/releases?per_page=20'));
    request.headers.set(HttpHeaders.acceptHeader, 'application/vnd.github+json');
    request.headers.set(HttpHeaders.userAgentHeader, 'Mnemosyne');
    final response = await request.close().timeout(const Duration(seconds: 20));
    if (response.statusCode != 200) return null;
    final body = await response.transform(utf8.decoder).join();
    final update = parseReleases(jsonDecode(body));
    return update != null && isNewer(update) ? update : null;
  } catch (_) {
    return null;
  } finally {
    client.close(force: true);
  }
}

const _channel = MethodChannel('mnemosyne/updater');

/// Returns a status message. On Android this downloads and commits the
/// verified APK via PackageInstaller (zero-click where Android permits).
Future<String> installUpdate(AppUpdate update) async {
  if (!Platform.isAndroid) return 'Updates install from the Android APK.';
  try {
    final result = await _channel.invokeMethod<String>('install', {'url': update.apkUrl});
    return result ?? 'Update started.';
  } on PlatformException catch (e) {
    return e.message ?? 'Update could not install.';
  }
}
