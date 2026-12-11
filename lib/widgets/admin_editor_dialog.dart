import 'package:flutter/material.dart';

/// Keeps editor controllers alive until the dialog's exit animation finishes.
/// Navigator.push resolves when the route is popped, before its overlay and
/// TextFields are necessarily unmounted.
Future<T?> showAdminEditorDialog<T>({
  required BuildContext context,
  required List<TextEditingController> controllers,
  required WidgetBuilder builder,
}) async {
  final navigator = Navigator.of(context, rootNavigator: true);
  final route = DialogRoute<T>(
    context: context,
    builder: builder,
    barrierDismissible: false,
    themes: InheritedTheme.capture(from: context, to: navigator.context),
  );
  try {
    final result = await navigator.push(route);
    await route.completed;
    return result;
  } finally {
    for (final controller in controllers) {
      controller.dispose();
    }
  }
}
