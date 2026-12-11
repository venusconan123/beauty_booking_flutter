import assert from 'node:assert/strict';
import { createHmac, generateKeyPairSync, webcrypto } from 'node:crypto';
import { test } from 'node:test';

globalThis.crypto ||= webcrypto;

const {
  default: worker,
  sortedQuery,
  hmacSha512,
  formatVietnamTime,
  canPayBooking,
  bookingStatusAfterPayment,
  paymentNotification,
  canUsePaymentAccount,
  paymentCreationIsEnabled,
  vnpayPaymentExpiryMs,
  isVnpayPaymentExpired,
} = await import('../src/index.js');

test('payment creation defaults closed independently from receipt processing', () => {
  for (const control of [undefined, {}, { protocolVersion: 2 }, { protocolVersion: 1, paymentCreationEnabled: true }, { protocolVersion: 2, paymentCreationEnabled: 'true' }]) {
    assert.equal(paymentCreationIsEnabled(control), false);
  }
  assert.equal(paymentCreationIsEnabled({ protocolVersion: 2, paymentCreationEnabled: true }), true);
});

test('requires verified email for newly registered payment accounts', () => {
  assert.equal(canUsePaymentAccount(
    { emailVerified: false },
    { requiresEmailVerification: true },
  ), false);
  assert.equal(canUsePaymentAccount(
    { emailVerified: true },
    { requiresEmailVerification: true },
  ), true);
  assert.equal(canUsePaymentAccount(
    { emailVerified: false },
    {},
  ), true);
});

test('auto-confirms a booking only after a successful VNPAY payment', () => {
  assert.equal(bookingStatusAfterPayment('pending', 'paid'), 'confirmed');
  assert.equal(bookingStatusAfterPayment('pending', 'failed'), 'pending');
  assert.equal(bookingStatusAfterPayment('pending', 'pending'), 'pending');
  assert.equal(bookingStatusAfterPayment('confirmed', 'paid'), 'confirmed');
  assert.equal(bookingStatusAfterPayment('cancelled', 'paid'), 'cancelled');
  assert.equal(bookingStatusAfterPayment('completed', 'paid'), 'completed');
});

test('creates a personal notification only for a successful payment', () => {
  assert.deepEqual(
    paymentNotification({ salonId: 'salon-1', salonName: 'Men Hair Center' }, 'paid'),
    {
      type: 'payment_confirmed',
      title: 'Thanh toán VNPAY thành công',
      message: 'Lịch hẹn tại Men Hair Center đã được thanh toán và tự động xác nhận.',
      salonId: 'salon-1',
      salonName: 'Men Hair Center',
    },
  );
  assert.equal(paymentNotification({}, 'failed'), null);
});

test('permits immediate payment for a pending booking only when chosen', () => {
  assert.equal(canPayBooking({ status: 'pending', payment: { choice: 'pay_now' } }), true);
  assert.equal(canPayBooking({ status: 'pending', payment: { choice: 'pay_later' } }), false);
  assert.equal(canPayBooking({ status: 'confirmed', payment: { choice: 'pay_later' } }), true);
  assert.equal(canPayBooking({ status: 'cancelled', payment: { choice: 'pay_now' } }), false);
});

test('sorts and encodes VNPAY parameters consistently', () => {
  assert.equal(sortedQuery({ vnp_TxnRef: 'A 1', vnp_Amount: '15000000' }),
    'vnp_Amount=15000000&vnp_TxnRef=A+1');
});

test('signs VNPAY URL using HMAC-SHA512', async () => {
  const query = 'vnp_Amount=15000000&vnp_TxnRef=A+1';
  const secret = 'a-local-test-secret';
  assert.equal(await hmacSha512(secret, query),
    createHmac('sha512', secret).update(query).digest('hex'));
});

test('formats Vietnam time independently of server timezone', () => {
  assert.equal(formatVietnamTime(new Date('2026-09-14T04:00:00Z')),
    '20260914110000');
});

