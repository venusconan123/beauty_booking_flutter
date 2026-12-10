'use strict';
// Read-only live chatbot regression. Only a temporary Auth user is created;
// finally removes it. No booking, roster, review or payment is changed.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const apiKey = fs.readFileSync(path.join(__dirname, '../lib/firebase_options.dart'), 'utf8').match(/apiKey:\s*'([^']+)'/)?.[1];
const identity = 'https://identitytoolkit.googleapis.com/v1/accounts';
const base = 'https://men-hair-booking-vnpay.venusconan23.workers.dev/api/scheduling';
async function post(url, body, token) {
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body), signal: AbortSignal.timeout(60000) });
  const result = await response.json();
  assert.ok(response.ok, `HTTP ${response.status}: ${result.error?.message || 'request failed'}`);
  return result;
}
async function main() {
  let token;
  try {
    assert.ok(apiKey, 'Firebase web configuration missing');
    token = (await post(`${identity}:signUp?key=${apiKey}`, {
      email: `ai-history-${crypto.randomUUID()}@example.test`,
      password: crypto.randomBytes(24).toString('base64url'), returnSecureToken: true,
    })).idToken;
    const checks = [];
    const ask = async (message, context = {}) => {
      const reply = (await post(`${base}/askSalonAssistant`, { data: { message, context } }, token)).result;
      assert.equal(reply.source, 'firebase-live');
      assert.ok(!/"(?:phone|email|userId|bookings|customerName)"\s*:/.test(JSON.stringify(reply)), 'No private customer fields');
      checks.push({ question: message, topic: reply.context.topic, message: reply.message,
        availabilityStatus: reply.availabilityStatus, recommendations: reply.recommendations.length });
      return reply;
    };
    if (process.argv.includes('--ranking')) {
      let reply = await ask('nhân viên nào hoàn thành nhiều dịch vụ nhất', { salonId: 'salon_01' });
      assert.equal(reply.context.topic, 'ranking');
      for (const message of ['tất cả', 'tất cả dịch vụ', 'Cả ba chi nhánh']) {
        reply = await ask(message, reply.context);
        assert.equal(reply.context.topic, 'ranking');
        assert.equal(reply.wording, 'verified');
        assert.deepEqual(reply.context.serviceIds, []);
      }
      assert.equal(reply.context.salonId, null);
      if (reply.employeeHistory.length) {
        const leader = reply.employeeHistory[0];
        const history = await ask(`${leader.name} đã làm những dịch vụ nào?`, reply.context);
        assert.equal(history.context.topic, 'history');
        assert.equal(history.employeeHistory[0].completedServiceCount, leader.completedServiceCount);
      }
      console.log(JSON.stringify({ project: 'men-hair-booking', checks, bookingOrRosterWrites: false }, null, 2));
      return;
    }
    const expertise = await ask('Nhân viên nào uốn tóc đẹp ở chi nhánh Nguyễn Văn Linh?');
    assert.ok(expertise.recommendations.some(p => p.name === 'Võ Thành'));
    const history = await ask('Võ Thành đã làm 1 dịch vụ nào chưa?', expertise.context);
    assert.equal(history.context.topic, 'history');
    assert.equal(history.wording, 'verified');
    assert.equal(history.employeeHistory[0].name, 'Võ Thành');
    assert.ok(Number.isInteger(history.employeeHistory[0].completedAppointments));
    const employeeId = history.employeeHistory[0].employeeId;
    const today = await ask('Trong hôm nay', history.context);
    assert.equal(today.context.topic, 'history');
    assert.equal(today.employeeHistory[0].employeeId, employeeId);
    const profile = await ask('Anh ấy có bao nhiêu năm kinh nghiệm và chuyên môn gì?', today.context);
    assert.equal(profile.context.topic, 'profile');
    assert.equal(profile.recommendations[0].employeeId, employeeId);
    const schedule = await ask('Anh ấy ngày mai còn trống để uốn tóc không?', profile.context);
    assert.equal(schedule.context.employeeName, 'Võ Thành');
    assert.ok(schedule.recommendations.every(p => p.employeeId === employeeId));
    assert.ok(['schedule', 'recommend'].includes(schedule.context.topic));
    if (!schedule.recommendations.length) {
      assert.equal(schedule.wording, 'verified');
      assert.ok(/chưa/.test(schedule.message));
    }
    console.log(JSON.stringify({ project: 'men-hair-booking', checks, bookingOrRosterWrites: false }, null, 2));
  } finally {
    if (token) {
      await post(`${identity}:delete?key=${apiKey}`, { idToken: token });
      console.log('Temporary chatbot-check account removed.');
    }
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
