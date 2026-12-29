'use strict';
// D7.4 – Dựng nội dung QF 16-10 lần 02 của 1 tháng từ dữ liệu đã đọc. Hàm THUẦN.
const h = require('./helpers');
const { mean } = require('./decision');
const sampleSD = (xs) => { const m = mean(xs); return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1)); };

const fx = (v, d) => (v === null || v === undefined || Number.isNaN(v) ? '' : Number(v).toFixed(d).replace('.', ',').replace('-', '−'));
const decimals = (xs) => Math.min(3, Math.max(0, ...xs.filter((v) => v !== null && v !== undefined).map((v) => { const s = String(Math.round(v * 1000) / 1000); return s.includes('.') ? s.split('.')[1].length : 0; })));
const dm = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const weekOf = (d) => Math.min(5, Math.ceil(Number(d.slice(8, 10)) / 7)); // tuần 1 = ngày 1–7 … tuần 5 = 29–31

// Chữ viết tắt người thực hiện; trùng chữ thì thêm số. → { of(name), legend: [[viết tắt, họ tên]] }
function initialsMap() {
  const by = new Map(), used = new Map();
  return {
    of(name) {
      if (!name) return '';
      if (!by.has(name)) {
        const w = name.trim().split(/\s+/);
        const base = (w.length > 1 ? w.slice(-2) : w).map((x) => x[0].toUpperCase()).join('');
        const n = (used.get(base) || 0) + 1;
        used.set(base, n);
        by.set(name, n > 1 ? `${base}${n}` : base);
      }
      return by.get(name);
    },
    get legend() { return [...by].map(([n, i]) => [i, n]); },
  };
}

