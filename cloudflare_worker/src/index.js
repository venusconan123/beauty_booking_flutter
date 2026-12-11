import { handleScheduling, runVnpayExpiry, runLateArrivalExpiry } from './staff-scheduling.js';
const VNPAY_URL = 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html';
export const VNPAY_HOLD_MS = 3 * 60 * 1000;
const FIREBASE_SCOPE = 'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/identitytoolkit https://www.googleapis.com/auth/cloud-platform';

let cachedGoogleToken;

export default {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(Promise.allSettled([
      runVnpayExpiry(env, googleAccessToken).catch((error) => {
        console.error('Scheduled VNPAY expiry failed', error?.stack || error);
      }),
      runLateArrivalExpiry(env, googleAccessToken).then(result => {
        console.info('Late pay-later booking cleanup completed', result);
      }).catch((error) => {
        console.error('Scheduled late arrival expiry failed', error?.stack || error);
      }),
    ]));
  },
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return cors(new Response(null, { status: 204 }));

    try {
      const url = new URL(request.url);
      let response;

      if (url.pathname.startsWith('/api/scheduling/')) {
        response = await handleScheduling(request, env, { tokenProvider: googleAccessToken, verifyUser: verifyFirebaseUser });
      } else if (request.method === 'GET' && url.pathname === '/') {
        response = json({ service: 'men-hair-booking-vnpay', status: 'ok' });
      } else if (request.method === 'POST' && url.pathname === '/api/payments/create') {
        response = await createPayment(request, env);
      } else if (request.method === 'GET' && url.pathname === '/vnpay-ipn') {
        response = await handleIpn(url, env);
      } else if (request.method === 'GET' && url.pathname === '/vnpay-return') {
        response = await handleReturn(url, env);
      } else {
        response = json({ message: 'Không tìm thấy đường dẫn.' }, 404);
      }

      return cors(response);
    } catch (error) {
      console.error(error?.stack || error);
      return cors(json({ message: 'Máy chủ thanh toán gặp lỗi.' }, 500));
    }
  },
};

export function shouldCancelUnpaidVnpayBooking(booking, paymentStatus) {
  return paymentStatus === 'failed' && booking.status === 'pending' &&
    booking.payment?.choice === 'pay_now';
}

// A bank receipt may arrive after the slot was released. Preserve the
// receipt for reconciliation, but never confirm an expired reservation.
export function payNowDeadlinePassed(booking, order, now) {
  if (booking.status !== 'pending' || booking.payment?.choice !== 'pay_now') return false;
  const deadlines = [booking.payment?.expiresAt, order?.expiresAt]
    .filter(value => value instanceof Date && Number.isFinite(value.getTime()))
    .map(value => value.getTime());
  if (!deadlines.length && booking.createdAt instanceof Date &&
      Number.isFinite(booking.createdAt.getTime())) {
    deadlines.push(booking.createdAt.getTime() + VNPAY_HOLD_MS);
  }
  return !deadlines.length || now.getTime() >= Math.min(...deadlines);
}

export function latePayLaterDeadlinePassed(booking, now) {
  return ['pending', 'confirmed'].includes(booking.status) &&
    booking.payment?.choice === 'pay_later' &&
    ['unpaid', 'pending', 'failed'].includes(booking.payment?.status) &&
    !booking.payment?.receipt && !booking.payment?.paidAt &&
    !booking.startedAt && !booking.serviceStartedAt &&
    booking.appointmentAt instanceof Date &&
    Number.isFinite(booking.appointmentAt.getTime()) &&
    now.getTime() >= booking.appointmentAt.getTime() + 15 * 60 * 1000;
}

