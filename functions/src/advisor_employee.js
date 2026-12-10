'use strict';

const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[đĐ]/g, 'd').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const wordsInclude = (text, name) => (` ${normalize(text)} `).includes(` ${normalize(name)} `);

function historyQuestion(message) {
  const text = normalize(message);
  return /lich su|(?:da|tung) (?:lam|thuc hien|phuc vu|hoan thanh|uon|nhuom|cat)|(?:bao nhieu|so) (?:luot|ca|lich|khach) (?:da |hoan thanh|phuc vu)|hoan thanh (?:bao nhieu|may)|kinh nghiem thuc te/.test(text);
}

function profileQuestion(message) {
  return /bao nhieu nam|kinh nghiem|danh gia|chuyen mon|the manh|gioi thieu|thong tin/.test(normalize(message));
}

function rankingQuestion(message) {
  const text = normalize(message);
  return /nhan vien|tho|\bai\b|xep hang|top/.test(text) &&
    /hoan thanh|da lam|lam nhieu|phuc vu|so luot|so lich/.test(text) &&
    /nhieu nhat|cao nhat|nhieu .*nhat|xep hang|top|so sanh/.test(text);
}

function rankingFollowup(message) {
  const text = normalize(message);
  return /^(?:tat ca|tat ca dich vu|toan bo dich vu|trong hom nay|hom nay|hom qua|tuan nay|thang nay|toan bo|toan bo thoi gian|ca ba chi nhanh|tat ca chi nhanh)(?: thi sao)?$/.test(text) ||
    /^(?:con |the con |dich vu |ngay |tu ngay |tu )/.test(text) ||
    /^(?:uon|cat|nhuom|goi|tao kieu)(?: toc)?(?: thi sao)?$/.test(text);
}

function historyFollowup(message, context) {
  if (context.topic !== 'history') return false;
  const text = normalize(message);
  if (/^(?:trong )?(?:hom nay|hom qua|tuan nay|thang nay|toan bo|toan bo thoi gian)(?: thi sao)?$/.test(text) ||
      /^(?:trong ngay|ngay|tu ngay|tu) \d/.test(text)) return true;
  if (/gia|bao nhieu tien|lich trong|gio trong|ranh|ca lam|ngay mai|hom nay|\bngay\b|\bgio\b|\d/.test(text)) return false;
  return /^(?:con |the con |ve )/.test(text) || /^(?:dich vu )?(?:uon|cat|nhuom|goi|tao kieu)(?: toc)?(?: thi sao)?$/.test(text);
}

function referencedEmployee(message, profiles, context) {
  const fullNames = profiles.filter(p => wordsInclude(message, p.name));
  if (fullNames.length) return fullNames.length === 1 ? fullNames[0] : null;
  const text = normalize(message);
  const options = (context.employeeOptions || []).map(o => profiles.find(p => p.id === o.employeeId && p.name === o.name)).filter(Boolean);
  const ordinal = /nguoi dau tien|tho dau tien|nguoi thu 1/.test(text) ? 0 : /nguoi thu hai|nguoi thu 2|tho thu hai/.test(text) ? 1 : null;
  if (ordinal !== null) return options[ordinal] || null;
  const shortReference = text.replace(/^(?:con|the con|ve) /, '').replace(/^(?:anh|chi|tho|nhan vien|ban) /, '');
  const shortNames = profiles.filter(p => {
    const last = normalize(p.name).split(' ').at(-1);
    return last?.length >= 3 && !['cat', 'uon', 'nhuom', 'goi', 'toc', 'tho', 'viec', 'ban'].includes(last) &&
      (shortReference === last || shortReference.startsWith(`${last} `));
  });
  if (shortNames.length) return shortNames.length === 1 ? shortNames[0] : null;
  if (/^(?:con|the con|ve) /.test(text) && !/^(?:con|the con|ve) (?:dich vu )?(?:uon|cat|nhuom|goi|tao kieu|lich su)\b/.test(text)) return null;
  // An explicit new name must never silently resolve to the previous employee.
  const refersBack = /anh ay|anh do|chi ay|chi do|ban ay|ban do|tho do|tho nay|nhan vien do|nhan vien nay|nguoi nay|nguoi do/.test(text);
  if (refersBack || historyFollowup(message, context) || /^(?:da |tung |lich su |so luot )/.test(text) || /^(?:trong )?(?:mai|ngay mai|hom nay|hom qua|tuan nay|thang nay|toan bo|toan bo thoi gian|buoi (?:sang|chieu|toi))(?: thi sao)?$/.test(text) ||
      context.topic === 'history' && /^(?:trong ngay|ngay|tu ngay|tu) \d/.test(text)) {
    return profiles.find(p => p.id === context.employeeId && p.name === context.employeeName) ||
      (options.length === 1 ? options[0] : null);
  }
  return null;
}

