import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:men_hair_booking/widgets/admin_editor_dialog.dart';

class _TrackingController extends TextEditingController {
  bool disposed = false;

  @override
  void dispose() {
    disposed = true;
    super.dispose();
  }
}

void main() {
  for (final save in [true, false]) {
    testWidgets('editor controllers survive exit animation (save: $save)',
        (tester) async {
      final controller = _TrackingController();
      bool? result;
      var returned = false;
      await tester.pumpWidget(MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (context) => TextButton(
              onPressed: () async {
                result = await showAdminEditorDialog<bool>(
                  context: context,
                  controllers: [controller],
                  builder: (dialogContext) => AlertDialog(
                    content: TextField(controller: controller),
                    actions: [
                      TextButton(
                        onPressed: () => Navigator.pop(dialogContext, save),
                        child: const Text('Close'),
                      ),
                    ],
                  ),
                );
                returned = true;
              },
              child: const Text('Open'),
            ),
          ),
        ),
      ));
      await tester.tap(find.text('Open'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField), 'test');
      await tester.tap(find.text('Close'));
      await tester.pump();
      expect(controller.disposed, isFalse);
      expect(returned, isFalse);
      await tester.pumpAndSettle();
      expect(result, save);
      expect(controller.disposed, isTrue);
      expect(returned, isTrue);
      expect(tester.takeException(), isNull);
    });
  }
}
