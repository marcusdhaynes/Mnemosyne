import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:crypto/crypto.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';

// Somniel Login for native Mnemosyne.
//
// Sign-in runs in the external browser against the hosted Somniel Login
// consent page (reached via the Supabase OAuth 2.1 authorize endpoint), so
// the login UI and methods auto-adapt from the canonical hosted page and are
// never copied into the app. This file only carries the public OAuth client
// configuration, PKCE, the deep-link return, token exchange/refresh, and
// userinfo. The local library is never gated on sign-in.
const somnielClientId = 'd80d79e1-1151-484c-8028-4b131723caab';
const somnielRedirectUri = 'com.somniel.mnemosyne://auth/return';
const somnielScopes = 'openid profile email offline_access';
const somnielAuthorizeEndpoint =
    'https://tbrqqjrzknhdnwcpkqro.supabase.co/auth/v1/oauth/authorize';
const somnielTokenEndpoint =
    'https://tbrqqjrzknhdnwcpkqro.supabase.co/auth/v1/oauth/token';
const somnielUserinfoEndpoint =
    'https://tbrqqjrzknhdnwcpkqro.supabase.co/auth/v1/oauth/userinfo';

const _pendingKey = 'somniel-login-pending';
const _tokensKey = 'somniel-login-tokens';
const _profileKey = 'somniel-login-profile';

String _base64Url(List<int> bytes) =>
    base64Url.encode(bytes).replaceAll('=', '');

/// A PKCE verifier/challenge pair (RFC 7636, S256).
class SomnielPkce {
  const SomnielPkce(this.verifier, this.challenge);
  final String verifier;
  final String challenge;

  factory SomnielPkce.generate([Random? random]) {
    final rng = random ?? Random.secure();
    final verifier =
        _base64Url(List<int>.generate(48, (_) => rng.nextInt(256)));
    return SomnielPkce(verifier, challengeFor(verifier));
  }

  static String challengeFor(String verifier) =>
      _base64Url(sha256.convert(utf8.encode(verifier)).bytes);
}

String somnielRandomToken([Random? random]) {
  final rng = random ?? Random.secure();
  return _base64Url(List<int>.generate(24, (_) => rng.nextInt(256)));
}

/// One in-flight sign-in attempt, persisted so the return deep link can be
/// completed even if the OS killed the app while the browser was open.
class SomnielPending {
  const SomnielPending(
      {required this.verifier, required this.state, required this.nonce});
  final String verifier;
  final String state;
  final String nonce;

  factory SomnielPending.generate([Random? random]) => SomnielPending(
        verifier: SomnielPkce.generate(random).verifier,
        state: somnielRandomToken(random),
        nonce: somnielRandomToken(random),
      );

  String get challenge => SomnielPkce.challengeFor(verifier);

  Uri get authorizeUri => Uri.parse(somnielAuthorizeEndpoint).replace(
        queryParameters: {
          'client_id': somnielClientId,
          'redirect_uri': somnielRedirectUri,
          'response_type': 'code',
          'scope': somnielScopes,
          'state': state,
          'nonce': nonce,
          'code_challenge': challenge,
          'code_challenge_method': 'S256',
        },
      );

  Map<String, Object?> toJson() =>
      {'verifier': verifier, 'state': state, 'nonce': nonce};

  static SomnielPending? tryDecode(String? raw) {
    if (raw == null || raw.isEmpty) return null;
    try {
      final map = jsonDecode(raw);
      if (map is! Map) return null;
      final verifier = map['verifier'], state = map['state'];
      final nonce = map['nonce'];
      if (verifier is! String || state is! String || nonce is! String) {
        return null;
      }
      if (verifier.isEmpty || state.isEmpty) return null;
      return SomnielPending(verifier: verifier, state: state, nonce: nonce);
    } catch (_) {
      return null;
    }
  }
}

bool isSomnielReturnUri(Uri uri) =>
    uri.scheme == 'com.somniel.mnemosyne' &&
    uri.host == 'auth' &&
    uri.path == '/return';