export function paymentDisposition(booking, order, paymentStatus, now, hasSchedule) {
  const deadlinePassed = payNowDeadlinePassed(booking, order, now);
  const cancelPendingPayNow = deadlinePassed ||
    shouldCancelUnpaidVnpayBooking(booking, paymentStatus);
  const latePayLater = latePayLaterDeadlinePassed(booking, now);
  const terminal = ['cancelled', 'completed'].includes(booking.status);
  const requiresReview = paymentStatus === 'paid' && (terminal || !hasSchedule || deadlinePassed || latePayLater);
  const refundRequired = paymentStatus === 'paid' &&
    (booking.status === 'cancelled' || deadlinePassed || latePayLater);
  return {
    deadlinePassed, cancelPendingPayNow, latePayLater, requiresReview, refundRequired,
    bookingStatus: cancelPendingPayNow || latePayLater ? 'cancelled'
      : hasSchedule ? bookingStatusAfterPayment(booking.status, paymentStatus) : booking.status,
  };
}

export function canPayBooking(booking) {
  return booking.status === 'confirmed' ||
    (booking.status === 'pending' && booking.payment?.choice === 'pay_now');
}

export function paymentCreationIsEnabled(control) {
  return control?.protocolVersion === 2 && control?.paymentCreationEnabled === true;
}

async function createPayment(request, env) {
  requireEnvironment(env);
  const identity = await verifyFirebaseUser(request, env);
  if (!identity) return json({ message: 'Phiên đăng nhập không hợp lệ.' }, 401);
  const control = await getDocument(env, 'app_settings/scheduling_v2');
  if (!paymentCreationIsEnabled(decodeFields(control?.fields || {}))) {
    return json({ message: 'Tạo thanh toán đang tạm dừng để bảo trì. Các IPN đã có vẫn được đối soát.' }, 503);
  }

  const userId = identity.userId;
  if (!identity.emailVerified) {
    const userDocument = await getDocument(env, `users/${userId}`);
    const profile = userDocument
      ? decodeFields(userDocument.fields || {})
      : {};
    if (!canUsePaymentAccount(identity, profile)) {
      return json({
        message: 'Bạn cần xác minh email trước khi thanh toán VNPAY.',
      }, 403);
    }
  }

  const body = await request.json().catch(() => ({}));
  const bookingId = String(body.bookingId || '').trim();
  if (!bookingId || bookingId.includes('/')) {
    return json({ message: 'Mã lịch hẹn không hợp lệ.' }, 400);
  }

  const bookingDocument = await getDocument(env, `bookings/${bookingId}`);
  if (!bookingDocument) return json({ message: 'Không tìm thấy lịch hẹn.' }, 404);

  const booking = decodeFields(bookingDocument.fields || {});
  if (booking.userId !== userId) {
    return json({ message: 'Bạn không có quyền thanh toán lịch này.' }, 403);
  }
  if (!canPayBooking(booking)) {
    return json({ message: 'Lịch hẹn này chưa thể thanh toán bằng VNPAY.' }, 409);
  }
  if (booking.payment?.status === 'paid') {
    return json({ message: 'Lịch hẹn đã được thanh toán.' }, 409);
  }

  const now = new Date();
  if (latePayLaterDeadlinePassed(booking, now)) {
    return json({ message: 'Lịch thanh toán tại salon đã quá 15 phút kể từ giờ hẹn.' }, 410);
  }
  const paymentChoice = booking.payment?.choice || 'pay_later';
  const storedExpiry = booking.payment?.expiresAt instanceof Date
    ? booking.payment.expiresAt : null;
  const createdAt = booking.createdAt instanceof Date ? booking.createdAt : null;
  const isNewPayNowBooking = booking.status === 'pending' && paymentChoice === 'pay_now';
  const expiresAt = isNewPayNowBooking
    ? storedExpiry || (createdAt
      ? new Date(createdAt.getTime() + VNPAY_HOLD_MS)
      : new Date(now.getTime() + VNPAY_HOLD_MS))
    : new Date(now.getTime() + VNPAY_HOLD_MS);
  if (expiresAt.getTime() <= now.getTime()) {
    return json({ message: 'Thời gian giữ chỗ 3 phút đã hết. Lịch hẹn sẽ được tự động hủy; vui lòng đặt lịch mới.' }, 410);
  }
  if (booking.payment?.status === 'pending' && booking.payment?.orderId &&
      booking.payment?.expiresAt instanceof Date && booking.payment.expiresAt > now) {
    return json({ message: 'Lịch hẹn đang có giao dịch VNPay chờ xử lý. Vui lòng hoàn tất giao dịch hiện tại.' }, 409);
  }

  const amount = Number(booking.totalPrice || 0);
  if (!Number.isSafeInteger(amount) || amount <= 0 || !Number.isSafeInteger(amount * 100)) {
    return json({ message: 'Số tiền thanh toán không hợp lệ.' }, 400);
  }

  const orderId = `${bookingId.replace(/[^A-Za-z0-9]/g, '').slice(0, 40)}${Date.now()}`;
  await createDocument(env, `payment_orders/${orderId}`, {
    bookingId,
    userId,
    amount,
    status: 'pending',
    expiresAt,
    createdAt: now,
  });

  await patchDocument(env, `bookings/${bookingId}`, {
    payment: {
      provider: 'vnpay',
      environment: 'sandbox',
      status: 'pending',
      choice: paymentChoice,
      amount,
      orderId,
      expiresAt,
    },
    updatedAt: now,
  }, bookingDocument.updateTime);

  const origin = new URL(request.url).origin;
  const parameters = {
    vnp_Version: '2.1.0',
    vnp_Command: 'pay',
    vnp_TmnCode: env.VNP_TMN_CODE,
    vnp_Amount: String(amount * 100),
    vnp_CurrCode: 'VND',
    vnp_TxnRef: orderId,
    vnp_OrderInfo: `Thanh toan lich hen ${bookingId}`,
    vnp_OrderType: 'other',
    vnp_Locale: 'vn',
    vnp_ReturnUrl: `${origin}/vnpay-return`,
    vnp_IpAddr: request.headers.get('CF-Connecting-IP') || '127.0.0.1',
    vnp_CreateDate: formatVietnamTime(now),
    vnp_ExpireDate: formatVietnamTime(expiresAt),
  };

  const query = sortedQuery(parameters);
  const secureHash = await hmacSha512(env.VNP_HASH_SECRET, query);
  return json({ paymentUrl: `${VNPAY_URL}?${query}&vnp_SecureHash=${secureHash}` });
}

