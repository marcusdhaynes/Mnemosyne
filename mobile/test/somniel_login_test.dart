import 'dart:convert';
import 'dart:math';

import 'package:flutter_test/flutter_test.dart';
import 'package:iris/somniel_login.dart';

void main() {
  test('PKCE challenge is S256 of the verifier (RFC 7636 vector)', () {
    expect(
        SomnielPkce.challengeFor(
            'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'),
        'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuG3stw-cM');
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

}
