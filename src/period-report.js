'use strict';
// G8 – báo cáo định kỳ tháng / quý / năm. Hàm thuần: nhận dữ liệu đã đọc từ CSDL.
const h = require('./helpers');

const DAY = 864e5;
const num = (d) => Math.floor(Date.parse(String(d).slice(0, 10) + 'T00:00:00Z') / DAY);
const iso = (n) => new Date(n * DAY).toISOString().slice(0, 10);

// type: month | quarter | year; n: tháng 1–12 hoặc quý 1–4. Trả { type, year, n, from, to, label }.
function periodRange(type, year, n) {
  if (type === 'year') return { type, year, n: 1, from: `${year}-01-01`, to: `${year}-12-31`, label: `NĂM ${year}` };
  const len = type === 'quarter' ? 3 : 1;
  const max = 12 / len;
  const k = Math.min(max, Math.max(1, Number(n) || 1));
  const m0 = (k - 1) * len; // tháng đầu (0–11)
  const from = new Date(Date.UTC(year, m0, 1)).toISOString().slice(0, 10);
  const to = new Date(Date.UTC(year, m0 + len, 0)).toISOString().slice(0, 10);
  return { type: len === 3 ? 'quarter' : 'month', year, n: k, from, to, label: len === 3 ? `QUÝ ${['I', 'II', 'III', 'IV'][k - 1]} NĂM ${year}` : `THÁNG ${k}/${year}` };
}

// Khoảng dừng máy của 1 phiếu sự cố / sửa chữa: từ ngày báo đến ngày đưa trở lại sử dụng (QF 16-08);
// chưa ghi QF 16-08 → ngày sửa xong; còn mở → đến hết hôm nay. Trả [bắt đầu, kết thúc) tính bằng số ngày, tối thiểu 1 ngày.
function stopInterval(m, today) {
  const s = num(m.reported_date);
  let e;
  if (m.released_date) e = num(m.released_date);
  else if (m.status === 'done') e = num(m.performed_date || m.reported_date);
  else e = num(today) + 1;
  return [s, Math.max(e, s + 1)];
}

// Số ngày dừng máy trong kỳ; các phiếu chồng nhau của cùng thiết bị chỉ tính một lần.
function downDays(records, from, to, today) {
  const lo = num(from);
  const hi = Math.min(num(to), num(today)) + 1;
  const iv = records.map((m) => stopInterval(m, today)).map(([a, b]) => [Math.max(a, lo), Math.min(b, hi)]).filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0]);
  let total = 0;
  let end = -Infinity;
  for (const [a, b] of iv) { const s = Math.max(a, end); if (b > s) { total += b - s; end = b; } }
  return total;
}

const DUE = [
  ['cal', 'Hiệu chuẩn', 'requires_calibration', 'next_calibration_date'],
  ['check', 'Kiểm tra giữa kỳ', 'requires_intermediate_check', 'next_intermediate_check_date'],
  ['maint', 'Bảo trì', 'requires_maintenance', 'next_maintenance_date'],
];
// Quá hạn / sắp đến hạn / chưa có hạn tại ngày lập báo cáo.
function dueLists(list, today, soonDays = h.ALERT_DAYS) {
  const t = num(today);
  const out = { overdue: [], soon: [], noDate: [] };
  for (const e of list) {
    if (e.status === 'retired') continue;
    for (const [key, label, req, col] of DUE) {
      if (!e[req]) continue;
      const row = { key, label, id: e.id, code: e.code, name: e.name, location: e.location, due: e[col] ? String(e[col]).slice(0, 10) : null };
      if (!row.due) { out.noDate.push(row); continue; }
      row.days = num(row.due) - t;
      if (row.days < 0) out.overdue.push(row); else if (row.days <= soonDays) out.soon.push(row);
    }
  }
  const by = (a, b) => a.due.localeCompare(b.due);
  out.overdue.sort(by); out.soon.sort(by);
  return out;
}

const inPeriod = (d, p) => !!d && String(d).slice(0, 10) >= p.from && String(d).slice(0, 10) <= p.to;
const tally = (rows, key) => rows.reduce((a, r) => { a[r[key]] = (a[r[key]] || 0) + 1; return a; }, {});

// equipment, calibrations, checks (performed_date), maintenance (released_date = ngày đưa trở lại theo giờ VN).
function buildReport({ period, today, equipment, calibrations, checks, maintenance }) {
  const active = equipment.filter((e) => e.status !== 'retired');
  const cals = calibrations.filter((c) => inPeriod(c.performed_date, period));
  const chks = checks.filter((c) => inPeriod(c.performed_date, period));
  const prev = maintenance.filter((m) => m.kind === 'preventive' && m.status === 'done' && inPeriod(m.performed_date || m.reported_date, period));
  const trouble = maintenance.filter((m) => m.kind !== 'preventive');
  const rows = [];
  let downTotal = 0;
  for (const e of equipment) {
    const mine = trouble.filter((m) => m.equipment_id === e.id);
    if (!mine.length) continue;
    const days = downDays(mine, period.from, period.to, today);
    downTotal += days;
    const shown = mine.filter((m) => inPeriod(m.reported_date, period) || inPeriod(m.performed_date, period) || downDays([m], period.from, period.to, today) > 0);
    shown.sort((a, b) => String(a.reported_date).localeCompare(String(b.reported_date)) || a.id - b.id);
    if (shown.length) rows.push({ id: e.id, code: e.code, name: e.name, days, records: shown.map((m) => ({ ...m, code: e.code, name: e.name, days: downDays([m], period.from, period.to, today) })) });
  }
  // Chi phí tính vào kỳ theo ngày thực hiện (chưa có → ngày báo).
  const cost = (list) => list.filter((m) => inPeriod(m.performed_date || m.reported_date, period)).reduce((s, m) => s + (Number(m.cost) || 0), 0);
  const notPass = [
    ...cals.filter((c) => c.result !== 'pass').map((c) => ({ code: c.code, name: c.name, date: c.performed_date, what: 'Hiệu chuẩn', result: h.labels.calResult[c.result] })),
    ...chks.filter((c) => c.result !== 'pass').map((c) => ({ code: c.code, name: c.name, date: c.performed_date, what: 'Kiểm tra', result: h.labels.checkResult[c.result] })),
  ].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return {
    period, today, total: active.length, retired: equipment.length - active.length, byStatus: tally(equipment, 'status'),
    due: dueLists(equipment, today),
    cal: { n: cals.length, ...tally(cals, 'result') },
    check: { n: chks.length, ...tally(chks, 'result') },
    prev: { n: prev.length, external: prev.filter((m) => m.provider_type === 'external').length },
    incidents: trouble.filter((m) => m.kind === 'incident' && inPeriod(m.reported_date, period)).length,
    repairs: trouble.filter((m) => m.kind === 'repair' && inPeriod(m.reported_date, period)).length,
    open: trouble.filter((m) => m.status !== 'done').length,
    trouble: rows, downTotal, repairCost: cost(trouble), prevCost: cost(maintenance.filter((m) => m.kind === 'preventive')), notPass,
  };
}