/// Parses the return deep link. Returns the authorization code, or throws a
/// [FormatException] with a user-presentable reason.
String somnielCodeFromReturn(Uri uri, {required String expectedState}) {
  if (!isSomnielReturnUri(uri)) {
    throw const FormatException('Unexpected sign-in return link.');
  }
  final params = uri.queryParameters;
  final error = params['error'];
  if (error != null && error.isNotEmpty) {
    final description = params['error_description'];
    throw FormatException(description != null && description.isNotEmpty
        ? 'Sign-in was not completed: $description'
        : 'Sign-in was not completed ($error).');
  }
  if (params['state'] != expectedState) {
    throw const FormatException(
        'Sign-in return did not match this attempt. Try again.');
  }
  final code = params['code'];
  if (code == null || code.isEmpty) {
    throw const FormatException('Sign-in return carried no code.');
  }
  return code;
}

class SomnielTokens {
  const SomnielTokens(
      {required this.accessToken,
      required this.refreshToken,
      required this.expiresAtMs});
  final String accessToken;
  final String? refreshToken;
  final int expiresAtMs;

  bool get expired =>
      DateTime.now().millisecondsSinceEpoch >= expiresAtMs - 30000;

  Map<String, Object?> toJson() => {
        'access_token': accessToken,
        'refresh_token': refreshToken,
        'expires_at_ms': expiresAtMs,
      };

  static SomnielTokens? tryDecode(String? raw) {
    if (raw == null || raw.isEmpty) return null;
    try {
      final map = jsonDecode(raw);
      if (map is! Map) return null;
      final access = map['access_token'];
      if (access is! String || access.isEmpty) return null;
      final refresh = map['refresh_token'];
      final expires = map['expires_at_ms'];
      return SomnielTokens(
        accessToken: access,
        refreshToken: refresh is String && refresh.isNotEmpty ? refresh : null,
        expiresAtMs: expires is int ? expires : 0,
      );
    } catch (_) {
      return null;
    }
  }

  /// Parses a token endpoint response. [previousRefresh] is kept when the
  /// server does not rotate the refresh token.
  static SomnielTokens fromTokenResponse(Map<String, Object?> map,
      {String? previousRefresh, int? nowMs}) {
    final access = map['access_token'];
    if (access is! String || access.isEmpty) {
      throw const FormatException('Token response carried no access token.');
    }
    final refresh = map['refresh_token'];
    final expiresIn = map['expires_in'];
    final now = nowMs ?? DateTime.now().millisecondsSinceEpoch;
    return SomnielTokens(
      accessToken: access,
      refreshToken:
          refresh is String && refresh.isNotEmpty ? refresh : previousRefresh,
      expiresAtMs: now + (expiresIn is num ? expiresIn.toInt() * 1000 : 0),
    );
  }
}

class SomnielProfile {
  const SomnielProfile({this.username, this.email, this.name, this.subject});
  final String? username;
  final String? email;
  final String? name;
  final String? subject;

  String get label {
    if (username != null && username!.isNotEmpty) return '@$username';
    if (email != null && email!.isNotEmpty) return email!;
    if (name != null && name!.isNotEmpty) return name!;
    return 'Somniel account';
  }

  Map<String, Object?> toJson() => {
        'username': username,
        'email': email,
        'name': name,
        'subject': subject,
      };

  static SomnielProfile? tryDecode(String? raw) {
    if (raw == null || raw.isEmpty) return null;
    try {
      final map = jsonDecode(raw);
      if (map is! Map) return null;
      String? pick(String key) {
        final value = map[key];
        return value is String && value.isNotEmpty ? value : null;
      }

      final profile = SomnielProfile(
          username: pick('username'),
          email: pick('email'),
          name: pick('name'),
          subject: pick('subject'));
      return profile.username == null &&
              profile.email == null &&
              profile.name == null &&
              profile.subject == null
          ? null
          : profile;
    } catch (_) {
      return null;
    }
  }

