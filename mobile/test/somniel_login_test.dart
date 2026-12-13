import 'dart:convert';
import 'dart:math';

import 'package:flutter_test/flutter_test.dart';
import 'package:iris/somniel_login.dart';

void main() {
  test('PKCE challenge is S256 of the verifier (RFC 7636 vector)', () {
    expect(
        SomnielPkce.challengeFor(
            'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'),
        'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
    final pair = SomnielPkce.generate(Random(7));
    expect(pair.verifier.length, inInclusiveRange(43, 128));
    expect(pair.verifier, matches(RegExp(r'^[A-Za-z0-9_-]+$')));
    expect(pair.challenge, SomnielPkce.challengeFor(pair.verifier));
  });

  test('authorize URI carries public client, PKCE, state and nonce', () {
    final pending =
        SomnielPending(verifier: 'v' * 50, state: 'st', nonce: 'no');
    final uri = pending.authorizeUri;
    expect(uri.toString(), startsWith(somnielAuthorizeEndpoint));
    expect(uri.queryParameters['client_id'], somnielClientId);
    expect(uri.queryParameters['redirect_uri'], somnielRedirectUri);
    expect(uri.queryParameters['response_type'], 'code');
    expect(uri.queryParameters['scope'], somnielScopes);
    expect(uri.queryParameters['state'], 'st');
    expect(uri.queryParameters['nonce'], 'no');
    expect(uri.queryParameters['code_challenge_method'], 'S256');
    expect(uri.queryParameters['code_challenge'],
        SomnielPkce.challengeFor('v' * 50));
    expect(uri.queryParameters.containsKey('client_secret'), false);
  });

  test('return link parsing validates target, state, error and code', () {
    final ok = Uri.parse('$somnielRedirectUri?code=abc&state=st');
    expect(somnielCodeFromReturn(ok, expectedState: 'st'), 'abc');
    expect(
        () => somnielCodeFromReturn(ok, expectedState: 'other'),
        throwsFormatException);
    expect(
        () => somnielCodeFromReturn(
            Uri.parse('com.somniel.mnemosyne://auth/other?code=abc&state=st'),
            expectedState: 'st'),
        throwsFormatException);
    expect(
        () => somnielCodeFromReturn(
            Uri.parse(
                '$somnielRedirectUri?error=access_denied&state=st'),
            expectedState: 'st'),
        throwsFormatException);
    expect(
        () => somnielCodeFromReturn(
            Uri.parse('$somnielRedirectUri?state=st'),
            expectedState: 'st'),
        throwsFormatException);
    expect(isSomnielReturnUri(ok), true);
    expect(isSomnielReturnUri(Uri.parse('https://example.com/')), false);
  });

  test('pending, tokens and profile round-trip through storage JSON', () {
    final pending = SomnielPending.generate(Random(3));
    final decoded = SomnielPending.tryDecode(jsonEncode(pending.toJson()));
    expect(decoded?.verifier, pending.verifier);
    expect(decoded?.state, pending.state);
    expect(SomnielPending.tryDecode('not json'), null);
    expect(SomnielPending.tryDecode(null), null);

    final tokens = SomnielTokens.fromTokenResponse(
        {'access_token': 'at', 'refresh_token': 'rt', 'expires_in': 3600},
        nowMs: 1000);
    expect(tokens.expiresAtMs, 1000 + 3600000);
    final kept = SomnielTokens.fromTokenResponse({'access_token': 'at2'},
        previousRefresh: 'rt', nowMs: 0);
    expect(kept.refreshToken, 'rt');
    expect(SomnielTokens.tryDecode(jsonEncode(tokens.toJson()))?.accessToken,
        'at');
    expect(() => SomnielTokens.fromTokenResponse({}), throwsFormatException);

    final profile = SomnielProfile.fromUserinfo({
      'sub': '123',
      'email': 'marcus@example.com',
      'preferred_username': 'marcusdhaynes',
    });
    expect(profile.label, '@marcusdhaynes');
    expect(
        SomnielProfile.tryDecode(jsonEncode(profile.toJson()))?.email,
        'marcus@example.com');
    expect(
        SomnielProfile.fromUserinfo({
          'user_metadata': {'user_name': 'nested'}
        }).label,
        '@nested');
  });

  test('service exchanges code, stores tokens/profile, refreshes, signs out',
      () async {
    final store = <String, String>{};
    final calls = <String>[];
    Future<({int status, String body})> fakeHttp(String method, Uri uri,
        {Map<String, String>? form, Map<String, String>? headers}) async {
      calls.add('$method $uri ${form ?? headers}');
      if (uri.toString() == somnielTokenEndpoint &&
          form?['grant_type'] == 'authorization_code') {
        expect(form?['client_id'], somnielClientId);
        expect(form?['redirect_uri'], somnielRedirectUri);
        expect(form?['code'], 'the-code');
        expect(form?['code_verifier'], isNotEmpty);
        expect(form?.containsKey('client_secret'), false);
        return (
          status: 200,
          body: jsonEncode({
            'access_token': 'at-1',
            'refresh_token': 'rt-1',
            'expires_in': -10,
          })
        );
      }
      if (uri.toString() == somnielTokenEndpoint &&
          form?['grant_type'] == 'refresh_token') {
        expect(form?['refresh_token'], 'rt-1');
        return (
          status: 200,
          body: jsonEncode({
            'access_token': 'at-2',
            'refresh_token': 'rt-2',
            'expires_in': 3600,
          })
        );
      }
      if (uri.toString() == somnielUserinfoEndpoint) {
        expect(headers?['Authorization'], startsWith('Bearer at-'));
        return (
          status: 200,
          body: jsonEncode({
            'sub': '1',
            'email': 'marcus@example.com',
            'preferred_username': 'marcusdhaynes',
          })
        );
      }
      return (status: 404, body: '{}');
    }

    final service = SomnielLoginService(
      read: (key) async => store[key],
      write: (key, value) async => store[key] = value,
      delete: (key) async => store.remove(key),
      http: fakeHttp,
    );

    final authorize = await service.beginSignIn();
    final state = authorize.queryParameters['state']!;
    final profile = await service.completeSignIn(
        Uri.parse('$somnielRedirectUri?code=the-code&state=$state'));
    expect(profile.label, '@marcusdhaynes');
    expect(await service.signedIn, true);
    expect((await service.cachedProfile())?.email, 'marcus@example.com');
    // First token was already expired, so this must refresh and rotate.
    expect(await service.validAccessToken(), 'at-2');
    expect(await service.validAccessToken(), 'at-2');
    expect(calls.where((c) => c.contains('refresh_token')).length, 1);

    await service.signOut();
    expect(await service.signedIn, false);
    expect(await service.cachedProfile(), null);
    expect(store, isEmpty);
  });

  test('completeSignIn without a pending attempt fails cleanly', () async {
    final service = SomnielLoginService(
      read: (_) async => null,
      write: (_, __) async {},
      delete: (_) async {},
      http: (_, __, {form, headers}) async => (status: 500, body: '{}'),
    );
    await expectLater(
        service.completeSignIn(
            Uri.parse('$somnielRedirectUri?code=x&state=y')),
        throwsFormatException);
  });
}
