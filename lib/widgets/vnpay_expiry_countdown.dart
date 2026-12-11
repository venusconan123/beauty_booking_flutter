import 'dart:async';
import 'dart:ui' show FontFeature;
import 'package:flutter/material.dart';

class VnpayExpiryCountdown extends StatefulWidget {
  const VnpayExpiryCountdown({super.key, required this.expiresAt, this.onExpiredChanged, this.clock});
  final DateTime expiresAt;
  final ValueChanged<bool>? onExpiredChanged;
  final DateTime Function()? clock;
  @override
  State<VnpayExpiryCountdown> createState() => _VnpayExpiryCountdownState();
}

class _VnpayExpiryCountdownState extends State<VnpayExpiryCountdown> {
  static const Color _gold = Color(0xFFFFB648);
  static const Color _expiredColor = Color(0xFFFF7777);
  Timer? _ticker;
  late DateTime _now;
  late bool _isExpired;
  DateTime _readClock() => widget.clock?.call() ?? DateTime.now();

  @override
  void initState() {
    super.initState();
    _now = _readClock();
    _isExpired = !_now.isBefore(widget.expiresAt);
    _ticker = Timer.periodic(const Duration(seconds: 1), (_) {
      if (!mounted) return;
      final nextNow = _readClock();
      final nextExpired = !nextNow.isBefore(widget.expiresAt);
      final changed = nextExpired != _isExpired;
      setState(() { _now = nextNow; _isExpired = nextExpired; });
      if (changed) widget.onExpiredChanged?.call(nextExpired);
    });
  }

  @override
  void didUpdateWidget(covariant VnpayExpiryCountdown oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.expiresAt != widget.expiresAt || oldWidget.clock != widget.clock) {
      final wasExpired = _isExpired;
      _now = _readClock();
      _isExpired = !_now.isBefore(widget.expiresAt);
      if (wasExpired != _isExpired) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted) widget.onExpiredChanged?.call(_isExpired);
        });
      }
    }
  }

  @override
  void dispose() { _ticker?.cancel(); super.dispose(); }

  @override
  Widget build(BuildContext context) {
    final remaining = widget.expiresAt.difference(_now);
    final totalSeconds = remaining.inMilliseconds <= 0
        ? 0
        : (remaining.inMilliseconds / 1000).ceil();
    final minutes = (totalSeconds ~/ 60).toString().padLeft(2, '0');
    final seconds = (totalSeconds % 60).toString().padLeft(2, '0');
    final color = _isExpired ? _expiredColor : _gold;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
      decoration: BoxDecoration(
        color: color.withAlpha(18),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: color.withAlpha(115)),
      ),
      child: Row(children: [
        Icon(_isExpired ? Icons.timer_off_rounded : Icons.hourglass_bottom_rounded, color: color, size: 24),
        const SizedBox(width: 11),
        Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(_isExpired ? 'Đã hết thời gian thanh toán' : 'Thời gian còn lại để thanh toán',
            style: TextStyle(color: color, fontWeight: FontWeight.w800)),
          const SizedBox(height: 3),
          Text(_isExpired
            ? 'Hệ thống đang tự động hủy lịch và giải phóng khung giờ.'
            : 'Quá thời gian này, lịch sẽ tự động hủy và giải phóng khung giờ.',
            style: const TextStyle(color: Color(0xFFB8C0CC), fontSize: 12, height: 1.35)),
        ])),
        const SizedBox(width: 10),
        Text('$minutes:$seconds', style: TextStyle(color: color, fontSize: 22,
          fontWeight: FontWeight.w900, fontFeatures: const [FontFeature.tabularFigures()])),
      ]),
    );
  }
}