const money = (v) => (Number(v) ? String(Math.round(Number(v))).replace(/\B(?=(\d{3})+(?!\d))/g, '.') : '0');

// Các trang tính Excel của báo cáo.
function reportSheets(r) {
  const d = h.fmtDate;
  const L = h.labels;
  const summary = [
    ['Kỳ báo cáo', `${r.period.label} (${d(r.period.from)} – ${d(r.period.to)})`], ['Ngày lập', d(r.today)],
    ['Thiết bị đang quản lý', r.total], ...Object.keys(L.status).map((k) => [`– ${L.status[k]}`, r.byStatus[k] || 0]),
    ['Mục quá hạn (tại ngày lập)', r.due.overdue.length], [`Mục đến hạn trong ${h.ALERT_DAYS} ngày`, r.due.soon.length], ['Mục chưa có hạn', r.due.noDate.length],
    ['Hiệu chuẩn / kiểm định trong kỳ', r.cal.n], ['– Đạt', r.cal.pass || 0], ['– Đạt có điều kiện', r.cal.conditional || 0], ['– Không đạt', r.cal.fail || 0],
    ['Kiểm tra trong kỳ', r.check.n], ['– Đạt', r.check.pass || 0], ['– Không đạt', r.check.fail || 0], ['– Không kết luận được', r.check.inconclusive || 0],
    ['Bảo trì định kỳ hoàn thành', r.prev.n], ['– Bên ngoài', r.prev.external],
    ['Sự cố / báo hư phát sinh', r.incidents], ['Sửa chữa phát sinh', r.repairs], ['Phiếu còn mở (tại ngày lập)', r.open],
    ['Thời gian dừng máy (ngày, ước tính)', r.downTotal], ['Chi phí sửa chữa (đ)', r.repairCost], ['Chi phí bảo trì định kỳ (đ)', r.prevCost],
  ];
  const due = [...r.due.overdue.map((x) => ['Quá hạn', x]), ...r.due.soon.map((x) => ['Sắp đến hạn', x]), ...r.due.noDate.map((x) => ['Chưa có hạn', x])];
  return [
    { name: 'Tổng hợp', columns: [{ header: 'Nội dung', width: 44 }, { header: 'Giá trị', width: 40 }], rows: summary },
    { name: 'Đến hạn', columns: [{ header: 'Tình trạng', width: 14 }, { header: 'Nội dung', width: 18 }, { header: 'Mã hiệu', width: 14 }, { header: 'Tên thiết bị', width: 34 }, { header: 'Vị trí', width: 22 }, { header: 'Hạn', width: 13 }, { header: 'Số ngày (âm = quá hạn)', width: 14 }],
      rows: due.map(([t, x]) => [t, x.label, x.code, x.name, x.location || '', d(x.due), x.days === undefined ? '' : x.days]) },
    { name: 'Sự cố – sửa chữa', columns: [{ header: 'Mã hiệu', width: 14 }, { header: 'Tên thiết bị', width: 30 }, { header: 'Loại', width: 16 }, { header: 'Nội dung', width: 40 }, { header: 'Ngày báo', width: 13 }, { header: 'Ngày thực hiện', width: 13 }, { header: 'Đưa trở lại SD', width: 13 }, { header: 'Dừng máy trong kỳ (ngày)', width: 13 }, { header: 'Chi phí (đ)', width: 14 }, { header: 'Trạng thái', width: 14 }],
      rows: r.trouble.flatMap((e) => e.records.map((m) => [m.code, m.name, L.maintKind[m.kind], m.title, d(m.reported_date), d(m.performed_date), d(m.released_date), m.days, m.cost === null || m.cost === undefined ? '' : Number(m.cost), L.maintStatus[m.status]])) },
    { name: 'Không đạt', columns: [{ header: 'Ngày', width: 13 }, { header: 'Mã hiệu', width: 14 }, { header: 'Tên thiết bị', width: 34 }, { header: 'Loại', width: 16 }, { header: 'Kết quả', width: 22 }], rows: r.notPass.map((x) => [d(x.date), x.code, x.name, x.what, x.result]) },
  ];
}

module.exports = { periodRange, stopInterval, downDays, dueLists, buildReport, reportSheets, money, iso };
