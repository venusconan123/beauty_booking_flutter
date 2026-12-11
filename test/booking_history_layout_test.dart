import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:men_hair_booking/models/booking_history_layout.dart';

Map<String, dynamic> booking(String status, [String? instant]) => {
  'status': status,
  if (instant != null)
    'appointmentAt': Timestamp.fromDate(DateTime.parse(instant)),
};

void main() {
  test('opens payment pending first only when unpaid reservations exist', () {
    final pending = <String, dynamic>{
      'status': 'pending',
      'payment': {'choice': 'pay_now', 'status': 'pending'},
    };
    final confirmed = <String, dynamic>{
      'status': 'confirmed',
      'payment': {'choice': 'pay_later', 'status': 'unpaid'},
    };
    final cancelled = <String, dynamic>{
      ...pending, 'status': 'cancelled',
    };
    expect(BookingHistoryLayout.initialSection([confirmed, pending]),
      BookingHistorySection.paymentPending);
    expect(BookingHistoryLayout.initialSection([confirmed, cancelled]),
      BookingHistorySection.waiting);
    expect(BookingHistoryLayout.initialSection([]), BookingHistorySection.waiting);
  });

  final now = DateTime.parse('2026-11-20T02:00:00Z');
  test(
    'payment pending, waiting, serving, completed and cancelled are disjoint',
    () {
      final rows = [
        booking('pending'),
        booking('confirmed'),
        booking('in_service'),
        booking('completed'),
        booking('cancelled'),
        {
          ...booking('pending'),
          'payment': {'status': 'paid'},
        },
        {
          ...booking('cancelled'),
          'payment': {'status': 'paid'},
        },
      ];
      for (final row in rows) {
        expect(
          BookingHistorySection.values
              .where((s) => BookingHistoryLayout.belongs(row, s))
              .length,
          1,
        );
      }
      expect(
        rows.where((r) => BookingHistoryLayout.belongs(
          r, BookingHistorySection.paymentPending,
        )).length,
        1,
      );
      expect(
        rows.where((r) => BookingHistoryLayout.belongs(
          r, BookingHistorySection.waiting,
        )).length,
        2,
      );
      expect(BookingHistoryLayout.status(rows.last), 'cancelled');
      expect(
        BookingHistoryLayout.belongs(
          booking('in_service'),
          BookingHistorySection.waiting,
        ),
        isFalse,
      );
      expect(
        BookingHistoryLayout.belongs({
          ...booking('pending'),
          'payment': {'choice': 'pay_now', 'status': 'pending'},
        }, BookingHistorySection.paymentPending),
        isTrue,
      );
      expect(
        BookingHistoryLayout.belongs({
          ...booking('pending'),
          'payment': {'choice': 'pay_later', 'status': 'unpaid'},
        }, BookingHistorySection.waiting),
        isTrue,
      );
    },
  );

  test(
    'service editing is available for future unpaid bookings with vouchers',
    () {
      final future = booking('confirmed', '2026-11-20T04:00:00Z');
      expect(
        BookingHistoryLayout.canEditServices({
          ...future,
          'payment': {'status': 'unpaid'},
          'voucherIds': ['visit-10'],
        }, now),
        isTrue,
      );
      for (final state in ['paid', 'pending']) {
        expect(
          BookingHistoryLayout.canEditServices({
            ...future,
            'payment': {'status': state},
          }, now),
          isFalse,
        );
      }
      for (final state in ['in_service', 'completed', 'cancelled']) {
        expect(
          BookingHistoryLayout.canEditServices({
            ...future,
            'status': state,
            'payment': {'status': 'unpaid'},
          }, now),
          isFalse,
        );
      }
      expect(
        BookingHistoryLayout.canEditServices({
          ...future,
          'payment': {'status': 'unpaid'},
          'appointmentAt': Timestamp.fromDate(now),
        }, now),
        isFalse,
      );
    },
  );

  test('registration day uses the creation timestamp in Vietnam time', () {
    final row = {
      ...booking('confirmed', '2026-11-27T13:30:00+07:00'),
      'createdAt': Timestamp.fromDate(DateTime.parse('2026-11-19T18:30:00Z')),
    };
    expect(BookingHistoryLayout.registrationDayKey(row), '2026-11-20');
    expect(
      BookingHistoryLayout.dayLabel('2026-11-20', now),
      'Hôm nay · 20/11/2026',
    );
    expect(BookingHistoryLayout.dayLabel(null, now), 'Chưa rõ ngày đặt');
  });

  test('a later registration is first even with an earlier appointment', () {
    final earlier = {
      ...booking('confirmed', '2026-11-27T13:30:00+07:00'),
      'createdAt': Timestamp.fromDate(DateTime.parse('2026-11-20T00:00:00Z')),
    };
    final later = {
      ...booking('confirmed', '2026-11-27T13:30:00+07:00'),
      'createdAt': Timestamp.fromDate(DateTime.parse('2026-11-20T01:00:00Z')),
    };
    final newest = {
      ...booking('confirmed', '2026-11-26T08:00:00+07:00'),
      'createdAt': Timestamp.fromDate(DateTime.parse('2026-11-21T01:00:00Z')),
    };
    final rows = [earlier, later, newest]..sort(BookingHistoryLayout.compare);
    expect(rows, [newest, later, earlier]);
    expect(rows.map(BookingHistoryLayout.registrationDayKey), [
      '2026-11-21',
      '2026-11-20',
      '2026-11-20',
    ]);
  });

  test('legacy rows without creation timestamps follow dated rows', () {
    final old = booking('completed', '2026-11-20T08:00:00+07:00');
    final dated = {
      ...booking('completed'),
      'createdAt': Timestamp.fromDate(DateTime.parse('2026-11-18T00:00:00Z')),
    };
    final rows = [old, booking('completed'), dated]
      ..sort(BookingHistoryLayout.compare);
    expect(rows, [dated, old, booking('completed')]);
    expect(rows.map(BookingHistoryLayout.registrationDayKey), [
      '2026-11-18',
      null,
      null,
    ]);
  });
}
