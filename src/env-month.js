'use strict';
// QF 14-01 – dựng bảng 1 tháng của 1 khu vực. Hàm THUẦN, dùng chung cho bản in, Excel và trang khu vực.
const { addDays, addMonths, fmtDate } = require('./helpers');
const { isWorkday } = require('./maint-tasks');
const E = require('./env');

const MISSING = 'Thiếu số liệu', OFF = 'Không làm việc';

// readings: cũ → mới, có date ('YYYY-MM-DD'), time ('HH:MM'); devices: mọi dòng env_area_devices; off: Map ngày → lý do.
function buildMonth({ month, area, devices, readings, cal, off = new Map(), today, hour }) {
  const from = `${month}-01`, to = addDays(addMonths(from, 1), -1), min = area.min_readings_per_day;
  const start = devices.map((d) => d.from_date).sort()[0] || null; // chưa theo dõi trên phần mềm thì không tính là thiếu
  const by = new Map();
  readings.forEach((r) => { if (!by.has(r.date)) by.set(r.date, []); by.get(r.date).push(r); });
  const days = [];
  let missingDays = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const rs = by.get(d) || [], work = isWorkday(d, cal) && !off.has(d), tracked = !!start && d >= start && (d < today || (d === today && hour >= E.REMIND.second));
    const missing = work && tracked && rs.length < min;
    if (missing) missingDays += 1;
    const rows = rs.map((r) => ({ r, note: E.noteOf(r) }));
    while (rows.length < min) rows.push({ r: null, note: missing ? MISSING : !work && !rs.length && !rows.length ? (off.get(d) ? `${OFF} (${off.get(d)})` : OFF) : '' });
    days.push({ date: d, day: Number(d.slice(8)), work, missing, rows });
  }
  const used = new Set(readings.map((r) => r.area_device_id));
  const devs = devices.filter((x) => used.has(x.id) || (x.from_date <= to && (!x.to_date || (x.to_date >= from && x.to_date >= x.from_date)))).sort((a, b) => (a.from_date === b.from_date ? a.id - b.id : a.from_date < b.from_date ? -1 : 1));
  // Giới hạn đã dùng để đánh giá: mỗi bộ (thiết bị, giới hạn) một dòng; chưa có số liệu thì lấy giới hạn hiện tại.
  const heads = devs.map((x) => {
    const ls = readings.filter((r) => r.area_device_id === x.id).map((r) => JSON.stringify(E.limitsOf({ ...r.limits, rh_controlled: r.limits.rh_min !== null })));
    const sets = ls.length ? [...new Set(ls)].map((s) => JSON.parse(s)) : [E.limitsOf(area)];
    return { ...x, period: devs.length > 1 ? `${x.from_date > from ? `từ ${fmtDate(x.from_date)}` : `từ ${fmtDate(from)}`} đến ${fmtDate(x.to_date && x.to_date < to ? x.to_date : to)}` : '', lines: sets.map((L) => E.lines(E.bounds(L, x))) };
  });
  const L = readings.length ? readings[readings.length - 1].limits : E.limitsOf(area);
  return { month, from, to, days, heads, L, rh: readings.some((r) => r.rh_true !== null) || (L.rh_min !== null && L.rh_min !== undefined), stats: { ...E.stats(readings), missingDays }, watchers: [...new Set(readings.map((r) => r.by).filter(Boolean))] };
}

// Còn ngày làm việc nào sau hôm nay trong tháng không (chưa hết tháng thì chưa xem xét được).
function monthClosed(month, today, cal, off = new Map()) {
  const to = addDays(addMonths(`${month}-01`, 1), -1);
  for (let d = addDays(today, 1); d <= to; d = addDays(d, 1)) if (isWorkday(d, cal) && !off.has(d)) return false;
  return true;
}

function statText(s) {
  const t = (x, u) => (x ? `nhỏ nhất ${E.mean1(x.min)}; lớn nhất ${E.mean1(x.max)}; trung bình ${E.mean1(x.mean)} ${u}` : 'chưa có số liệu');
  return [`Số lần theo dõi: ${s.n}`, `Nhiệt độ thực: ${t(s.temp, '°C')}`, ...(s.rh ? [`Độ ẩm thực: ${t(s.rh, '%RH')}`] : []), `Số lần Cần chú ý: ${s.warn}; số lần Không đạt: ${s.fail}; số ngày thiếu số liệu: ${s.missingDays}`];
}

module.exports = { buildMonth, monthClosed, statText, MISSING, OFF };
