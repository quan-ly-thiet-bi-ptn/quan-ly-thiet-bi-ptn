'use strict';
// Đợt 5 – Dựng nội dung QF 16-24 (máy P0/PRI) của 1 tháng: phần chung lấy từ QF 16-10, thêm 3 mẫu thử, điểm 0, khe hở, căn chuẩn, QF 16-25. Hàm THUẦN.
const h = require('./helpers');
const P = require('./p0');
const { buildMonth, weekOf } = require('./month-1610');

const dm = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const EK = { pass: 'Đ', fail: 'K' };

// daily: điểm 0 và khe hở (kể cả đã huỷ thì bỏ qua); gauges: kiểm tra căn; records: biên bản QF 16-25; R: quy tắc p0.
function buildMonth1624({ month, results = [], tasks = [], logs = [], daily = [], gauges = [], records = [], R = P.RULES, ...rest }) {
  const live = daily.filter((c) => !c.cancelled_at && c.check_date.startsWith(month)), checks = gauges.filter((c) => !c.cancelled_at && c.date.startsWith(month)), recs = records.filter((r) => !r.cancelled_at && r.date.startsWith(month));
  const kindOf = { p0_zero: 'zero', p0_gap: 'gap' };
  // Việc riêng đã ngừng dùng nhưng trong tháng có số liệu thì vẫn in.
  const b = buildMonth({ month, results, tasks: tasks.map((t) => (t.special && live.some((c) => c.kind === kindOf[t.special]) ? { ...t, active: true } : t)), logs, minRead: P.N_SPEC, ...rest });
  const at = (d, kind) => live.filter((c) => c.check_date === d && c.kind === kind);

  // Mục 2: 3 mẫu thử của từng kết quả.
  b.grid.forEach((g) => { const rs = g.date ? results.filter((r) => r.date === g.date) : []; g.cells.forEach((c, i) => { c.specimens = ((rs[i].qc && rs[i].qc.specimens) || []).map((v) => P.fx(v)); c.value = P.fx(rs[i].value); if (rs[i].qc_extra) c.extra = rs[i].qc_extra.values.map((v) => P.fx(v)).join(' '); }); });

  // Mục 3: điểm 0 ghi số; khe hở ghi ✓ hoặc mã lỗi.
  b.daily.forEach((row) => {
    const kind = kindOf[row.special];
    if (kind) row.cells = b.days.map((d, i) => {
      const list = d ? at(d, kind) : [];
      if (!list.length) return row.cells[i];
      if (kind === 'zero') return { text: list.map((c) => P.fx(c.value)).join(' '), bad: P.zeroState(list) === 'bad' };
      const s = P.gapState(list, R);
      return { text: list.map((c) => (c.result === 'done' ? '✓' : c.result)).join(' '), bad: s === 'fail', warn: s === 'retry' };
    });
  });
  b.dailyWho = b.days.map((d, i) => [...new Set([...b.dailyWho[i].split(' '), ...(d ? live.filter((c) => c.check_date === d).map((c) => b.who.of(c.by)) : [])].filter(Boolean))].join(' '));

  // Mục 4: 5 tuần, tuần có nhiều lần đo thì nhiều dòng.
  const part = (e) => (e ? { R: e.R.map((x) => P.fx(x)), E: P.sg(e.E), dR: P.fx(e.dR, 3), mark: EK[e.verdict], bad: e.verdict === 'fail' } : { R: ['', '', ''], E: '', dR: '', mark: '', bad: false });
  b.gauge = [1, 2, 3, 4, 5].flatMap((week) => {
    const cs = checks.filter((c) => weekOf(c.date) === week);
    return cs.length ? cs.map((c) => ({ week, date: dm(c.date), gauge: c.gauge.code, provisional: c.gauge.provisional, range: c.gauge.purpose === 'range_check', zero: `${P.fx(c.before.zero)}${c.after ? ` / ${P.fx(c.after.zero)}` : ''}`, before: part(c.before), after: part(c.after), who: b.who.of(c.by), impact: c.before.verdict === 'fail' ? (c.impact_comment ? 'PT.TB đã đánh giá, xem mục 7' : 'PT.TB CHƯA ĐÁNH GIÁ') : '', order: c.order_reason || '' }))
      : [{ week, date: '', gauge: '', zero: '', before: part(null), after: part(null), who: '', impact: '', order: '' }];
  });
  b.provisional = checks.some((c) => c.gauge.provisional);

  // Mục 6: thêm việc hằng tuần (biểu mẫu này không có bảng riêng) và biên bản QF 16-25.
  const word = { pass: 'Đạt', fail: 'Không đạt', inconclusive: 'Không kết luận được' };
  b.jobs = [...b.jobs,
    ...logs.filter((l) => l.frequency === 'tuan' && l.log_date.startsWith(month)).map((l) => ({ d: l.log_date, text: `${l.task_name}${l.note ? ` – ${l.note}` : ''}`, result: l.status === 'abnormal' ? 'Bất thường' : 'Bình thường', who: b.who.of(l.by) })),
    ...recs.map((r) => ({ d: r.date, text: `Kiểm tra định kỳ QF 16-25 (${P.KINDS[r.kind].toLowerCase()})`, result: `${word[r.result]}${r.approved_at ? ((r.data || {}).ptb ? ', PT.TB đã xác nhận' : ', đã duyệt') : ', chờ PT.TB xác nhận'}`, who: b.who.of(r.by_name) })),
  ].sort((x, y) => x.d.localeCompare(y.d)).map((x) => ({ ...x, date: dm(x.d) }));

  // Mục 7
  const byDay = b.days.filter(Boolean).flatMap((d) => { const z = at(d, 'zero'), g = at(d, 'gap'); return [P.zeroState(z) === 'bad' && `${dm(d)}: điểm 0 = ${P.fx(z[z.length - 1].value)}`, P.gapState(g, R) === 'fail' && `${dm(d)}: hiệu chuẩn khe hở ${g.map((c) => c.result).join(', ')} – không đo mẫu`]; }).filter(Boolean);
  b.abnormal.push(...byDay,
    ...checks.filter((c) => c.before.verdict === 'fail').map((c) => `${dm(c.date)}: căn ${c.gauge.code} trước hiệu chuẩn Không đạt (${c.before.why.join('; ')})${c.after ? `, sau hiệu chuẩn ${word[c.after.verdict]}` : ''}`),
    ...results.filter((r) => r.qc && r.qc.gate).map((r) => `${dm(r.date)}: đo mẫu QC khi ${r.qc.gate.text.replace(/^Kiểm tra máy P0 trong ngày: /, '')} – ${r.qc.gate.reason}`),
    ...recs.filter((r) => r.result !== 'pass').map((r) => `${dm(r.date)}: QF 16-25 ${word[r.result]}`));
  b.impacts = checks.filter((c) => c.impact_comment).map((c) => `Căn ngày ${dm(c.date)}: ${c.impact_comment} (${c.impact_by_name || '—'}, ${h.fmtDate(h.tsToLocalInput(c.impact_at).slice(0, 10))})`);
  b.legend = b.who.legend;
  return b;
}

module.exports = { buildMonth1624 };