test('rejects unsigned IPN without changing payment state', async () => {
  const response = await worker.fetch(
    new Request('https://worker.example/vnpay-ipn?vnp_TxnRef=order1'),
    {
      VNP_TMN_CODE: 'TESTCODE',
      VNP_HASH_SECRET: 'a-local-test-secret',
      FIREBASE_WEB_API_KEY: 'test',
      FIREBASE_SERVICE_ACCOUNT_JSON: '{}',
    },
  );
  assert.deepEqual(await response.json(),
    { RspCode: '97', Message: 'Invalid signature' });
});


function firestoreFields(value) {
  if (value instanceof Date) return { timestampValue: value.toISOString() };
  if (value === null) return { nullValue: null };
  if (typeof value === 'string') return { stringValue: value };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') return { integerValue: String(value) };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(firestoreFields) } };
  return { mapValue: { fields: Object.fromEntries(Object.entries(value).map(([key, item]) => [key, firestoreFields(item)])) } };
}

test('Cloudflare free Cron cancels one overdue pay-later booking and atomically releases every slot', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const env = {
    FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
      project_id: 'men-hair-booking',
      client_email: 'cron-test@men-hair-booking.iam.gserviceaccount.com',
      private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    }),
  };
  const now = new Date('2030-01-02T02:15:00.000Z');
  const root = 'projects/men-hair-booking/databases/(default)/documents';
  const bookingId = 'late-booking-1';
  const bookingDocument = {
    name: root + '/bookings/' + bookingId,
    updateTime: '2030-01-02T02:14:59.000000Z',
    fields: firestoreFields({
      userId: 'customer-1',
      barberId: 'barber-1',
      salonId: 'salon_01',
      salonName: 'Men Hair Center',
      status: 'confirmed',
      appointmentAt: new Date('2030-01-02T02:00:00.000Z'),
      payment: { choice: 'pay_later', status: 'unpaid' },
    }).mapValue.fields,
  };
  const slotDocuments = ['slot-1', 'slot-2', 'slot-3'].map((id, index) => ({
    name: root + '/booking_slots/' + id,
    updateTime: `2030-01-02T02:14:5${index}.000000Z`,
    fields: firestoreFields({ bookingId, state: 'active' }).mapValue.fields,
  }));
  const guardDocument = {
    name: root + '/employee_days/barber-1_2030-01-02',
    updateTime: '2030-01-02T02:14:00.000000Z',
    fields: firestoreFields({ version: 7 }).mapValue.fields,
  };
  const originalFetch = globalThis.fetch;
  let committed;
  let bookingQuery;
  let payLaterQuery;
  try {
    globalThis.fetch = async (input, options = {}) => {
      const url = new URL(typeof input === 'string' ? input : input.url);
      if (url.hostname === 'oauth2.googleapis.com') {
        return Response.json({ access_token: 'cron-test-token', expires_in: 3600 });
      }
      if (url.hostname === 'firestore.googleapis.com' && url.pathname.endsWith(':runQuery')) {
        const query = JSON.parse(options.body).structuredQuery;
        const collection = query.from[0].collectionId;
        if (collection === 'bookings') {
          const choice = query.where?.compositeFilter?.filters?.find((filter) =>
            filter.fieldFilter?.field.fieldPath === 'payment.choice')?.fieldFilter?.value?.stringValue;
          if (choice === 'pay_now') return Response.json([]);
          payLaterQuery = query;
          bookingQuery = query;
          return Response.json([{ document: bookingDocument }]);
        }
        if (collection === 'booking_slots') {
          return Response.json(slotDocuments.map((document) => ({ document })));
        }
      }
      if (url.hostname === 'firestore.googleapis.com' && url.pathname.endsWith('/employee_days/barber-1_2030-01-02')) {
        return Response.json(guardDocument);
      }
      if (url.hostname === 'firestore.googleapis.com' && url.pathname.endsWith(':commit')) {
        committed = JSON.parse(options.body);
        return Response.json({ commitTime: now.toISOString() });
      }
      throw new Error('Unexpected Cron test request: ' + url.href);
    };

    let scheduledTask;
    await worker.scheduled(
      { scheduledTime: now.getTime(), cron: '* * * * *' },
      env,
      { waitUntil(promise) { scheduledTask = promise; } },
    );
    const result = await scheduledTask;
    assert.equal(result[0].status, 'fulfilled');
    assert.deepEqual(result[0].value, { scanned: 0, expired: 0, failed: 0 });
    assert.equal(result[1].status, 'fulfilled');
    assert.deepEqual(result[1].value, {
      scanned: 1, cancelled: 1, bookingId, releasedSlotCount: 3,
    });

    assert.equal(payLaterQuery.limit, 1);
    assert.equal(bookingQuery.limit, 1);
    assert.equal(bookingQuery.orderBy[0].field.fieldPath, 'appointmentAt');
    assert.equal(bookingQuery.orderBy[0].direction, 'ASCENDING');
    const filters = bookingQuery.where.compositeFilter.filters;
    assert.ok(filters.some((filter) => filter.fieldFilter?.field.fieldPath === 'status' &&
      filter.fieldFilter.op === 'IN'));
    assert.ok(filters.some((filter) => filter.fieldFilter?.field.fieldPath === 'payment.choice' &&
      filter.fieldFilter.value.stringValue === 'pay_later'));
    assert.ok(filters.some((filter) => filter.fieldFilter?.field.fieldPath === 'payment.status' &&
      filter.fieldFilter.op === 'IN'));
    assert.ok(filters.some((filter) => filter.fieldFilter?.field.fieldPath === 'appointmentAt' &&
      filter.fieldFilter.op === 'LESS_THAN_OR_EQUAL'));

    const writes = committed.writes;
    const bookingWrite = writes.find((write) => write.update?.name.endsWith('/bookings/' + bookingId));
    assert.equal(bookingWrite.update.fields.status.stringValue, 'cancelled');
    assert.equal(bookingWrite.update.fields.cancellationReason.stringValue, 'late_arrival_timeout');
    assert.equal(bookingWrite.update.fields.autoCancelled.booleanValue, true);
    assert.deepEqual(bookingWrite.currentDocument, { updateTime: bookingDocument.updateTime });

    const slotWrites = writes.filter((write) => write.update?.name.includes('/booking_slots/'));
    assert.equal(slotWrites.length, 3);
    assert.ok(slotWrites.every((write) =>
      write.update.fields.state.stringValue === 'released' &&
      write.update.fields.releaseReason.stringValue === 'late_arrival_timeout'));

    const guardWrite = writes.find((write) => write.update?.name.endsWith('/employee_days/barber-1_2030-01-02'));
    assert.equal(guardWrite.update.fields.version.integerValue, '8');
    assert.deepEqual(guardWrite.currentDocument, { updateTime: guardDocument.updateTime });

    const auditWrite = writes.find((write) => write.update?.name.endsWith('/audit_events/late_arrival_' + bookingId));
    assert.equal(auditWrite.update.fields.action.stringValue, 'booking.auto_cancel_late_arrival');
    const noticeWrite = writes.find((write) => write.update?.name.endsWith('/users/customer-1/notifications/late_arrival_' + bookingId));
    assert.equal(noticeWrite.update.fields.type.stringValue, 'booking_cancelled');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Cloudflare Cron rechecks booking state and never cancels a prepaid or already-started booking', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const env = {
    FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
      project_id: 'men-hair-booking',
      client_email: 'cron-test@men-hair-booking.iam.gserviceaccount.com',
      private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    }),
  };
  const originalFetch = globalThis.fetch;
  let committed = false;
  try {
    globalThis.fetch = async (input, options = {}) => {
      const url = new URL(typeof input === 'string' ? input : input.url);
      if (url.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'cron-test-token-2', expires_in: 3600 });
      if (url.hostname === 'firestore.googleapis.com' && url.pathname.endsWith(':runQuery')) {
        const query = JSON.parse(options.body).structuredQuery;
        const choice = query.where?.compositeFilter?.filters?.find((filter) =>
          filter.fieldFilter?.field.fieldPath === 'payment.choice')?.fieldFilter?.value?.stringValue;
        if (choice === 'pay_now') return Response.json([]);
        return Response.json([{
          document: {
            name: 'projects/men-hair-booking/databases/(default)/documents/bookings/changed-booking',
            updateTime: '2030-01-02T02:14:59.000000Z',
            fields: firestoreFields({
              status: 'in_service',
              appointmentAt: new Date('2030-01-02T02:00:00.000Z'),
              payment: { choice: 'pay_now', status: 'paid' },
            }).mapValue.fields,
          },
        }]);
      }
      if (url.hostname === 'firestore.googleapis.com' && url.pathname.endsWith(':commit')) {
        committed = true;
        return Response.json({});
      }
      throw new Error('Unexpected Cron test request: ' + url.href);
    };
    let task;
    await worker.scheduled(
      { scheduledTime: Date.parse('2030-01-02T02:15:00.000Z'), cron: '* * * * *' },
      env,
      { waitUntil(promise) { task = promise; } },
    );
    const results = await task;
    assert.equal(results[0].status, 'fulfilled');
    assert.deepEqual(results[0].value, { scanned: 0, expired: 0, failed: 0 });
    assert.equal(results[1].status, 'fulfilled');
    assert.deepEqual(results[1].value, { scanned: 1, cancelled: 0 });
    assert.equal(committed, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test('Cloudflare Cron preserves VNPAY 3-minute expiry and releases booking slots, order, guard and notification', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const env = {
    FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
      project_id: 'men-hair-booking',
      client_email: 'cron-test@men-hair-booking.iam.gserviceaccount.com',
      private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    }),
  };
  const now = new Date('2030-01-02T02:03:01.000Z');
  const root = 'projects/men-hair-booking/databases/(default)/documents';
  const bookingId = 'vnpay-expired-1';
  const orderId = 'vnpay-order-1';
  const booking = {
    userId: 'customer-1',
    barberId: 'barber-1',
    salonId: 'salon_01',
    salonName: 'Men Hair Center',
    status: 'pending',
    createdAt: new Date('2030-01-02T02:00:00.000Z'),
    appointmentAt: new Date('2030-01-02T03:00:00.000Z'),
    payment: { choice: 'pay_now', status: 'pending', orderId },
  };
  const bookingDocument = {
    name: root + '/bookings/' + bookingId,
    updateTime: '2030-01-02T02:03:00.000000Z',
    fields: firestoreFields(booking).mapValue.fields,
  };
  const orderDocument = {
    name: root + '/payment_orders/' + orderId,
    updateTime: '2030-01-02T02:02:00.000000Z',
    fields: firestoreFields({ status: 'pending' }).mapValue.fields,
  };
  const slots = ['a', 'b'].map((id) => ({
    name: root + '/booking_slots/' + id,
    updateTime: '2030-01-02T02:02:00.000000Z',
    fields: firestoreFields({ bookingId, state: 'active' }).mapValue.fields,
  }));
  const guard = {
    name: root + '/employee_days/barber-1_2030-01-02',
    updateTime: '2030-01-02T02:02:00.000000Z',
    fields: firestoreFields({ version: 4 }).mapValue.fields,
  };
  const originalFetch = globalThis.fetch;
  let committed;
  try {
    globalThis.fetch = async (input, options = {}) => {
      const url = new URL(typeof input === 'string' ? input : input.url);
      if (url.hostname === 'oauth2.googleapis.com') {
        return Response.json({ access_token: 'vnpay-cron-test-token', expires_in: 3600 });
      }
      if (url.hostname === 'firestore.googleapis.com' && url.pathname.endsWith(':runQuery')) {
        const query = JSON.parse(options.body).structuredQuery;
        const choice = query.where?.compositeFilter?.filters?.find((filter) =>
          filter.fieldFilter?.field.fieldPath === 'payment.choice')?.fieldFilter?.value?.stringValue;
        if (choice === 'pay_later') return Response.json([]);
        if (choice === 'pay_now') return Response.json([{ document: bookingDocument }]);
        if (query.from[0].collectionId === 'booking_slots') {
          return Response.json(slots.map((document) => ({ document })));
        }
      }
      if (url.pathname.endsWith('/payment_orders/' + orderId)) return Response.json(orderDocument);
      if (url.pathname.endsWith('/employee_days/barber-1_2030-01-02')) return Response.json(guard);
      if (url.hostname === 'firestore.googleapis.com' && url.pathname.endsWith(':commit')) {
        committed = JSON.parse(options.body);
        return Response.json({ commitTime: now.toISOString() });
      }
      throw new Error('Unexpected VNPAY expiry test request: ' + url.href);
    };

    const result = await (async () => {
      let task;
      await worker.scheduled(
        { scheduledTime: now.getTime(), cron: '* * * * *' },
        env,
        { waitUntil(promise) { task = promise; } },
      );
      return task;
    })();
    assert.equal(result[0].status, 'fulfilled');
    assert.deepEqual(result[0].value, {
      scanned: 1, expired: 1, bookingId, releasedSlotCount: 2,
    });
    assert.equal(result[1].status, 'fulfilled');
    assert.deepEqual(result[1].value, { scanned: 0, cancelled: 0 });

    const writes = committed.writes;
    const bookingWrite = writes.find((write) => write.update?.name.endsWith('/bookings/' + bookingId));
    assert.equal(bookingWrite.update.fields.status.stringValue, 'cancelled');
    assert.equal(bookingWrite.update.fields.cancellationReason.stringValue, 'payment_timeout');
    assert.equal(bookingWrite.update.fields.payment.mapValue.fields.status.stringValue, 'expired');
    assert.deepEqual(bookingWrite.currentDocument, { updateTime: bookingDocument.updateTime });

    const orderWrite = writes.find((write) => write.update?.name.endsWith('/payment_orders/' + orderId));
    assert.equal(orderWrite.update.fields.status.stringValue, 'expired');
    assert.deepEqual(orderWrite.currentDocument, { updateTime: orderDocument.updateTime });

    const slotWrites = writes.filter((write) => write.update?.name.includes('/booking_slots/'));
    assert.equal(slotWrites.length, 2);
    assert.ok(slotWrites.every((write) =>
      write.update.fields.state.stringValue === 'released' &&
      write.update.fields.releaseReason.stringValue === 'payment_timeout'));

    const guardWrite = writes.find((write) => write.update?.name.endsWith('/employee_days/barber-1_2030-01-02'));
    assert.equal(guardWrite.update.fields.version.integerValue, '5');
    const audit = writes.find((write) => write.update?.name.endsWith('/audit_events/payment_timeout_' + bookingId));
    assert.equal(audit.update.fields.action.stringValue, 'booking.expire.payment_timeout');
    const notification = writes.find((write) => write.update?.name.endsWith('/users/customer-1/notifications/payment_expired_' + bookingId));
    assert.equal(notification.update.fields.type.stringValue, 'booking_payment_expired');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('VNPAY payment hold expires three minutes after booking creation', () => {
  const createdAt = new Date('2030-01-01T12:00:00.000Z');
  const booking = { createdAt, payment: { choice: 'pay_now', status: 'pending' } };
  assert.equal(vnpayPaymentExpiryMs(booking), Date.parse('2030-01-01T12:03:00.000Z'));
  assert.equal(isVnpayPaymentExpired(booking, Date.parse('2030-01-01T12:02:59.000Z')), false);
  assert.equal(isVnpayPaymentExpired(booking, Date.parse('2030-01-01T12:03:00.000Z')), true);
});

test('explicit VNPAY expiry overrides the default three-minute hold', () => {
  const booking = {
    createdAt: new Date('2030-01-01T12:00:00.000Z'),
    payment: { choice: 'pay_now', expiresAt: new Date('2030-01-01T12:02:00.000Z') },
  };
  assert.equal(vnpayPaymentExpiryMs(booking), Date.parse('2030-01-01T12:02:00.000Z'));
  assert.equal(vnpayPaymentExpiryMs({ payment: { choice: 'pay_now' } }), null);
});