  static SomnielProfile fromUserinfo(Map<String, Object?> map) {
    String? pick(List<String> keys) {
      for (final key in keys) {
        final value = map[key];
        if (value is String && value.isNotEmpty) return value;
      }
      // Supabase may nest provider claims under user_metadata.
      final meta = map['user_metadata'];
      if (meta is Map) {
        for (final key in keys) {
          final value = meta[key];
          if (value is String && value.isNotEmpty) return value;
        }
      }
      return null;
    }

    return SomnielProfile(
      username: pick(['preferred_username', 'user_name', 'username']),
      email: pick(['email']),
      name: pick(['name', 'full_name']),
      subject: pick(['sub', 'id']),
    );
  }
}

typedef SomnielRead = Future<String?> Function(String key);
typedef SomnielWrite = Future<void> Function(String key, String value);
typedef SomnielDelete = Future<void> Function(String key);
typedef SomnielHttp = Future<({int status, String body})> Function(
    String method, Uri uri,
    {Map<String, String>? form, Map<String, String>? headers});

Future<({int status, String body})> _defaultHttp(String method, Uri uri,
    {Map<String, String>? form, Map<String, String>? headers}) async {
  final client = HttpClient();
  try {
    final request = await client.openUrl(method, uri);
    request.headers.set(HttpHeaders.acceptHeader, 'application/json');
    headers?.forEach(request.headers.set);
    if (form != null) {
      request.headers.contentType =
          ContentType('application', 'x-www-form-urlencoded');
      request.write(Uri(queryParameters: form).query);
    }
    final response = await request.close();
    final body = await response.transform(utf8.decoder).join();
    return (status: response.statusCode, body: body);
  } finally {
    client.close();
  }
}

class SomnielLoginService {
  SomnielLoginService(
      {required SomnielRead read,
      required SomnielWrite write,
      required SomnielDelete delete,
      SomnielHttp? http})
      : _read = read,
        _write = write,
        _delete = delete,
        _http = http ?? _defaultHttp;

  final SomnielRead _read;
  final SomnielWrite _write;
  final SomnielDelete _delete;
  final SomnielHttp _http;

  Future<SomnielProfile?> cachedProfile() async =>
      SomnielProfile.tryDecode(await _read(_profileKey));

  Future<bool> get signedIn async =>
      SomnielTokens.tryDecode(await _read(_tokensKey)) != null;

  /// Persists a fresh pending attempt and returns the authorize URL to open
  /// in the external browser.
  Future<Uri> beginSignIn() async {
    final pending = SomnielPending.generate();
    await _write(_pendingKey, jsonEncode(pending.toJson()));
    return pending.authorizeUri;
  }

  Future<bool> launchSignIn() async {
    final uri = await beginSignIn();
    return launchUrl(uri, mode: LaunchMode.externalApplication);
  }

  /// Completes sign-in from the return deep link: validates state, exchanges
  /// the code (PKCE verifier, public client, no secret), stores tokens, and
  /// fetches + caches the profile.
  Future<SomnielProfile> completeSignIn(Uri returnUri) async {
    final pending = SomnielPending.tryDecode(await _read(_pendingKey));
    if (pending == null) {
      throw const FormatException(
          'No sign-in attempt is in progress. Start sign-in again.');
    }
    final code = somnielCodeFromReturn(returnUri, expectedState: pending.state);
    final tokens = await _tokenRequest({
      'grant_type': 'authorization_code',
      'code': code,
      'redirect_uri': somnielRedirectUri,
      'client_id': somnielClientId,
      'code_verifier': pending.verifier,
    });
    await _delete(_pendingKey);
    await _write(_tokensKey, jsonEncode(tokens.toJson()));
    final profile = await fetchProfile(tokens.accessToken);
    await _write(_profileKey, jsonEncode(profile.toJson()));
    return profile;
  }