// month 'YYYY-MM'. results: kết quả QC (src/qc.js) không kể đã huỷ; en: [{ date, material, assigned, U_ref, U_lab, readings, measured, En, verdict, by, notes }]
// tasks, logs (không kể đã huỷ), idle: [ngày]; maint: phiếu bảo trì / sửa chữa; torque: yêu cầu hiệu chuẩn mômen.
function buildMonth({ month, results = [], en = [], tasks = [], logs = [], idle = [], maint = [], torque = [], pressure = null }) {
  const [y, m] = month.split('-').map(Number);
  const nDays = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const days = Array.from({ length: 31 }, (_, i) => (i < nDays ? `${month}-${String(i + 1).padStart(2, '0')}` : null));
  const idleSet = new Set(idle);
  const who = initialsMap();
  const names = (list) => [...new Set(list.filter(Boolean).map((x) => who.of(x)))].join(' ');
  const inMonth = (d) => !!d && d.startsWith(month);
  const G = { D: 'Đ', C: 'C', K: 'K' };

  // Mục 2
  const dq = decimals(results.flatMap((r) => [r.value, ...((r.qc_extra && r.qc_extra.values) || [])]));
  const grid = days.map((d) => {
    const rs = d ? results.filter((r) => r.date === d) : [];
    return { date: d, idle: !!d && idleSet.has(d), cells: rs.map((r) => ({ value: fx(r.value, dq), grade: r.qc_grade, letter: G[r.qc_grade], pending: !!r.pending, extra: r.qc_extra ? r.qc_extra.values.map((v) => fx(v, dq)).join(' ') : '' })), who: names(rs.map((r) => r.performed_by_name)) };
  });
  const lots = [...new Set(results.map((r) => r.lot_code))];
  const stats = lots.map((lot) => {
    const rs = results.filter((r) => r.lot_code === lot), xs = rs.map((r) => r.value);
    return { lot, n: xs.length, mean: fx(mean(xs), 2), s: xs.length > 1 ? fx(sampleSD(xs), 2) : '—', C: rs.filter((r) => r.qc_grade === 'C').length, K: rs.filter((r) => r.qc_grade === 'K').length,
      handling: rs.filter((r) => r.qc_grade !== 'D').map((r) => `Ngày ${Number(r.date.slice(8, 10))}: ${r.qc_grade}${(r.qc.reasons || []).length ? ` (${r.qc.reasons.join('; ')})` : ''}${r.qc_extra ? `, đo thêm ${r.qc_extra.values.map((v) => fx(v, dq)).join('; ')}` : ''} → ${r.handling || (r.pending ? 'CHƯA XỬ LÝ' : 'tiếp tục')}${r.ca_ref ? `; phiếu ${r.ca_ref}${r.ca_approved_at ? ' đã duyệt' : ' chưa duyệt'}` : ''}`) };
  });

  // Mục 3, 4
  const mlogs = logs.filter((l) => inMonth(l.log_date));
  const rowsOf = (freq) => tasks.filter((t) => t.frequency === freq && (t.active || mlogs.some((l) => l.task_id === t.id)));
  const mark = (l, d) => (l.value !== null && l.value !== undefined ? `${fx(l.value, d)}${l.status === 'abnormal' ? ' ✗' : ''}` : l.status === 'abnormal' ? '✗' : '✓');
  const daily = rowsOf('ngay').map((t) => {
    const ls = mlogs.filter((l) => l.task_id === t.id), d = decimals(ls.map((l) => l.value));
    return { special: t.special, name: `${t.name}${t.unit ? ` (${t.unit})` : ''}`, cells: days.map((x) => { const l = x && ls.find((z) => z.log_date === x); return l ? { text: mark(l, Math.max(d, t.input_kind === 'so' ? 1 : 0)), bad: l.status === 'abnormal' } : { text: x && idleSet.has(x) ? '–' : '' }; }) };
  });
  // Áp suất khí (máy Wallace) đứng đầu bảng việc hằng ngày.
  const pr = pressure ? require('./pressure').monthRows({ ...pressure, days, idle: idleSet }) : { rows: [], notes: [], abnormal: [] };
  daily.unshift(...pr.rows);
  const pBy = pressure ? pressure.checks.filter((c) => !c.cancelled_at) : [];
  const dailyIds = new Set(rowsOf('ngay').map((t) => t.id)), weeklyIds = new Set(rowsOf('tuan').map((t) => t.id));
  const dailyWho = days.map((x) => (x ? names([...pBy.filter((c) => c.check_date === x), ...mlogs.filter((l) => dailyIds.has(l.task_id) && l.log_date === x)].map((l) => l.by)) : ''));
  const W = [1, 2, 3, 4, 5];
  const weekly = rowsOf('tuan').map((t) => ({ name: t.name, cells: W.map((w) => { const ls = mlogs.filter((l) => l.task_id === t.id && weekOf(l.log_date) === w); return { text: ls.map((l) => `${mark(l, 1)} ${dm(l.log_date)}`).join('; '), bad: ls.some((l) => l.status === 'abnormal') }; }) }));
  const ens = en.filter((r) => inMonth(r.date));
  const enMax = W.map((w) => { const rs = ens.filter((r) => weekOf(r.date) === w && r.En !== null).sort((a, b) => b.En - a.En); return rs.length ? { text: `${fx(rs[0].En, 2)} – ${rs[0].verdict === 'pass' ? 'Đ' : 'K'}`, bad: rs[0].verdict !== 'pass' } : { text: '' }; });
  const weeklyWho = W.map((w) => names([...mlogs.filter((l) => weeklyIds.has(l.task_id) && weekOf(l.log_date) === w), ...ens.filter((r) => weekOf(r.date) === w)].map((l) => l.by)));

  // Mục 5
  const nRead = Math.max(2, ...ens.map((r) => r.readings.length));
  const enRows = ens.map((r) => {
    const d = Math.max(1, decimals(r.readings)), dev = r.measured - r.assigned;
    return { date: dm(r.date), material: `${r.material} (${h.fmtNum(r.assigned)} ± ${h.fmtNum(r.U_ref)})`, readings: Array.from({ length: nRead }, (_, i) => fx(r.readings[i], d)), mean: fx(r.measured, Math.max(d, decimals([Math.round(r.measured * 100) / 100]))),
      dev: `${dev > 0 ? '+' : ''}${fx(dev, Math.max(1, decimals([Math.round(dev * 100) / 100])))}`, En: fx(r.En, 2), verdict: r.verdict === 'pass' ? 'Đ' : 'K', who: who.of(r.by), notes: r.notes || '' };
  });
  const enInfo = [...new Set(ens.map((r) => `${r.material}: ${r.certificate || 'chưa có số giấy chứng nhận'}${r.expiry ? `, hạn dùng ${h.fmtDate(r.expiry)}` : ''}`))];
  const uLab = [...new Set(ens.map((r) => h.fmtNum(r.U_lab)))].join('; ');

  // Mục 6
  const tq = (src, id) => { const r = torque.find((t) => t.source === src && t.source_id === id && !t.withdrawn); return !r ? 'Không' : r.closed_at ? `Có – ${h.fmtDate(r.cal_date)}${r.close_ref ? `, ${r.close_ref}` : ''}` : `Có – CHƯA LÀM (hạn ${h.fmtDate(r.due_date)})`; };
  const jobs = [
    ...mlogs.filter((l) => !['ngay', 'tuan'].includes(l.frequency)).map((l) => ({ d: l.log_date, text: `${l.task_name}${l.value !== null && l.value !== undefined ? `: ${h.fmtNum(l.value)} ${l.unit || ''}` : ''}${l.status === 'abnormal' ? ' – BẤT THƯỜNG' : ''}${l.note ? ` – ${l.note}` : ''}`, torque: tq('task', l.id), result: l.status === 'abnormal' ? 'Bất thường' : 'Bình thường', who: who.of(l.by) })),
    ...maint.filter((x) => x.status === 'done' && inMonth(x.performed_date)).map((x) => ({ d: x.performed_date, text: `${h.labels.maintKind[x.kind]}: ${x.title}`, torque: tq('repair', x.id), result: h.labels.maintStatus[x.status], who: x.performed_by || '' })),
  ].sort((a, b) => a.d.localeCompare(b.d)).map((x) => ({ ...x, date: dm(x.d) }));

  // Mục 7
  const abnormal = [
    ...maint.filter((x) => x.kind !== 'preventive' && inMonth(x.reported_date)).map((x) => `${dm(x.reported_date)}: phiếu #${x.id} ${x.title} (${h.labels.maintStatus[x.status]})`),
    ...mlogs.filter((l) => l.status === 'abnormal').map((l) => `${dm(l.log_date)}: ${l.task_name} – ${l.note || 'bất thường'}`),
    ...pr.abnormal.map((x) => `${dm(x.date)}: ${x.text}`),
    ...results.filter((r) => r.qc && r.qc.pressure).map((r) => `${dm(r.date)}: đo mẫu QC khi ${r.qc.pressure.text.replace(/^Áp suất khí trong ngày: /, 'áp suất ')} – ${r.qc.pressure.reason}`),
    ...results.filter((r) => r.qc_grade === 'K').map((r) => `${dm(r.date)}: mẫu QC Không đạt (K)`),
    ...ens.filter((r) => r.verdict !== 'pass').map((r) => `${dm(r.date)}: ${r.material} En = ${fx(r.En, 2)}`),
  ];
  return { days, nDays, grid, stats, daily, dailyWho, pressureNotes: pr.notes, weekly, enMax, weeklyWho, enRows, enInfo, uLab, nRead, jobs, abnormal, hasIdle: days.some((d) => d && idleSet.has(d)), who, legend: who.legend };
}

module.exports = { buildMonth, weekOf, initialsMap, fx };
