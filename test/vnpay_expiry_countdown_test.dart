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
}