async function handleIpn(url, env) {
  try {
    requireEnvironment(env);
    const result = await processVnpayResult(url, env);
    return json({ RspCode: result.code, Message: result.message });
  } catch (error) {
    console.error(error?.stack || error);
    return json({ RspCode: '99', Message: 'Unknown error' });
  }
}

async function handleReturn(url, env) {
  let successful = false;
  let needsReview = false;
  let message = 'Đang chờ hệ thống xác nhận giao dịch qua IPN. Hãy quay lại ứng dụng để xem trạng thái.';
  try {
    const parameters = Object.fromEntries(url.searchParams.entries());
    const receivedHash = String(parameters.vnp_SecureHash || '').toLowerCase();
    delete parameters.vnp_SecureHash;
    delete parameters.vnp_SecureHashType;
    const expectedHash = await hmacSha512(env.VNP_HASH_SECRET, sortedQuery(parameters));
    if (!receivedHash || !timingSafeEqual(receivedHash, expectedHash)) {
      message = 'Chữ ký kết quả không hợp lệ.';
    } else {
      const orderId = String(parameters.vnp_TxnRef || '');
      const orderDocument = await getDocument(env, `payment_orders/${orderId}`);
      const order = orderDocument ? decodeFields(orderDocument.fields || {}) : null;
      if (order?.status === 'paid') {
        // Also recognize older receipts where the review flag was only stored
        // on the booking, not on the order.
        const bookingDocument = await getDocument(env, `bookings/${order.bookingId}`);
        const booking = bookingDocument ? decodeFields(bookingDocument.fields || {}) : null;
        needsReview = order.requiresReview === true || order.refundRequired === true ||
          !booking || booking.status === 'cancelled' ||
          (booking.payment?.orderId === orderId &&
            (booking.payment.requiresReview === true || booking.payment.refundRequired === true));
        successful = !needsReview;
        message = needsReview
          ? 'Đã ghi nhận giao dịch nhưng lịch không được xác nhận. Quản trị viên cần đối soát khoản thanh toán.'
          : 'Giao dịch đã được IPN xác nhận và lưu vào hệ thống.';
      } else if (parameters.vnp_ResponseCode !== '00' || parameters.vnp_TransactionStatus !== '00') {
        const result = await processVnpayResult(url, env);
        message = result.bookingCancelled
          ? 'Giao dịch không thành công hoặc đã bị hủy. Lịch hẹn đã được hủy và khung giờ được giải phóng.'
          : 'Thanh toán không thành công hoặc đã bị hủy.';
      }
    }
  } catch (error) {
    console.error(error?.stack || error);
    message = 'Không thể xác minh kết quả giao dịch.';
  }

  return new Response(resultPage(successful, message, needsReview), {
    headers: { 'Content-Type': 'text/html; charset=UTF-8' },
  });
}

