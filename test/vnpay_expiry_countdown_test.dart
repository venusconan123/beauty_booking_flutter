import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:men_hair_booking/widgets/vnpay_expiry_countdown.dart';

void main() {
  testWidgets('shows a live three-minute countdown and updates each second', (
    tester,
  ) async {
    DateTime now = DateTime.utc(2030, 1, 1, 12);

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: VnpayExpiryCountdown(
            expiresAt: now.add(const Duration(minutes: 3)),
            clock: () => now,
          ),
        ),
      ),
    );

    expect(find.text('03:00'), findsOneWidget);
    expect(find.text('Thời gian còn lại để thanh toán'), findsOneWidget);

    now = now.add(const Duration(seconds: 1));
    await tester.pump(const Duration(seconds: 1));

    expect(find.text('02:59'), findsOneWidget);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('shows an expired state at zero and never a negative countdown', (
    tester,
  ) async {
    final DateTime now = DateTime.utc(2030, 1, 1, 12);

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: VnpayExpiryCountdown(
            expiresAt: now,
            clock: () => now,
          ),
        ),
      ),
    );

    expect(find.text('00:00'), findsOneWidget);
    expect(find.text('Đã hết thời gian thanh toán'), findsOneWidget);
    expect(
      find.text('Hệ thống đang tự động hủy lịch và giải phóng khung giờ.'),
      findsOneWidget,
    );

    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('reopening the screen retains the original expiry and reports expiry once', (
    tester,
  ) async {
    DateTime now = DateTime.utc(2030, 1, 1, 12);
    final expiry = now.add(const Duration(minutes: 3));
    final changes = <bool>[];

    Widget screen() => MaterialApp(
      home: Scaffold(
        body: VnpayExpiryCountdown(
          expiresAt: expiry,
          clock: () => now,
          onExpiredChanged: changes.add,
        ),
      ),
    );

    await tester.pumpWidget(screen());
    expect(find.text('03:00'), findsOneWidget);
    await tester.pumpWidget(const SizedBox.shrink());

    now = now.add(const Duration(minutes: 2, seconds: 15));
    await tester.pumpWidget(screen());
    expect(find.text('00:45'), findsOneWidget);
    expect(changes, isEmpty);

    now = expiry;
    await tester.pump(const Duration(seconds: 1));
    expect(find.text('00:00'), findsOneWidget);
    expect(changes, [true]);

    now = now.add(const Duration(seconds: 2));
    await tester.pump(const Duration(seconds: 1));
    expect(changes, [true]);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
