import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';

import '../models/loyalty_settings.dart';
import '../models/voucher.dart';
import '../services/inbox_read_service.dart';

class NotificationScreen extends StatefulWidget {
  const NotificationScreen({super.key});
  @override
  State<NotificationScreen> createState() => _NotificationScreenState();
}

class _NotificationScreenState extends State<NotificationScreen>
    with SingleTickerProviderStateMixin, WidgetsBindingObserver {
  late final TabController _tabs;
  String? _acknowledged;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _tabs = TabController(length: 2, vsync: this)..addListener(_tabChanged);
  }

  void _tabChanged() {
    if (mounted) setState(() {});
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && mounted) setState(() {});
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _tabs.removeListener(_tabChanged);
    _tabs.dispose();
    super.dispose();
  }

  void _markVisible(String uid, Timestamp? announcements, Timestamp? personal) {
    final signature = '$uid/$announcements/$personal';
    if (_acknowledged == signature ||
        (announcements == null && personal == null)) {
      return;
    }
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      if (!mounted ||
          _tabs.index != 0 ||
          ModalRoute.of(context)?.isCurrent != true ||
          WidgetsBinding.instance.lifecycleState != AppLifecycleState.resumed ||
          _acknowledged == signature) {
        return;
      }
      _acknowledged = signature;
      try {
        await InboxReadService(uid).markNotificationsRead(
          announcements: announcements,
          personal: personal,
        );
      } catch (_) {
        if (_acknowledged == signature) _acknowledged = null;
      }
    });
  }

  static const _ink = Color(0xFF08111E);
  static const _surface = Color(0xF2121B28);
  static const _gold = Color(0xFFF6C768);
  static const _muted = Color(0xFFB8C0CC);

  String _formatPrice(int price) {
    final value = price.toString();
    final result = StringBuffer();
    for (var index = 0; index < value.length; index++) {
      if (index > 0 && (value.length - index) % 3 == 0) result.write('.');
      result.write(value[index]);
    }
    return '$resultđ';
  }

  DateTime _dateOf(Map<String, dynamic> data) =>
      (data['createdAt'] as Timestamp?)?.toDate() ??
      DateTime.fromMillisecondsSinceEpoch(0);

  String _relativeTime(DateTime date) {
    final difference = DateTime.now().difference(date);
    if (difference.inMinutes < 1) return 'Vừa xong';
    if (difference.inMinutes < 60) return '${difference.inMinutes} phút trước';
    if (difference.inHours < 24) return '${difference.inHours} giờ trước';
    if (difference.inDays < 7) return '${difference.inDays} ngày trước';
    return '${date.day.toString().padLeft(2, '0')}/'
        '${date.month.toString().padLeft(2, '0')}/${date.year}';
  }

  String _notificationSalonName(Map<String, dynamic> data) {
    final direct = data['salonName']?.toString().trim();
    if (direct != null && direct.isNotEmpty) return direct;
    final raw = data['message']?.toString() ?? '';
    final match = RegExp(
      r'^Trạng thái lịch hẹn tại (.*?):\\s*(?:pending|confirmed|in_service|completed|cancelled)\\.?

  @override
  Widget build(BuildContext context) {
    final user = FirebaseAuth.instance.currentUser;
    if (user == null) {
      return const Scaffold(
        backgroundColor: _ink,
        body: Center(
          child: Text(
            'Bạn cần đăng nhập để xem thông báo.',
            style: TextStyle(color: Colors.white),
          ),
        ),
      );
    }

    return DefaultTabController(
      length: 2,
      child: Scaffold(
        backgroundColor: _ink,
        appBar: AppBar(
          backgroundColor: const Color(0xFF0B1420),
          foregroundColor: Colors.white,
          title: const Text(
            'Thông báo & ưu đãi',
            style: TextStyle(fontWeight: FontWeight.w800),
          ),
          bottom: TabBar(
            controller: _tabs,
            indicatorColor: _gold,
            labelColor: _gold,
            unselectedLabelColor: _muted,
            tabs: [
              Tab(icon: Icon(Icons.notifications_rounded), text: 'Thông báo'),
              Tab(
                icon: Icon(Icons.confirmation_number_rounded),
                text: 'Voucher',
              ),
            ],
          ),
        ),
        body: Stack(
          fit: StackFit.expand,
          children: [
            Image.asset(
              'assets/images/login_barbershop_background.jpg',
              fit: BoxFit.cover,
            ),
            const ColoredBox(color: Color(0xED08111E)),
            TabBarView(
              controller: _tabs,
              children: [_buildNotices(user.uid), _buildVouchers(user.uid)],
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildNotices(String userId) {
    return StreamBuilder<QuerySnapshot<Map<String, dynamic>>>(
      stream: FirebaseFirestore.instance
          .collection('announcements')
          .snapshots(),
      builder: (context, announcementSnapshot) {
        return StreamBuilder<QuerySnapshot<Map<String, dynamic>>>(
          stream: FirebaseFirestore.instance
              .collection('users')
              .doc(userId)
              .collection('notifications')
              .snapshots(),
          builder: (context, personalSnapshot) {
            if (announcementSnapshot.connectionState ==
                    ConnectionState.waiting ||
                personalSnapshot.connectionState == ConnectionState.waiting) {
              return const Center(
                child: CircularProgressIndicator(color: _gold),
              );
            }
            final notices = <Map<String, dynamic>>[
              ...?announcementSnapshot.data?.docs.map((doc) => doc.data()),
              ...?personalSnapshot.data?.docs.map((doc) => doc.data()),
            ]..sort((a, b) => _dateOf(b).compareTo(_dateOf(a)));
            if (!announcementSnapshot.hasError && !personalSnapshot.hasError) {
              _markVisible(
                userId,
                InboxReadService.latest(
                  announcementSnapshot.data?.docs.map((d) => d.data()) ?? [],
                ),
                InboxReadService.latest(
                  personalSnapshot.data?.docs.map((d) => d.data()) ?? [],
                ),
              );
            }
            if (notices.isEmpty) {
              return _empty(
                Icons.notifications_none_rounded,
                'Chưa có thông báo',
                'Ưu đãi và cập nhật lịch hẹn sẽ xuất hiện tại đây.',
              );
            }
            return _centeredList(notices.length, (context, index) {
              final data = notices[index];
              final appearance = _appearance(
                data['type']?.toString() ?? 'general',
              );
              final salonName = _notificationSalonName(data);
              return _card(
                borderColor: appearance.$2,
                icon: appearance.$1,
                iconColor: appearance.$2,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      _notificationTitle(data),
                      style: const TextStyle(
                        color: Colors.white,
                        fontSize: 16,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    if (salonName.isNotEmpty) ...[
                      const SizedBox(height: 4),
                      Text(
                        salonName,
                        style: TextStyle(
                          color: appearance.$2,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ],
                    const SizedBox(height: 7),
                    Text(
                      _notificationMessage(data),
                      style: const TextStyle(color: _muted, height: 1.45),
                    ),
                    const SizedBox(height: 9),
                    Text(
                      _relativeTime(_dateOf(data)),
                      style: const TextStyle(
                        color: Color(0xFF8792A2),
                        fontSize: 12,
                      ),
                    ),
                  ],
                ),
              );
            });
          },
        );
      },
    );
  }

  Widget _buildVouchers(String userId) {
    return StreamBuilder<QuerySnapshot<Map<String, dynamic>>>(
      stream: FirebaseFirestore.instance
          .collection('users')
          .doc(userId)
          .collection('vouchers')
          .snapshots(),
      builder: (context, personalSnapshot) {
        if (personalSnapshot.connectionState == ConnectionState.waiting) {
          return const Center(child: CircularProgressIndicator(color: _gold));
        }
        final vouchers = <Voucher>[
          ...?personalSnapshot.data?.docs.map(
            (doc) => Voucher.fromDocument(doc, isPersonal: true),
          ),
        ]..sort((a, b) => b.discountPercent.compareTo(a.discountPercent));
        if (vouchers.isEmpty) {
          return Column(
            children: [
              _loyaltyProgress(userId),
              Expanded(
                child: _empty(
                  Icons.confirmation_number_outlined,
                  'Chưa có voucher tích lũy',
                  'Hoàn thành điều kiện tích lũy để nhận voucher cho lần đặt lịch tiếp theo.',
                ),
              ),
            ],
          );
        }
        return _centeredList(
          vouchers.length,
          (context, index) => _voucherCard(vouchers[index]),
          header: _loyaltyProgress(userId),
        );
      },
    );
  }

  Widget _voucherCard(Voucher voucher) {
    final expired =
        voucher.expiresAt != null &&
        !voucher.expiresAt!.isAfter(DateTime.now());
    final alreadyUsed = voucher.isUsed;
    final unavailable = alreadyUsed || !voucher.isActive || expired;
    final status = alreadyUsed
        ? 'Đã dùng'
        : expired
        ? 'Hết hạn'
        : voucher.isActive
        ? 'Có thể dùng'
        : 'Tạm dừng';
    return Opacity(
      opacity: unavailable ? .55 : 1,
      child: _card(
        borderColor: unavailable ? _muted : _gold,
        icon: Icons.confirmation_number_rounded,
        iconColor: unavailable ? _muted : _gold,
        trailing: Text(
          status,
          style: TextStyle(
            color: unavailable ? _muted : const Color(0xFF59D38C),
            fontWeight: FontWeight.w800,
          ),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              voucher.title,
              style: const TextStyle(
                color: Colors.white,
                fontSize: 16,
                fontWeight: FontWeight.w800,
              ),
            ),
            const SizedBox(height: 5),
            Text(
              'Mã ${voucher.code} · Giảm ${voucher.discountPercent}%',
              style: const TextStyle(color: _gold, fontWeight: FontWeight.w800),
            ),
            const SizedBox(height: 6),
            Text(
              voucher.minOrderAmount == 0
                  ? 'Áp dụng cho mọi đơn hàng'
                  : 'Đơn tối thiểu ${_formatPrice(voucher.minOrderAmount)}',
              style: const TextStyle(color: _muted),
            ),
          ],
        ),
      ),
    );
  }

  Widget _centeredList(
    int itemCount,
    Widget Function(BuildContext, int) itemBuilder, {
    Widget? header,
  }) {
    return Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 900),
        child: ListView.separated(
          padding: const EdgeInsets.all(16),
          itemCount: itemCount + (header == null ? 0 : 1),
          separatorBuilder: (_, _) => const SizedBox(height: 12),
          itemBuilder: (context, index) {
            if (header != null && index == 0) return header;
            return itemBuilder(context, index - (header == null ? 0 : 1));
          },
        ),
      ),
    );
  }

  Widget _loyaltyProgress(String userId) {
    return StreamBuilder<DocumentSnapshot<Map<String, dynamic>>>(
      stream: FirebaseFirestore.instance
          .collection('app_settings')
          .doc('loyalty')
          .snapshots(),
      builder: (context, settingsSnapshot) {
        final settings = LoyaltySettings.fromMap(settingsSnapshot.data?.data());
        if (!settings.visitRewardEnabled && !settings.orderRewardEnabled) {
          return _loyaltyCard(
            title: 'Chương trình tích lũy',
            message: 'Các chính sách tích lũy hiện đang tạm dừng.',
          );
        }
        final orderCard = _loyaltyCard(
          title: 'Ưu đãi theo giá trị đơn',
          icon: Icons.payments_outlined,
          message:
              'Đơn hoàn thành từ ${_formatPrice(settings.minimumOrderAmount)} nhận voucher giảm ${settings.orderDiscountPercent}% cho lần sau.',
        );
        if (!settings.visitRewardEnabled) return orderCard;

        return StreamBuilder<QuerySnapshot<Map<String, dynamic>>>(
          stream: FirebaseFirestore.instance
              .collection('bookings')
              .where('userId', isEqualTo: userId)
              .snapshots(),
          builder: (context, bookingSnapshot) {
            final completed =
                bookingSnapshot.data?.docs.where((document) {
                  return document.data()['status'] == 'completed';
                }).length ??
                0;
            final target = settings.requiredVisits;
            final progress = completed % target;
            final remaining = progress == 0 && completed > 0
                ? target
                : target - progress;
            final visitCard = _loyaltyCard(
              title: 'Tích lũy theo số lần',
              progress: progress / target,
              message:
                  '$progress/$target lượt · Còn $remaining lượt để nhận voucher giảm ${settings.visitDiscountPercent}%',
            );
            if (!settings.orderRewardEnabled) return visitCard;
            return Column(
              mainAxisSize: MainAxisSize.min,
              children: [visitCard, orderCard],
            );
          },
        );
      },
    );
  }

  Widget _loyaltyCard({
    required String title,
    required String message,
    IconData icon = Icons.workspace_premium_rounded,
    double? progress,
  }) {
    return Container(
      margin: const EdgeInsets.fromLTRB(16, 16, 16, 4),
      padding: const EdgeInsets.all(17),
      decoration: BoxDecoration(
        color: const Color(0xF21A2430),
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: const Color(0x77F6C768)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(icon, color: _gold),
              const SizedBox(width: 9),
              Text(
                title,
                style: const TextStyle(
                  color: Colors.white,
                  fontSize: 17,
                  fontWeight: FontWeight.w800,
                ),
              ),
            ],
          ),
          if (progress != null) ...[
            const SizedBox(height: 10),
            LinearProgressIndicator(
              value: progress,
              minHeight: 9,
              borderRadius: BorderRadius.circular(99),
              backgroundColor: const Color(0xFF263343),
              color: _gold,
            ),
          ],
          const SizedBox(height: 8),
          Text(message, style: const TextStyle(color: _muted)),
        ],
      ),
    );
  }

  Widget _card({
    required Color borderColor,
    required IconData icon,
    required Color iconColor,
    required Widget child,
    Widget? trailing,
  }) {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: _surface,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: borderColor.withAlpha(95)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            width: 48,
            height: 48,
            decoration: BoxDecoration(
              color: iconColor.withAlpha(28),
              borderRadius: BorderRadius.circular(15),
            ),
            child: Icon(icon, color: iconColor),
          ),
          const SizedBox(width: 13),
          Expanded(child: child),
          if (trailing != null) ...[const SizedBox(width: 8), trailing],
        ],
      ),
    );
  }

  Widget _empty(IconData icon, String title, String message) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 64, color: _gold),
            const SizedBox(height: 14),
            Text(
              title,
              style: const TextStyle(
                color: Colors.white,
                fontSize: 20,
                fontWeight: FontWeight.w800,
              ),
            ),
            const SizedBox(height: 6),
            Text(
              message,
              textAlign: TextAlign.center,
              style: const TextStyle(color: _muted),
            ),
          ],
        ),
      ),
    );
  }
}
,
    ).firstMatch(raw);
    return match?.group(1)?.trim() ?? '';
  }

  String _notificationTitle(Map<String, dynamic> data) {
    return switch (data['type']?.toString()) {
      'booking_pending' => 'Đặt lịch đang chờ thanh toán',
      'booking_confirmed' || 'booking_created' => 'Đặt lịch thành công',
      'booking_in_service' => 'Bắt đầu phục vụ thành công',
      'booking_completed' => 'Hoàn thành dịch vụ thành công',
      'booking_cancelled' => 'Hủy lịch hẹn thành công',
      'booking_services_updated' => 'Cập nhật dịch vụ thành công',
      _ => data['title']?.toString() ?? 'Thông báo mới',
    };
  }

  String _notificationMessage(Map<String, dynamic> data) {
    final salon = _notificationSalonName(data);
    final place = salon.isEmpty ? 'Lịch hẹn' : 'Lịch hẹn tại $salon';
    return switch (data['type']?.toString()) {
      'booking_pending' =>
        '$place đang chờ thanh toán qua VNPAY.',
      'booking_confirmed' =>
        '$place đã được xác nhận thành công.',
      'booking_created' =>
        '$place đã được xác nhận thành công. Bạn sẽ thanh toán tại salon sau khi sử dụng dịch vụ.',
      'booking_in_service' =>
        'Nhân viên đã bắt đầu phục vụ $place.',
      'booking_completed' =>
        '$place đã hoàn thành thành công.',
      'booking_cancelled' =>
        '$place đã được hủy thành công.',
      'booking_services_updated' =>
        'Dịch vụ trong $place đã được cập nhật thành công. Tổng tiền và thời lượng đã được tính lại.',
      _ => data['message']?.toString() ?? '',
    };
  }

  (IconData, Color) _appearance(String type) => switch (type) {
    'promotion' => (Icons.local_offer_rounded, const Color(0xFFFFB648)),
    'voucher_received' => (Icons.confirmation_number_rounded, _gold),
    'voucher_available' => (Icons.redeem_rounded, _gold),
    'booking_pending' => (Icons.hourglass_top_rounded, const Color(0xFFFFB648)),
    'booking_created' || 'booking_confirmed' => (
      Icons.event_available_rounded,
      const Color(0xFF59D38C),
    ),
    'booking_in_service' => (Icons.content_cut_rounded, const Color(0xFF63B3FF)),
    'booking_services_updated' => (Icons.design_services_rounded, const Color(0xFF59D38C)),
    'booking_completed' => (Icons.task_alt_rounded, const Color(0xFF63B3FF)),
    'booking_cancelled' => (Icons.event_busy_rounded, const Color(0xFFFF6B6B)),
    'payment_confirmed' => (Icons.verified_rounded, const Color(0xFF59D38C)),
    _ => (Icons.notifications_active_rounded, _gold),
  };

  @override
  Widget build(BuildContext context) {
    final user = FirebaseAuth.instance.currentUser;
    if (user == null) {
      return const Scaffold(
        backgroundColor: _ink,
        body: Center(
          child: Text(
            'Bạn cần đăng nhập để xem thông báo.',
            style: TextStyle(color: Colors.white),
          ),
        ),
      );
    }

    return DefaultTabController(
      length: 2,
      child: Scaffold(
        backgroundColor: _ink,
        appBar: AppBar(
          backgroundColor: const Color(0xFF0B1420),
          foregroundColor: Colors.white,
          title: const Text(
            'Thông báo & ưu đãi',
            style: TextStyle(fontWeight: FontWeight.w800),
          ),
          bottom: TabBar(
            controller: _tabs,
            indicatorColor: _gold,
            labelColor: _gold,
            unselectedLabelColor: _muted,
            tabs: [
              Tab(icon: Icon(Icons.notifications_rounded), text: 'Thông báo'),
              Tab(
                icon: Icon(Icons.confirmation_number_rounded),
                text: 'Voucher',
              ),
            ],
          ),
        ),
        body: Stack(
          fit: StackFit.expand,
          children: [
            Image.asset(
              'assets/images/login_barbershop_background.jpg',
              fit: BoxFit.cover,
            ),
            const ColoredBox(color: Color(0xED08111E)),
            TabBarView(
              controller: _tabs,
              children: [_buildNotices(user.uid), _buildVouchers(user.uid)],
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildNotices(String userId) {
    return StreamBuilder<QuerySnapshot<Map<String, dynamic>>>(
      stream: FirebaseFirestore.instance
          .collection('announcements')
          .snapshots(),
      builder: (context, announcementSnapshot) {
        return StreamBuilder<QuerySnapshot<Map<String, dynamic>>>(
          stream: FirebaseFirestore.instance
              .collection('users')
              .doc(userId)
              .collection('notifications')
              .snapshots(),
          builder: (context, personalSnapshot) {
            if (announcementSnapshot.connectionState ==
                    ConnectionState.waiting ||
                personalSnapshot.connectionState == ConnectionState.waiting) {
              return const Center(
                child: CircularProgressIndicator(color: _gold),
              );
            }
            final notices = <Map<String, dynamic>>[
              ...?announcementSnapshot.data?.docs.map((doc) => doc.data()),
              ...?personalSnapshot.data?.docs.map((doc) => doc.data()),
            ]..sort((a, b) => _dateOf(b).compareTo(_dateOf(a)));
            if (!announcementSnapshot.hasError && !personalSnapshot.hasError) {
              _markVisible(
                userId,
                InboxReadService.latest(
                  announcementSnapshot.data?.docs.map((d) => d.data()) ?? [],
                ),
                InboxReadService.latest(
                  personalSnapshot.data?.docs.map((d) => d.data()) ?? [],
                ),
              );
            }
            if (notices.isEmpty) {
              return _empty(
                Icons.notifications_none_rounded,
                'Chưa có thông báo',
                'Ưu đãi và cập nhật lịch hẹn sẽ xuất hiện tại đây.',
              );
            }
            return _centeredList(notices.length, (context, index) {
              final data = notices[index];
              final appearance = _appearance(
                data['type']?.toString() ?? 'general',
              );
              final salonName = data['salonName']?.toString() ?? '';
              return _card(
                borderColor: appearance.$2,
                icon: appearance.$1,
                iconColor: appearance.$2,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      data['title']?.toString() ?? 'Thông báo mới',
                      style: const TextStyle(
                        color: Colors.white,
                        fontSize: 16,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    if (salonName.isNotEmpty) ...[
                      const SizedBox(height: 4),
                      Text(
                        salonName,
                        style: TextStyle(
                          color: appearance.$2,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ],
                    const SizedBox(height: 7),
                    Text(
                      data['message']?.toString() ?? '',
                      style: const TextStyle(color: _muted, height: 1.45),
                    ),
                    const SizedBox(height: 9),
                    Text(
                      _relativeTime(_dateOf(data)),
                      style: const TextStyle(
                        color: Color(0xFF8792A2),
                        fontSize: 12,
                      ),
                    ),
                  ],
                ),
              );
            });
          },
        );
      },
    );
  }

  Widget _buildVouchers(String userId) {
    return StreamBuilder<QuerySnapshot<Map<String, dynamic>>>(
      stream: FirebaseFirestore.instance
          .collection('users')
          .doc(userId)
          .collection('vouchers')
          .snapshots(),
      builder: (context, personalSnapshot) {
        if (personalSnapshot.connectionState == ConnectionState.waiting) {
          return const Center(child: CircularProgressIndicator(color: _gold));
        }
        final vouchers = <Voucher>[
          ...?personalSnapshot.data?.docs.map(
            (doc) => Voucher.fromDocument(doc, isPersonal: true),
          ),
        ]..sort((a, b) => b.discountPercent.compareTo(a.discountPercent));
        if (vouchers.isEmpty) {
          return Column(
            children: [
              _loyaltyProgress(userId),
              Expanded(
                child: _empty(
                  Icons.confirmation_number_outlined,
                  'Chưa có voucher tích lũy',
                  'Hoàn thành điều kiện tích lũy để nhận voucher cho lần đặt lịch tiếp theo.',
                ),
              ),
            ],
          );
        }
        return _centeredList(
          vouchers.length,
          (context, index) => _voucherCard(vouchers[index]),
          header: _loyaltyProgress(userId),
        );
      },
    );
  }

  Widget _voucherCard(Voucher voucher) {
    final expired =
        voucher.expiresAt != null &&
        !voucher.expiresAt!.isAfter(DateTime.now());
    final alreadyUsed = voucher.isUsed;
    final unavailable = alreadyUsed || !voucher.isActive || expired;
    final status = alreadyUsed
        ? 'Đã dùng'
        : expired
        ? 'Hết hạn'
        : voucher.isActive
        ? 'Có thể dùng'
        : 'Tạm dừng';
    return Opacity(
      opacity: unavailable ? .55 : 1,
      child: _card(
        borderColor: unavailable ? _muted : _gold,
        icon: Icons.confirmation_number_rounded,
        iconColor: unavailable ? _muted : _gold,
        trailing: Text(
          status,
          style: TextStyle(
            color: unavailable ? _muted : const Color(0xFF59D38C),
            fontWeight: FontWeight.w800,
          ),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              voucher.title,
              style: const TextStyle(
                color: Colors.white,
                fontSize: 16,
                fontWeight: FontWeight.w800,
              ),
            ),
            const SizedBox(height: 5),
            Text(
              'Mã ${voucher.code} · Giảm ${voucher.discountPercent}%',
              style: const TextStyle(color: _gold, fontWeight: FontWeight.w800),
            ),
            const SizedBox(height: 6),
            Text(
              voucher.minOrderAmount == 0
                  ? 'Áp dụng cho mọi đơn hàng'
                  : 'Đơn tối thiểu ${_formatPrice(voucher.minOrderAmount)}',
              style: const TextStyle(color: _muted),
            ),
          ],
        ),
      ),
    );
  }

  Widget _centeredList(
    int itemCount,
    Widget Function(BuildContext, int) itemBuilder, {
    Widget? header,
  }) {
    return Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 900),
        child: ListView.separated(
          padding: const EdgeInsets.all(16),
          itemCount: itemCount + (header == null ? 0 : 1),
          separatorBuilder: (_, _) => const SizedBox(height: 12),
          itemBuilder: (context, index) {
            if (header != null && index == 0) return header;
            return itemBuilder(context, index - (header == null ? 0 : 1));
          },
        ),
      ),
    );
  }

  Widget _loyaltyProgress(String userId) {
    return StreamBuilder<DocumentSnapshot<Map<String, dynamic>>>(
      stream: FirebaseFirestore.instance
          .collection('app_settings')
          .doc('loyalty')
          .snapshots(),
      builder: (context, settingsSnapshot) {
        final settings = LoyaltySettings.fromMap(settingsSnapshot.data?.data());
        if (!settings.visitRewardEnabled && !settings.orderRewardEnabled) {
          return _loyaltyCard(
            title: 'Chương trình tích lũy',
            message: 'Các chính sách tích lũy hiện đang tạm dừng.',
          );
        }
        final orderCard = _loyaltyCard(
          title: 'Ưu đãi theo giá trị đơn',
          icon: Icons.payments_outlined,
          message:
              'Đơn hoàn thành từ ${_formatPrice(settings.minimumOrderAmount)} nhận voucher giảm ${settings.orderDiscountPercent}% cho lần sau.',
        );
        if (!settings.visitRewardEnabled) return orderCard;

        return StreamBuilder<QuerySnapshot<Map<String, dynamic>>>(
          stream: FirebaseFirestore.instance
              .collection('bookings')
              .where('userId', isEqualTo: userId)
              .snapshots(),
          builder: (context, bookingSnapshot) {
            final completed =
                bookingSnapshot.data?.docs.where((document) {
                  return document.data()['status'] == 'completed';
                }).length ??
                0;
            final target = settings.requiredVisits;
            final progress = completed % target;
            final remaining = progress == 0 && completed > 0
                ? target
                : target - progress;
            final visitCard = _loyaltyCard(
              title: 'Tích lũy theo số lần',
              progress: progress / target,
              message:
                  '$progress/$target lượt · Còn $remaining lượt để nhận voucher giảm ${settings.visitDiscountPercent}%',
            );
            if (!settings.orderRewardEnabled) return visitCard;
            return Column(
              mainAxisSize: MainAxisSize.min,
              children: [visitCard, orderCard],
            );
          },
        );
      },
    );
  }

  Widget _loyaltyCard({
    required String title,
    required String message,
    IconData icon = Icons.workspace_premium_rounded,
    double? progress,
  }) {
    return Container(
      margin: const EdgeInsets.fromLTRB(16, 16, 16, 4),
      padding: const EdgeInsets.all(17),
      decoration: BoxDecoration(
        color: const Color(0xF21A2430),
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: const Color(0x77F6C768)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(icon, color: _gold),
              const SizedBox(width: 9),
              Text(
                title,
                style: const TextStyle(
                  color: Colors.white,
                  fontSize: 17,
                  fontWeight: FontWeight.w800,
                ),
              ),
            ],
          ),
          if (progress != null) ...[
            const SizedBox(height: 10),
            LinearProgressIndicator(
              value: progress,
              minHeight: 9,
              borderRadius: BorderRadius.circular(99),
              backgroundColor: const Color(0xFF263343),
              color: _gold,
            ),
          ],
          const SizedBox(height: 8),
          Text(message, style: const TextStyle(color: _muted)),
        ],
      ),
    );
  }

  Widget _card({
    required Color borderColor,
    required IconData icon,
    required Color iconColor,
    required Widget child,
    Widget? trailing,
  }) {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: _surface,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: borderColor.withAlpha(95)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            width: 48,
            height: 48,
            decoration: BoxDecoration(
              color: iconColor.withAlpha(28),
              borderRadius: BorderRadius.circular(15),
            ),
            child: Icon(icon, color: iconColor),
          ),
          const SizedBox(width: 13),
          Expanded(child: child),
          if (trailing != null) ...[const SizedBox(width: 8), trailing],
        ],
      ),
    );
  }

  Widget _empty(IconData icon, String title, String message) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 64, color: _gold),
            const SizedBox(height: 14),
            Text(
              title,
              style: const TextStyle(
                color: Colors.white,
                fontSize: 20,
                fontWeight: FontWeight.w800,
              ),
            ),
            const SizedBox(height: 6),
            Text(
              message,
              textAlign: TextAlign.center,
              style: const TextStyle(color: _muted),
            ),
          ],
        ),
      ),
    );
  }
}