export async function processVnpayResult(url, env) {
  const parameters = Object.fromEntries(url.searchParams.entries());
  const receivedHash = String(parameters.vnp_SecureHash || '').toLowerCase();
  delete parameters.vnp_SecureHash;
  delete parameters.vnp_SecureHashType;

  const expectedHash = await hmacSha512(env.VNP_HASH_SECRET, sortedQuery(parameters));
  if (!receivedHash || !timingSafeEqual(receivedHash, expectedHash)) {
    return { code: '97', message: 'Invalid signature', paid: false };
  }
  if (parameters.vnp_TmnCode !== env.VNP_TMN_CODE) {
    return { code: '97', message: 'Invalid merchant', paid: false };
  }

  const orderId = String(parameters.vnp_TxnRef || '');
  const orderDocument = await getDocument(env, `payment_orders/${orderId}`);
  if (!orderDocument) return { code: '01', message: 'Order not found', paid: false };

  const order = decodeFields(orderDocument.fields || {});
  if (Number(parameters.vnp_Amount) !== Number(order.amount) * 100) {
    return { code: '04', message: 'Invalid amount', paid: false };
  }
  if (order.status === 'paid') {
    return { code: '02', message: 'Order already confirmed', paid: true };
  }
  if (!['pending', 'expired'].includes(order.status)) {
    return { code: '02', message: 'Order already processed', paid: false };
  }

  const bookingDocument = await getDocument(env, `bookings/${order.bookingId}`);
  if (!bookingDocument) return { code: '01', message: 'Booking not found', paid: false };
  const booking = decodeFields(bookingDocument.fields || {});
  const lateExpiredBooking = order.status === 'expired' &&
      booking.status === 'cancelled' && ['payment_timeout', 'late_arrival_timeout'].includes(booking.cancelReason) &&
      booking.payment?.status === 'expired' && booking.payment?.orderId === orderId;
  const activePayment = order.status === 'pending' &&
      booking.payment?.status === 'pending' && booking.payment?.orderId === orderId;
  if (booking.userId !== order.userId || (!activePayment && !lateExpiredBooking) ||
      Number(booking.totalPrice) !== Number(order.amount)) {
    return { code: '02', message: 'Booking no longer payable', paid: false };
  }

  const paid = parameters.vnp_ResponseCode === '00' &&
      parameters.vnp_TransactionStatus === '00';
  if (lateExpiredBooking && !paid) {
    return { code: '02', message: 'Booking payment already expired', paid: false };
  }
  const now = new Date();
  const payment = {
    provider: 'vnpay',
    environment: 'sandbox',
    status: paid ? 'paid' : 'failed',
    choice: booking.payment?.choice || 'pay_later',
    amount: Number(order.amount),
    orderId,
    transactionNo: String(parameters.vnp_TransactionNo || ''),
    bankCode: String(parameters.vnp_BankCode || ''),
    responseCode: String(parameters.vnp_ResponseCode || ''),
  };
  if (paid) payment.paidAt = now;
  const deadline = booking.payment?.expiresAt || order.expiresAt;
  if (deadline instanceof Date) payment.expiresAt = deadline;

  const disposition = await commitPayment(
    env,
    bookingDocument,
    orderDocument,
    order,
    booking,
    payment,
    now,
  );

  return {
    code: '00',
    message: 'Confirm success',
    paid,
    bookingCancelled: disposition.bookingStatus === 'cancelled',
    requiresReview: disposition.requiresReview,
  };
}

