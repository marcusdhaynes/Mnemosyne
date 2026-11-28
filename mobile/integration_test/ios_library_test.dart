import 'package:flutter/material.dart';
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
      await createAlbum(tester, 'ios first album');
      await createAlbum(tester, 'ios second album');
      expect(tester.takeException(), isNull);
    }, timeout: const Timeout(Duration(minutes: 5)));
}
