import 'dart:async';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:men_hair_booking/services/inbox_read_service.dart';
import 'package:men_hair_booking/widgets/inbox_badge.dart';

void main() {
  test('read cursor covers displayed notices but not a newer arrival', () {
    final old = Timestamp(100, 0),
        seen = Timestamp(200, 0),
        next = Timestamp(200, 1);
    final latest = InboxReadService.latest([
      {'createdAt': old},
      {'createdAt': seen},
      {'createdAt': null},
      {},
    ]);
    expect(latest, seen);
    expect(InboxReadService.isUnread(latest, null), isTrue);
    expect(InboxReadService.isUnread(latest, seen), isFalse);
    expect(InboxReadService.isUnread(next, seen), isTrue);
    expect(InboxReadService.isUnread(null, null), isFalse);
  });

  for (final kind in InboxKind.values) {
    testWidgets('${kind.name}: unread arrives, clears on read, arrives again', (
      tester,
    ) async {
      final unread = StreamController<bool>(sync: true);
      addTearDown(unread.close);
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: InboxBadge(
              userId: 'customer-a',
              kind: kind,
              unreadStream: unread.stream,
              child: const Icon(Icons.notifications),
            ),
          ),
        ),
      );
      bool visible() => tester.widget<Badge>(find.byType(Badge)).isLabelVisible;
      expect(visible(), isFalse);
      unread.add(true);
      await tester.pump();
      expect(visible(), isTrue);
      unread.add(false);
      await tester.pump();
      expect(visible(), isFalse);
      unread.add(true);
      await tester.pump();
      expect(visible(), isTrue);
      unread.addError(StateError('listener unavailable'));
      await tester.pump();
      expect(visible(), isFalse);
      await tester.pumpWidget(const SizedBox());
    });
  }

  testWidgets(
    'changing accounts does not flash the previous account unread state',
    (tester) async {
      final a = StreamController<bool>(), b = StreamController<bool>();
      addTearDown(a.close);
      addTearDown(b.close);
      Widget badge(String uid, Stream<bool> stream) => MaterialApp(
        home: InboxBadge(
          userId: uid,
          kind: InboxKind.notifications,
          unreadStream: stream,
          child: const Icon(Icons.notifications),
        ),
      );
      await tester.pumpWidget(badge('a', a.stream));
      a.add(true);
      await tester.pump();
      expect(tester.widget<Badge>(find.byType(Badge)).isLabelVisible, isTrue);
      await tester.pumpWidget(badge('b', b.stream));
      expect(tester.widget<Badge>(find.byType(Badge)).isLabelVisible, isFalse);
      b.add(false);
      await tester.pump();
      expect(tester.widget<Badge>(find.byType(Badge)).isLabelVisible, isFalse);
      await tester.pumpWidget(const SizedBox());
    },
  );
}