function mentionedServices(message, services) {
  const text = normalize(message);
  return services.filter(service => {
    const name = normalize(service.name);
    const keyword = ['uon', 'nhuom', 'cat', 'goi', 'tao kieu', 'cham soc'].find(key => name.includes(key));
    return wordsInclude(text, name) || (keyword && wordsInclude(text, keyword));
  }).map(s => s.id);
}

function historyPeriod(message, now, dateKey, dayStart) {
  const text = normalize(message), today = dateKey(now);
  const format = key => key.split('-').reverse().join('/');
  const dateMatches = [...message.matchAll(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b|\b(\d{1,2})[\/-](\d{1,2})(?:[\/-](\d{4}))?\b/g)];
  const explicit = dateMatches.map(m => m[1] ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` :
    `${m[6] || today.slice(0, 4)}-${m[5].padStart(2, '0')}-${m[4].padStart(2, '0')}`);
  if (explicit.length) {
    try { explicit.forEach(day => dayStart(day)); } catch (_) { return null; }
    if (explicit.some(day => day > today) || explicit.length > 2 || explicit.length === 2 && !/\btu\b.*\bden\b/.test(text)) return null;
    const from = explicit[0], through = explicit.at(-1);
    if (from > through) return null;
    return { from, through, label: from === through ? `ngày ${format(from)}` : `từ ${format(from)} đến ${format(through)} (giờ Việt Nam)` };
  }
  if (/hom qua/.test(text)) {
    const day = dateKey(dayStart(today) - 1);
    return { from: day, through: day, label: `ngày ${day.split('-').reverse().join('/')}` };
  }
  if (/hom nay/.test(text)) return { from: today, through: today, label: 'hôm nay (giờ Việt Nam)' };
  if (/thang nay/.test(text)) return { from: `${today.slice(0, 7)}-01`, through: today, label: 'tháng này (giờ Việt Nam)' };
  if (/tuan nay/.test(text)) {
    const weekday = new Date(`${today}T12:00:00Z`).getUTCDay() || 7;
    return { from: dateKey(dayStart(today) - (weekday - 1) * 86400000), through: today, label: 'tuần này (giờ Việt Nam)' };
  }
  // Unsupported periods require clarification, never silently substitute all-time.
  if (/\bngay\s+\d|thang truoc|tuan truoc|nam ngoai|tu ngay|den ngay/.test(text) || /\d{1,2}[\/-]\d{1,2}|\d{4}-\d{2}-\d{2}/.test(message)) return null;
  return { from: null, through: null, label: 'toàn bộ lịch sử được ghi nhận' };
}

async function completedServices(db, employee, services, { now, period, filterIds = [], branchIds }) {
  const snapshot = await db.collection('bookings').where('barberId', '==', employee.id)
    .select('barberId', 'salonId', 'status', 'appointmentAt', 'services', 'demoFixture').limit(501).get();
  const partial = snapshot.docs.length > 500;
  const counts = new Map();
  let completedAppointments = 0, unknownServiceAppointments = 0;
  for (const document of snapshot.docs.slice(0, 500)) {
    const booking = document.data();
    const timestamp = booking.appointmentAt?.toMillis?.();
    if (booking.barberId !== employee.id || booking.status !== 'completed' || booking.demoFixture ||
        !branchIds.includes(booking.salonId) || !Number.isFinite(timestamp) || timestamp > now) continue;
    const key = new Date(timestamp + 7 * 3600000).toISOString().slice(0, 10);
    if ((period.from && key < period.from) || (period.through && key > period.through)) continue;
    const matched = new Map();
    let unknownService = false;
    for (const item of Array.isArray(booking.services) ? booking.services : []) {
      const service = services.find(s => s.id === item?.id || normalize(s.name) === normalize(item?.name));
      if (service) matched.set(service.id, service);
      else unknownService = true;
    }
    if (!matched.size || unknownService) unknownServiceAppointments++;
    if (filterIds.length && !filterIds.some(id => matched.has(id))) continue;
    completedAppointments++;
    for (const service of matched.values()) {
      if (filterIds.length && !filterIds.includes(service.id)) continue;
      const row = counts.get(service.id) || { serviceId: service.id, name: service.name, count: 0 };
      row.count++; counts.set(service.id, row);
    }
  }
  return { employeeId: employee.id, name: employee.name, completedAppointments, unknownServiceAppointments,
    completedServiceCount: [...counts.values()].reduce((sum, row) => sum + row.count, 0),
    partial, scope: period.label, services: [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'vi')) };
}

module.exports = { normalize, historyQuestion, profileQuestion, historyFollowup, referencedEmployee, mentionedServices, historyPeriod, completedServices, rankingQuestion, rankingFollowup };