  Future<SomnielTokens> _tokenRequest(Map<String, String> form,
      {String? previousRefresh}) async {
    final result =
        await _http('POST', Uri.parse(somnielTokenEndpoint), form: form);
    Map<String, Object?> map;
    try {
      final decoded = jsonDecode(result.body);
      map = decoded is Map
          ? decoded.map((k, v) => MapEntry(k.toString(), v))
          : <String, Object?>{};
    } catch (_) {
      map = <String, Object?>{};
    }
    if (result.status < 200 || result.status >= 300) {
      final detail = map['error_description'] ?? map['error'];
      throw FormatException(detail is String && detail.isNotEmpty
          ? 'Somniel sign-in failed: $detail'
          : 'Somniel sign-in failed (HTTP ${result.status}).');
    }
    return SomnielTokens.fromTokenResponse(map,
        previousRefresh: previousRefresh);
  }

  /// Returns a usable access token, refreshing (and persisting rotation)
  /// when expired. Returns null when signed out or refresh fails, clearing
  /// stored tokens in the latter case.
  Future<String?> validAccessToken() async {
    final tokens = SomnielTokens.tryDecode(await _read(_tokensKey));
    if (tokens == null) return null;
    if (!tokens.expired) return tokens.accessToken;
    final refresh = tokens.refreshToken;
    if (refresh == null) {
      await signOut();
      return null;
    }
    try {
      final next = await _tokenRequest({
        'grant_type': 'refresh_token',
        'refresh_token': refresh,
        'client_id': somnielClientId,
      }, previousRefresh: refresh);
      await _write(_tokensKey, jsonEncode(next.toJson()));
      return next.accessToken;
    } catch (_) {
      await signOut();
      return null;
    }
  }

  Future<SomnielProfile> fetchProfile(String accessToken) async {
    final result = await _http('GET', Uri.parse(somnielUserinfoEndpoint),
        headers: {'Authorization': 'Bearer $accessToken'});
    if (result.status < 200 || result.status >= 300) {
      throw FormatException(
          'Could not load the Somniel profile (HTTP ${result.status}).');
    }
    final decoded = jsonDecode(result.body);
    if (decoded is! Map) {
      throw const FormatException('Somniel profile response was not an object.');
    }
    return SomnielProfile.fromUserinfo(
        decoded.map((k, v) => MapEntry(k.toString(), v)));
  }

  /// Refreshes the cached profile from userinfo when signed in.
  Future<SomnielProfile?> refreshProfile() async {
    final token = await validAccessToken();
    if (token == null) return null;
    final profile = await fetchProfile(token);
    await _write(_profileKey, jsonEncode(profile.toJson()));
    return profile;
  }

  Future<void> signOut() async {
    await _delete(_pendingKey);
    await _delete(_tokensKey);
    await _delete(_profileKey);
  }
}

/// Deep-link return channel, implemented natively in
/// tool/android/MainActivity.kt and tool/ios/AppDelegate.swift (+
/// SceneDelegate.swift) so no extra dependency is needed.
class SomnielDeepLinks {
  static const _channel = MethodChannel('mnemosyne/somniel-login');

  /// Registers [onLink] for links delivered while the app is running.
  static void listen(void Function(Uri uri) onLink) {
    _channel.setMethodCallHandler((call) async {
      if (call.method == 'link' && call.arguments is String) {
        final uri = Uri.tryParse(call.arguments as String);
        if (uri != null && isSomnielReturnUri(uri)) onLink(uri);
      }
      return null;
    });
  }

  /// The link that cold-started the app, if any.
  static Future<Uri?> initialLink() async {
    try {
      final raw = await _channel.invokeMethod<String>('initialLink');
      if (raw == null) return null;
      final uri = Uri.tryParse(raw);
      return uri != null && isSomnielReturnUri(uri) ? uri : null;
    } on MissingPluginException {
      return null;
    } on PlatformException {
      return null;
    }
  }
}
