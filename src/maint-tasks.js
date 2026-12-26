'use strict';
// D7.3 – Lịch việc bảo trì theo thiết bị. Hàm THUẦN: không đọc CSDL, không đọc đồng hồ.
// Ngày là chuỗi YYYY-MM-DD theo giờ Việt Nam.
const { addDays, addMonths } = require('./helpers');

const FREQ = { ngay: 'Hằng ngày', tuan: 'Hằng tuần', '6_thang': '6 tháng', nam: 'Hằng năm', su_kien: 'Khi có sự kiện' };
const KIND = { tick: 'Đánh dấu', so: 'Nhập số' };
// Lịch làm việc mặc định (PTN chốt 26/12/2026): T2–T7, nhắc sau 17:00. Sửa ở trang Cấu hình.
const CALENDAR = { workdays: [1, 2, 3, 4, 5, 6], late_hour: 17, lookback_days: 7, holidays: [] };

const weekday = (d) => new Date(`${d}T00:00:00Z`).getUTCDay(); // 0 = Chủ nhật
const isHoliday = (d, cal) => (cal.holidays || []).some((x) => d >= x.from && d <= x.to);
const isWorkday = (d, cal = CALENDAR, idle = new Set()) => cal.workdays.includes(weekday(d)) && !isHoliday(d, cal) && !idle.has(d);
function nextWorkday(d, cal, idle) {
  let x = d;
  for (let i = 0; i < 400 && !isWorkday(x, cal, idle); i += 1) x = addDays(x, 1);
  return x;
}

// task: { frequency, start_date, last_done_date }; dates: Set ngày đã làm; idle: Set ngày không sử dụng máy.
// → { state: 'ok' | 'todo' | 'overdue' | 'unknown' | 'none', due, missing: [ngày], last }
function taskState(task, { today, hour, cal = CALENDAR, idle = new Set(), dates = new Set() }) {
  const done = [...dates].filter((d) => d <= today).sort();
  const last = done[done.length - 1] || null;
  const late = hour >= cal.late_hour;
  if (task.frequency === 'su_kien') return { state: 'none', due: null, missing: [], last };
  if (task.frequency === 'ngay') {
    const from = [addDays(today, -cal.lookback_days), task.start_date].filter(Boolean).sort().pop();
    const missing = [];
    for (let d = from; d <= today; d = addDays(d, 1)) if (isWorkday(d, cal, idle) && !dates.has(d)) missing.push(d);
    const past = missing.filter((d) => d < today);
    const now = missing.includes(today);
    return { state: past.length || (now && late) ? 'overdue' : now ? 'todo' : 'ok', due: now ? today : null, missing: late ? missing : past, last };
  }
  const base = [last, task.last_done_date].filter(Boolean).sort().pop() || null;
  let due;
  if (task.frequency === 'tuan') due = base ? addDays(base, 7) : task.start_date;
  else if (base) due = addMonths(base, task.frequency === 'nam' ? 12 : 6);
  if (!due) return { state: 'unknown', due: null, missing: [], last: base };
  due = nextWorkday(due, cal, idle);
  return { state: due < today || (due === today && late) ? 'overdue' : due === today ? 'todo' : 'ok', due, missing: [], last: base };
}

// Yêu cầu hiệu chuẩn mômen còn mở: trong ngày → vàng; từ hôm sau → đỏ (PTN chốt 26/12/2026).
function torqueState(requests, today) {
  if (!requests.length) return null;
  const due = requests.map((r) => r.due_date).sort()[0];
  return { due, level: due < today ? 'stop' : 'warn', reasons: [...new Set(requests.map((r) => r.reason))] };
}

// "dd/mm/yyyy" hoặc "dd/mm/yyyy - dd/mm/yyyy", mỗi dòng 1 đợt nghỉ → { list, bad }
function parseHolidays(raw) {
  const list = [], bad = [];
  const iso = (s) => {
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s.trim());
    if (!m) return null;
    const d = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    const t = new Date(`${d}T00:00:00Z`);
    return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d ? d : null;
  };
  String(raw || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean).forEach((line) => {
    const p = line.split(/\s*[-–]\s*/).map(iso);
    const from = p[0], to = p.length === 1 ? p[0] : p[1];
    if (p.length > 2 || !from || !to || to < from || (Date.parse(to) - Date.parse(from)) / 864e5 > 60) bad.push(line); else list.push({ from, to });
  });
  return { list: list.sort((a, b) => a.from.localeCompare(b.from)), bad };
}

module.exports = { FREQ, KIND, CALENDAR, isWorkday, nextWorkday, taskState, torqueState, parseHolidays };
