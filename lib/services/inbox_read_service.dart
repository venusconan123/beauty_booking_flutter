import 'dart:async';

import 'package:cloud_firestore/cloud_firestore.dart';

/// Read cursors belong to an Auth UID, never to a browser/device session.
class InboxReadService {
  InboxReadService(this.userId, {FirebaseFirestore? firestore})
    : db = firestore ?? FirebaseFirestore.instance;

  final String userId;
  final FirebaseFirestore db;

  DocumentReference<Map<String, dynamic>> get _state =>
      db.doc('users/$userId/read_state/notifications');

  static Timestamp? latest(Iterable<Map<String, dynamic>> notices) {
    Timestamp? result;
    for (final notice in notices) {
      final value = notice['createdAt'];
      if (value is Timestamp &&
          (result == null || value.compareTo(result) > 0)) {
        result = value;
      }
    }
    return result;
  }

  static bool isUnread(Timestamp? latest, dynamic through) =>
      latest != null &&
      (through is! Timestamp || latest.compareTo(through) > 0);

  Stream<bool> watchNotifications() {
    late StreamController<bool> controller;
    final subscriptions = <StreamSubscription<dynamic>>[];
    Timestamp? announcement, personal;
    Map<String, dynamic>? state;
    final ready = <String>{};
    void emit(String source) {
      ready.add(source);
      if (ready.length == 3) {
        controller.add(
          isUnread(announcement, state?['announcementsThrough']) ||
              isUnread(personal, state?['personalThrough']),
        );
      }
    }

    controller = StreamController<bool>(
      onListen: () {
        subscriptions.add(
          db
              .collection('announcements')
              .orderBy('createdAt', descending: true)
              .limit(1)
              .snapshots()
              .listen((s) {
                announcement = latest(s.docs.map((d) => d.data()));
                emit('announcements');
              }, onError: controller.addError),
        );
        subscriptions.add(
          db
              .collection('users')
              .doc(userId)
              .collection('notifications')
              .orderBy('createdAt', descending: true)
              .limit(1)
              .snapshots()
              .listen((s) {
                personal = latest(s.docs.map((d) => d.data()));
                emit('personal');
              }, onError: controller.addError),
        );
        subscriptions.add(
          _state.snapshots().listen((s) {
            state = s.data();
            emit('state');
          }, onError: controller.addError),
        );
      },
      onCancel: () async {
        await Future.wait(subscriptions.map((s) => s.cancel()));
      },
    );
    return controller.stream.distinct();
  }

  /// Acknowledge only timestamps actually displayed, not the device clock.
  /// A transaction prevents another device's newer cursor from moving back.
  Future<void> markNotificationsRead({
    Timestamp? announcements,
    Timestamp? personal,
  }) async {
    if (announcements == null && personal == null) return;
    await db.runTransaction((transaction) async {
      final current = (await transaction.get(_state)).data() ?? {};
      final changes = <String, dynamic>{};
      for (final entry in {
        'announcementsThrough': announcements,
        'personalThrough': personal,
      }.entries) {
        if (isUnread(entry.value, current[entry.key])) {
          changes[entry.key] = entry.value;
        }
      }
      if (changes.isNotEmpty) {
        transaction.set(_state, changes, SetOptions(merge: true));
      }
    });
  }

  Stream<bool> watchChat({required bool isAdmin}) => isAdmin
      ? db
            .collection('support_chats')
            .where('unreadForAdmin', isEqualTo: true)
            .limit(1)
            .snapshots()
            .map((s) => s.docs.isNotEmpty)
      : db
            .doc('support_chats/$userId')
            .snapshots()
            .map((s) => s.data()?['unreadForUser'] == true);
}
