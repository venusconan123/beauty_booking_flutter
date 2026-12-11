import assert from 'node:assert/strict';
import { createHmac, webcrypto } from 'node:crypto';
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
  VNPAY_HOLD_MS,
  shouldCancelUnpaidVnpayBooking,
  payNowDeadlinePassed,
  paymentDisposition,
  latePayLaterDeadlinePassed,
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


test('new VNPAY booking hold is exactly three minutes', () => {
  assert.equal(VNPAY_HOLD_MS, 3 * 60 * 1000);
});

test('failed VNPAY payment cancels only a pending pay-now booking', () => {
  assert.equal(shouldCancelUnpaidVnpayBooking({
    status: 'pending', payment: { choice: 'pay_now' },
  }, 'failed'), true);
  assert.equal(shouldCancelUnpaidVnpayBooking({
    status: 'confirmed', payment: { choice: 'pay_later' },
  }, 'failed'), false);
  assert.equal(shouldCancelUnpaidVnpayBooking({
    status: 'pending', payment: { choice: 'pay_now' },
  }, 'paid'), false);
});


test('pay-now receipt confirms only before the three-minute deadline', () => {
  const expiresAt = new Date('2030-01-01T00:03:00Z');
  const booking = { status: 'pending', createdAt: new Date('2030-01-01T00:00:00Z'),
    payment: { choice: 'pay_now', expiresAt } };
  const order = { expiresAt };
  const before = paymentDisposition(booking, order, 'paid', new Date(expiresAt.getTime() - 1), true);
  assert.equal(before.bookingStatus, 'confirmed');
  assert.equal(before.requiresReview, false);
  for (const now of [expiresAt, new Date(expiresAt.getTime() + 1)]) {
    const late = paymentDisposition(booking, order, 'paid', now, true);
    assert.equal(late.bookingStatus, 'cancelled');
    assert.equal(late.cancelPendingPayNow, true);
    assert.equal(late.requiresReview, true);
    assert.equal(late.refundRequired, true);
  }
  assert.equal(payNowDeadlinePassed({ ...booking, payment: { choice: 'pay_now' } }, {}, expiresAt), true);
  assert.equal(payNowDeadlinePassed(booking, { expiresAt: new Date(expiresAt.getTime() + 60000) }, expiresAt), true);
  const closed = paymentDisposition({ ...booking, status: 'cancelled' }, order, 'paid', expiresAt, true);
  assert.equal(closed.bookingStatus, 'cancelled');
  assert.equal(closed.refundRequired, true);
  assert.equal(closed.cancelPendingPayNow, false);
  const later = paymentDisposition({ ...booking, status: 'confirmed', payment: { choice: 'pay_later' } },
    order, 'paid', expiresAt, true);
  assert.equal(later.bookingStatus, 'confirmed');
  assert.equal(later.requiresReview, false);
});


test('no-show deadline does not resurrect late pay-later receipts or cancel prepaid or in-service bookings', () => {
  const appointmentAt = new Date('2030-01-02T02:00:00Z');
  const b = { appointmentAt, status: 'confirmed', payment: { choice: 'pay_later', status: 'pending' } };
  const before = new Date(appointmentAt.getTime() + 899999);
  const deadline = new Date(appointmentAt.getTime() + 900000);
  assert.equal(latePayLaterDeadlinePassed(b, before), false);
  assert.equal(latePayLaterDeadlinePassed(b, deadline), true);
  assert.equal(paymentDisposition(b, {}, 'paid', before, true).bookingStatus, 'confirmed');
  const late = paymentDisposition(b, {}, 'paid', deadline, true);
  assert.equal(late.bookingStatus, 'cancelled');
  assert.equal(late.refundRequired, true);
  assert.equal(late.cancelPendingPayNow, false);
  for (const protectedBooking of [
    { ...b, payment: { choice: 'pay_now', status: 'paid' } },
    { ...b, payment: { choice: 'pay_later', status: 'paid' } },
    { ...b, status: 'in_service' },
  ]) assert.equal(latePayLaterDeadlinePassed(protectedBooking, deadline), false);
});
