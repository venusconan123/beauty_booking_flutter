import 'package:flutter/material.dart';
import '../services/inbox_read_service.dart';

enum InboxKind { notifications, customerChat, adminChat }

class InboxBadge extends StatefulWidget {
  const InboxBadge({
    super.key,
    required this.userId,
    required this.kind,
    required this.child,
    this.unreadStream,
  });
  final String userId;
  final InboxKind kind;
  final Widget child;
  final Stream<bool>? unreadStream;
  @override
  State<InboxBadge> createState() => _InboxBadgeState();
}

class _InboxBadgeState extends State<InboxBadge> {
  late Stream<bool> _stream;
  void _subscribe() {
    final service = widget.unreadStream == null
        ? InboxReadService(widget.userId)
        : null;
    _stream =
        widget.unreadStream ??
        (widget.kind == InboxKind.notifications
            ? service!.watchNotifications()
            : service!.watchChat(isAdmin: widget.kind == InboxKind.adminChat));
  }

  @override
  void initState() {
    super.initState();
    _subscribe();
  }

  @override
  void didUpdateWidget(covariant InboxBadge oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.userId != widget.userId ||
        oldWidget.kind != widget.kind ||
        oldWidget.unreadStream != widget.unreadStream) {
      _subscribe();
    }
  }

  @override
  Widget build(BuildContext context) => StreamBuilder<bool>(
    key: ValueKey('${widget.userId}/${widget.kind.name}'),
    stream: _stream,
    builder: (context, snapshot) => Badge(
      isLabelVisible: !snapshot.hasError && snapshot.data == true,
      backgroundColor: const Color(0xFFE53935),
      smallSize: 10,
      child: Semantics(
        label: !snapshot.hasError && snapshot.data == true
            ? widget.kind == InboxKind.notifications
                  ? 'Có thông báo chưa đọc'
                  : 'Có tin nhắn chưa đọc'
            : null,
        child: widget.child,
      ),
    ),
  );
}