export function canUsePaymentAccount(identity, profile) {
  return identity?.emailVerified === true ||
    profile?.requiresEmailVerification !== true;
}

async function verifyFirebaseUser(request, env) {
  const authorization = request.headers.get('Authorization') || '';
  const idToken = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  if (!idToken) return null;

  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(env.FIREBASE_WEB_API_KEY)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    },
  );
  if (!response.ok) return null;
  const data = await response.json();
  const user = data.users?.[0];
  if (!user?.localId || user.disabled === true) return null;
  return {
    userId: user.localId,
    emailVerified: user.emailVerified === true,
  };
}

async function googleAccessToken(env) {
  if (cachedGoogleToken && cachedGoogleToken.expiresAt > Date.now() + 60_000) {
    return cachedGoogleToken.value;
  }

  const account = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64Url(JSON.stringify({
    iss: account.client_email,
    scope: FIREBASE_SCOPE,
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  }));
  const unsigned = `${header}.${claims}`;
  const key = await importPrivateKey(account.private_key);
  const signature = await crypto.subtle.sign(
    { name: 'RSASSA-PKCS1-v1_5' },
    key,
    new TextEncoder().encode(unsigned),
  );
  const assertion = `${unsigned}.${base64UrlBytes(new Uint8Array(signature))}`;

  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  if (!response.ok) {
    const value = await response.json().catch(() => ({}));
    const error = new Error('Google OAuth failed');
    error.code = `oauth/${String(value.error || response.status).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64)}`;
    throw error;
  }
  const data = await response.json();
  cachedGoogleToken = {
    value: data.access_token,
    expiresAt: Date.now() + Number(data.expires_in || 3600) * 1000,
  };
  return cachedGoogleToken.value;
}

async function queryDocuments(env, collectionId, field, value) {
  const account = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);
  const token = await googleAccessToken(env);
  const response = await fetch(
    `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(account.project_id)}/databases/(default)/documents:runQuery`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId }],
          where: { fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: encodeValue(value) } },
        },
      }),
    },
  );
  if (!response.ok) throw new Error(`Firestore query failed: ${await response.text()}`);
  return (await response.json()).filter((row) => row.document).map((row) => row.document);
}

async function getDocument(env, path) {
  const account = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);
  const token = await googleAccessToken(env);
  const response = await fetch(firestoreUrl(account.project_id, path), {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Firestore GET failed: ${await response.text()}`);
  return response.json();
}

async function createDocument(env, path, data) {
  const account = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);
  const token = await googleAccessToken(env);
  const response = await fetch(`${firestoreUrl(account.project_id, path)}?currentDocument.exists=false`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ fields: encodeFields(data) }),
  });
  if (!response.ok) throw new Error(`Firestore create failed: ${await response.text()}`);
}

async function patchDocument(env, path, data, updateTime) {
  const account = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);
  const token = await googleAccessToken(env);
  const masks = Object.keys(data)
    .map((field) => `updateMask.fieldPaths=${encodeURIComponent(field)}`)
    .join('&');
  const precondition = updateTime ? `&currentDocument.updateTime=${encodeURIComponent(updateTime)}` : '';
  const response = await fetch(`${firestoreUrl(account.project_id, path)}?${masks}${precondition}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ fields: encodeFields(data) }),
  });
  if (!response.ok) throw new Error(`Firestore PATCH failed: ${await response.text()}`);
}

