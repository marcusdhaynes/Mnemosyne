import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import '../lib/main.dart' as app;

Future<void> untilVisible(WidgetTester tester, Finder finder) async {
  for (var i = 0; i < 120; i++) {
    await tester.pump(const Duration(milliseconds: 250));
    if (finder.hitTestable().evaluate().isNotEmpty) return;
  }
  fail('Timed out waiting for $finder');
}

Future<void> createAlbum(WidgetTester tester, String name) async {
  final tools = find.byTooltip('Library tools');
  await untilVisible(tester, tools);
  await tester.tap(tools);
  await tester.pumpAndSettle();
  final option = find.text('New album');
  await untilVisible(tester, option);
  await tester.tap(option);
  await tester.pumpAndSettle();
  final field = find.descendant(
    of: find.byType(AlertDialog), matching: find.byType(TextField));
  await untilVisible(tester, field);
  await tester.enterText(field, name);
  await tester.pump();
  final create = find.widgetWithText(FilledButton, 'Create');
  await untilVisible(tester, create);
  await tester.tap(create);
  await tester.pumpAndSettle();
  expect(find.byType(AlertDialog), findsNothing);
  // Scroll the actual horizontal album strip to the newly created chip.
  final strip = find.byWidgetPredicate((w) =>
    w is ListView && w.scrollDirection == Axis.horizontal);
  expect(strip, findsOneWidget);
  for (var i = 0; i < 50; i++) {
    if (find.widgetWithText(ChoiceChip, name).hitTestable().evaluate().isNotEmpty) {
      return;
    }
    await tester.drag(strip, const Offset(-240, 0));
    await tester.pumpAndSettle();
  }
  fail('Album was not exposed by the actual library UI: $name');
}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  testWidgets('iOS real library album creation and visible persistence fixture',
    (tester) async {
      app.main();
      await untilVisible(tester, find.text('Library ready'));
      // Fresh CI simulator only: never contact the live relay or upload photos.
      final tools = find.byTooltip('Library tools');
      await untilVisible(tester, tools);
      await tester.tap(tools);
      await tester.pumpAndSettle();
      final backupTools = find.text('Backup and recovery');
      await untilVisible(tester, backupTools);
      await tester.tap(backupTools);
      await tester.pumpAndSettle();
      final backup = find.text('Google Drive backup');
      await untilVisible(tester, backup);
      await tester.tap(backup);
      await tester.pumpAndSettle();
      final connect = find.widgetWithText(FilledButton, 'Connect and back up');
      await untilVisible(tester, connect);
      await tester.tap(find.widgetWithText(TextButton, 'Close'));
      await tester.pumpAndSettle();
      await tester.runAsync(() async {
        const store = MethodChannel('mnemosyne/owner-drive');
        expect(await store.invokeMethod<String>('read'), isNull);
        await expectLater(store.invokeMethod<void>('save', 'invalid'), throwsA(isA<PlatformException>()));
        final fixture = List.filled(43, 'Z').join();
        await store.invokeMethod<void>('save', fixture);
        expect(await store.invokeMethod<String>('read'), fixture);
        final replacement = List.filled(43, 'Y').join();
        await store.invokeMethod<void>('save', replacement);
        expect(await store.invokeMethod<String>('read'), replacement);
      });
      debugPrint('PASS iPhone Drive settings and device-only Keychain round trip (synthetic; no network)');
      await createAlbum(tester, 'ios first album');
      await createAlbum(tester, 'ios second album');
      expect(tester.takeException(), isNull);
    }, timeout: const Timeout(Duration(minutes: 5)));
}
