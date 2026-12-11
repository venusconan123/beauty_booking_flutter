import 'package:cloud_firestore/cloud_firestore.dart';

enum BookingHistorySection { paymentPending, waiting, inService, completed, cancelled }

class BookingHistoryLayout {
  static String status(Map<String, dynamic> data) {
    final raw = data['status']?.toString() ?? 'pending';
    final payment = data['payment'];
    return raw == 'pending' &&
            payment is Map &&
            (payment['status'] == 'paid' || payment['choice'] == 'pay_later')
        ? 'confirmed'
        : raw;
  }

  static bool canEditServices(Map<String, dynamic> data, DateTime now) {
    final raw = data['status'];
    final payment = data['payment'];
    final time = data['appointmentAt'];
    return (raw == 'pending' || raw == 'confirmed') &&
        payment is Map &&
        payment['status'] == 'unpaid' &&
        time is Timestamp &&
        time.toDate().isAfter(now);
  }

  static BookingHistorySection initialSection(
    Iterable<Map<String, dynamic>> bookings,
  ) => bookings.any((data) => belongs(data, BookingHistorySection.paymentPending))
      ? BookingHistorySection.paymentPending
      : BookingHistorySection.waiting;

  static bool belongs(
    Map<String, dynamic> data,
    BookingHistorySection section,
  ) => switch (section) {
    BookingHistorySection.paymentPending => status(data) == 'pending',
    BookingHistorySection.waiting => status(data) == 'confirmed',
    BookingHistorySection.inService => status(data) == 'in_service',
    BookingHistorySection.completed => status(data) == 'completed',
    BookingHistorySection.cancelled => status(data) == 'cancelled',
  };

  static DateTime vietnamTime(DateTime time) =>
      time.toUtc().add(const Duration(hours: 7));
  static String? registrationDayKey(Map<String, dynamic> data) {
    final createdAt = data['createdAt'];
    return createdAt is Timestamp
        ? vietnamTime(createdAt.toDate()).toIso8601String().substring(0, 10)
        : null;
  }

  static int compare(Map<String, dynamic> a, Map<String, dynamic> b) {
    final registered = _newestFirst(a['createdAt'], b['createdAt']);
    if (registered != 0) return registered;
    return _newestFirst(a['appointmentAt'], b['appointmentAt']);
  }

  static int _newestFirst(Object? first, Object? second) {
    if (first is! Timestamp) return second is Timestamp ? 1 : 0;
    if (second is! Timestamp) return -1;
    return second.compareTo(first);
  }

  static String dayLabel(String? key, DateTime now) {
    if (key == null) return 'Chưa rõ ngày đặt';
    final today = vietnamTime(now);
    final date = DateTime.utc(today.year, today.month, today.day);
    String keyOf(DateTime value) => value.toIso8601String().substring(0, 10);
    final prefix = key == keyOf(date)
        ? 'Hôm nay · '
        : key == keyOf(date.add(const Duration(days: 1)))
        ? 'Ngày mai · '
        : key == keyOf(date.subtract(const Duration(days: 1)))
        ? 'Hôm qua · '
        : '';
    return '$prefix${key.split('-').reversed.join('/')}';
  }
}
