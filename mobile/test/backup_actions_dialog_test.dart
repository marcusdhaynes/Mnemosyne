import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:iris/backup_actions_dialog.dart';

void main() {
  for (final viewport in const [Size(320, 640), Size(320, 480)]) {
    testWidgets('Encrypted restore and bottom action are tappable at $viewport',
        (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = viewport;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      String? selected;
      await tester.pumpWidget(MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (context) => TextButton(
              onPressed: () async {
                selected = await showDialog<String>(
                  context: context,
                  builder: (_) => const BackupActionsDialog(),
                );
              },
              child: const Text('Open backup actions'),
            ),
          ),
        ),
      ));
      for (final (label, expected) in const [
        ('Restore encrypted backup', 'decrypt'),
        ('Rebuild missing previews', 'previews'),
        ('Close', null),
      ]) {
        await tester.tap(find.text('Open backup actions'));
        await tester.pumpAndSettle();
        final action = find.text(label);
        await tester.ensureVisible(action);
        await tester.pumpAndSettle();
        expect(action.hitTestable(), findsOneWidget);
        await tester.tap(action);
        await tester.pumpAndSettle();
        expect(selected, expected);
        expect(tester.takeException(), isNull);
      }
    });
  }
}