export function bookingStatusAfterPayment(currentStatus, paymentStatus) {
  return paymentStatus === 'paid' && ['pending', 'confirmed'].includes(currentStatus)
    ? 'confirmed' : currentStatus;
}

export function paymentNotification(booking, paymentStatus) {
  if (paymentStatus !== 'paid') return null;
  const salonName = booking.salonName || 'salon';
  return {
    type: 'payment_confirmed',
    title: 'Thanh toán VNPAY thành công',
    message: `Lịch hẹn tại ${salonName} đã được thanh toán và tự động xác nhận.`,
    salonId: booking.salonId || '',
    salonName,
  };
}

async function commitPayment(
  env,
  bookingDocument,
  orderDocument,
  order,
  booking,
  payment,
  now,
) {
  const account = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);
  const token = await googleAccessToken(env);
  const bookingName = bookingDocument.name;
  const orderName = orderDocument.name;
  const hasSchedule = typeof booking.barberId === 'string' &&
    /^[A-Za-z0-9_-]{1,128}$/.test(booking.barberId) &&
    booking.appointmentAt instanceof Date && Number.isFinite(booking.appointmentAt.getTime());
  const disposition = paymentDisposition(booking, order, payment.status, now, hasSchedule);
  const { deadlinePassed, cancelPendingPayNow, latePayLater, bookingStatus } = disposition;
  if (disposition.requiresReview) payment.requiresReview = true;
  if (disposition.refundRequired) payment.refundRequired = true;
  let guardDocument;
  let guardName;
  if (hasSchedule) {
    const day = new Date(booking.appointmentAt.getTime() + 7 * 3600000).toISOString().slice(0, 10);
    const guardPath = `employee_days/${booking.barberId}_${day}`;
    guardDocument = await getDocument(env, guardPath);
    guardName = `${bookingName.slice(0, bookingName.indexOf('/bookings/'))}/${guardPath}`;
  }
  const bookingFields = { payment, status: bookingStatus, updatedAt: now };
  const bookingFieldPaths = ['payment', 'status', 'updatedAt'];
  if (cancelPendingPayNow) {
    bookingFields.cancelReason = deadlinePassed ? 'payment_timeout' : 'vnpay_cancelled';
    bookingFields.cancelledAt = now;
    bookingFieldPaths.push('cancelReason', 'cancelledAt');
    if (deadlinePassed) {
      bookingFields.expiredAt = now;
      bookingFieldPaths.push('expiredAt');
    }
  }
  if (latePayLater) {
    Object.assign(bookingFields, { cancelReason: 'late_arrival_timeout', cancellationReason: 'late_arrival_timeout', cancelledAt: now, cancelledBy: 'system', autoCancelled: true });
    bookingFieldPaths.push('cancelReason', 'cancellationReason', 'cancelledAt', 'cancelledBy', 'autoCancelled');
  }
  const writes = [
    {
      update: {
        name: bookingName,
        fields: encodeFields(bookingFields),
      },
      updateMask: { fieldPaths: bookingFieldPaths },
      currentDocument: { updateTime: bookingDocument.updateTime },
    },
    {
      update: {
        name: orderName,
        fields: encodeFields({
          status: payment.status,
          responseCode: payment.responseCode,
          transactionNo: payment.transactionNo,
          requiresReview: disposition.requiresReview,
          refundRequired: disposition.refundRequired,
          updatedAt: now,
        }),
      },
      updateMask: { fieldPaths: ['status', 'responseCode', 'transactionNo', 'requiresReview', 'refundRequired', 'updatedAt'] },
      currentDocument: { updateTime: orderDocument.updateTime },
    },
  ];
  if (guardName) writes.push({
    update: { name: guardName, fields: encodeFields({
      version: Number(decodeFields(guardDocument?.fields || {}).version || 0) + 1,
      updatedAt: now,
    }) },
    ...(guardDocument ? { updateMask: { fieldPaths: ['version', 'updatedAt'] } } : {}),
    currentDocument: guardDocument ? { updateTime: guardDocument.updateTime } : { exists: false },
  });
  if (cancelPendingPayNow || latePayLater) {
    const slots = await queryDocuments(env, 'booking_slots', 'bookingId', order.bookingId);
    for (const slot of slots) {
      if (decodeFields(slot.fields || {}).state === 'released') continue;
      writes.push({
        update: { name: slot.name, fields: encodeFields({ state: 'released', releasedAt: now }) },
        updateMask: { fieldPaths: ['state', 'releasedAt'] },
        currentDocument: { updateTime: slot.updateTime },
      });
    }
  }
  const documentsRoot = bookingName.slice(0, bookingName.indexOf('/bookings/'));
  const orderKey = orderName.split('/').at(-1);
  writes.push({
    update: { name: `${documentsRoot}/audit_events/payment_${orderKey}`, fields: encodeFields({
      action: 'payment.record', actorType: 'vnpay-worker', bookingId: order.bookingId,
      orderId: orderKey, beforeStatus: booking.status, afterStatus: bookingStatus,
      paymentStatus: payment.status, requiresReview: payment.requiresReview === true, createdAt: now,
    }) },
    currentDocument: { exists: false },
  });
  const notification = paymentNotification(booking, payment.status);
  const cancellationNotification = latePayLater ? {
    type: 'booking_cancelled', title: 'Lịch hẹn đã tự động hủy',
    message: 'Lịch hẹn đã quá 15 phút. Khung giờ đã được giải phóng.',
    salonId: booking.salonId || '', salonName: booking.salonName || '',
  } : cancelPendingPayNow ? {
    type: deadlinePassed ? 'booking_payment_expired' : 'booking_cancelled',
    title: deadlinePassed ? 'Lịch hẹn đã hủy do hết thời gian thanh toán' : 'Đặt lịch đã hủy',
    message: deadlinePassed
      ? `Lịch hẹn tại ${booking.salonName ?? 'salon'} đã hết thời gian giữ chỗ 3 phút. Khung giờ được giải phóng.`
      : `Giao dịch VNPay không thành công hoặc đã bị hủy. Lịch hẹn tại ${booking.salonName ?? 'salon'} đã được hủy và khung giờ được giải phóng.`,
    salonId: booking.salonId,
    salonName: booking.salonName ?? '',
  } : null;
  if ((notification || cancellationNotification) && order.userId) {
    const documentsRoot = bookingName.slice(0, bookingName.indexOf('/bookings/'));
    const safeOrderId = String(payment.orderId || 'payment')
      .replace(/[^A-Za-z0-9_-]/g, '')
      .slice(0, 120);
    writes.push({
      update: {
        name: `${documentsRoot}/users/${order.userId}/notifications/vnpay_${safeOrderId}`,
        fields: encodeFields({
          ...(cancellationNotification || notification),
          ...(payment.requiresReview ? {
            type: 'payment_review', title: 'Đã nhận kết quả thanh toán, cần đối soát',
            message: disposition.refundRequired
              ? 'Đã ghi nhận giao dịch VNPay nhưng lịch hẹn đã hủy. Vui lòng liên hệ quản trị viên để đối soát và xử lý hoàn tiền; lịch không được khôi phục.'
              : 'Thanh toán đã được ghi nhận. Trạng thái lịch hẹn được giữ nguyên để quản trị viên đối soát.',
          } : {}),
          bookingId: order.bookingId,
          createdAt: now,
        }),
      },
      currentDocument: { exists: false },
    });
  }
  const response = await fetch(
    `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(account.project_id)}/databases/(default)/documents:commit`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ writes }),
    },
  );
  if (!response.ok) throw new Error(`Firestore commit failed: ${await response.text()}`);
  return disposition;
}

function firestoreUrl(projectId, path) {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/${path.split('/').map(encodeURIComponent).join('/')}`;
}

function encodeFields(object) {
  return Object.fromEntries(Object.entries(object).map(([key, value]) => [key, encodeValue(value)]));
}

function encodeValue(value) {
  if (value instanceof Date) return { timestampValue: value.toISOString() };
  if (value === null) return { nullValue: null };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  if (Array.isArray(value)) return { arrayValue: { values: value.map(encodeValue) } };
  if (typeof value === 'object') return { mapValue: { fields: encodeFields(value) } };
  return { stringValue: String(value) };
}

function decodeFields(fields) {
  return Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, decodeValue(value)]));
}

function decodeValue(value) {
  if ('stringValue' in value) return value.stringValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return Number(value.doubleValue);
  if ('booleanValue' in value) return value.booleanValue;
  if ('timestampValue' in value) return new Date(value.timestampValue);
  if ('nullValue' in value) return null;
  if ('mapValue' in value) return decodeFields(value.mapValue.fields || {});
  if ('arrayValue' in value) return (value.arrayValue.values || []).map(decodeValue);
  return null;
}

export function sortedQuery(parameters) {
  const query = new URLSearchParams();
  Object.keys(parameters)
    .filter((key) => parameters[key] !== undefined && parameters[key] !== null && parameters[key] !== '')
    .sort()
    .forEach((key) => query.append(key, String(parameters[key])));
  return query.toString();
}

export async function hmacSha512(secret, data) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-512' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function timingSafeEqual(first, second) {
  if (first.length !== second.length) return false;
  let difference = 0;
  for (let index = 0; index < first.length; index++) {
    difference |= first.charCodeAt(index) ^ second.charCodeAt(index);
  }
  return difference === 0;
}

export function formatVietnamTime(date) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }).formatToParts(date).filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]),
  );
  return `${parts.year}${parts.month}${parts.day}${parts.hour}${parts.minute}${parts.second}`;
}

function base64Url(text) {
  return base64UrlBytes(new TextEncoder().encode(text));
}

function base64UrlBytes(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

async function importPrivateKey(pem) {
  const base64 = pem.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, '');
  const binary = atob(base64);
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  return crypto.subtle.importKey(
    'pkcs8',
    bytes,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
}

function requireEnvironment(env) {
  for (const name of ['VNP_TMN_CODE', 'VNP_HASH_SECRET', 'FIREBASE_WEB_API_KEY', 'FIREBASE_SERVICE_ACCOUNT_JSON']) {
    if (!env[name]) throw new Error(`Missing environment variable: ${name}`);
  }
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=UTF-8' },
  });
}

function cors(response) {
  const headers = new Headers(response.headers);
  headers.set('Access-Control-Allow-Origin', '*');
  headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  return new Response(response.body, { status: response.status, headers });
}

function resultPage(successful, message, needsReview = false) {
  const color = needsReview ? '#a16207' : successful ? '#15803d' : '#b91c1c';
  const title = needsReview ? 'Thanh toán cần đối soát' : successful ? 'Thanh toán thành công' : 'Thanh toán chưa thành công';
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>body{font-family:Arial,sans-serif;background:#f7f8fc;display:grid;place-items:center;min-height:100vh;margin:0}.card{background:#fff;border-radius:18px;padding:34px;box-shadow:0 12px 36px #0002;text-align:center;max-width:480px}h1{color:${color}}p{line-height:1.5;color:#475569}</style></head><body><main class="card"><h1>${title}</h1><p>${escapeHtml(message)}</p><p>Bạn có thể đóng trang này và quay lại ứng dụng.</p></main></body></html>`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>'"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[character]);
}
