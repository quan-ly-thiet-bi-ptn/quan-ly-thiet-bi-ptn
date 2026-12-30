'use strict';
// Các ca kiểm thử D7.11 – dùng chung cho unit test và trang "Xác nhận tính toán" (D7.10, src/routes/validation.js).
// Mỗi ca: { id, name, run() → [{ what, expect, actual, ok }] }.
const X = require('./xchart');
const D = require('./decision');

const near = (what, actual, expect, digits) => ({ what, expect, actual: Math.round(actual * 10 ** digits) / 10 ** digits, ok: Math.abs(Math.round(actual * 10 ** digits) - Math.round(expect * 10 ** digits)) < 1e-6 });
const same = (what, actual, expect) => ({ what, expect, actual, ok: actual === expect });

const INITIAL = [78.2, 78.9, 78.4, 78.6, 78.1, 78.8, 78.5, 78.3, 78.7, 78.5];
const DAILY = [78.6, 78.9, 78.2, 78.4, 78.8, 78.1, 78.5, 78.7, 78.3, 78.6, 78.4, 78.9, 78.2, 78.5, 78.7, 78.3, 78.6, 78.4, 78.8, 78.5];
const lim1 = () => { const l = X.initialLimits(INITIAL); return { CL: l.CL, sigma: l.sigma }; };
const day = (i) => `2026-03-${String(i + 1).padStart(2, '0')}`;
const seqOf = (xs) => { const l = lim1(); const h = []; let r; xs.forEach((value) => { r = X.evaluateX({ value, ...l, history: h }); h.push({ side: r.side, zone: r.zone }); }); return r; };

const CASES = [
  { id: 1, name: 'Lập giới hạn tạm từ 10 kết quả ban đầu', run() {
    const l = X.initialLimits(INITIAL), b = X.bands(l);
    return [near('CL', l.CL, 78.5, 2), near('σ tạm', l.sigma, 0.258, 3), near('−2σ', b.warnLow, 77.98, 2), near('+2σ', b.warnHigh, 79.02, 2),
      near('−3σ', b.actLow, 77.73, 2), near('+3σ', b.actHigh, 79.27, 2), same('Đủ điều kiện gửi duyệt', l.ok, true),
      same('Chưa có giới hạn đã duyệt → không đánh giá', X.evaluateX({ value: 78.5, CL: null, sigma: null }).ok, false)];
  } },
  { id: 2, name: 'Đánh giá Đ / C / K và đo thêm 2 mẫu', run() {
    const l = lim1(); const g = (value) => X.evaluateX({ value, ...l });
    return [same('78,9', g(78.9).grade, 'D'), same('79,1', g(79.1).grade, 'C'), same('79,1 → bắt buộc đo thêm', g(79.1).needExtra, true),
      same('Đo thêm 78,6 và 78,8 → C đã xử lý', X.resolveExtra({ extra: [78.6, 78.8], ...l }).grade, 'C'),
      same('Đo thêm 78,7 và 79,1 → K', X.resolveExtra({ extra: [78.7, 79.1], ...l }).grade, 'K'),
      same('79,4', g(79.4).grade, 'K'), same('79,4 → bắt buộc hướng xử lý', g(79.4).needHandling, true)];
  } },
  { id: 3, name: 'Quy tắc xu hướng', run() {
    const a = seqOf([79.05, 78.7, 79.1]), b = seqOf([78.6, 78.7, 78.6, 78.8, 78.6, 78.7, 78.6]), c = seqOf([78.6, 78.7, 78.6, 78.8, 78.6, 78.7]);
    return [same('79,05 – 78,7 – 79,1: 2/3 điểm ngoài +2σ', a.trends.some((t) => t.code === '2of3'), true),
      same('7 điểm > 78,50: cùng phía', b.trends.some((t) => t.code === 'run'), true), same('7 điểm cùng phía → C, phải ghi xử lý', b.grade === 'C' && b.needHandling, true),
      same('6 điểm cùng phía: chưa cảnh báo', c.trends.length, 0)];
  } },
  { id: 4, name: 'σ chính thức từ 20 kết quả hằng ngày', run() {
    const s = X.officialSigma(DAILY.map((value, i) => ({ value, lot_id: 1, date: day(i), ts: day(i), grade: 'D' }))), b = X.bands({ CL: 78.5, sigma: s.sigma });
    return [near('MR̄', s.mrBar, 0.374, 3), near('σ', s.sigma, 0.331, 3), same('Đề nghị duyệt', s.ready, true), near('−2σ', b.warnLow, 77.84, 2), near('+2σ', b.warnHigh, 79.16, 2)];
  } },
  { id: 5, name: 'Mẫu chuẩn – chỉ số En', run() {
    const a = D.evaluateEn({ measured: D.mean([43.2, 43.6]), assigned: 42.5, U_lab: 0.9129, U_ref: 1.4 }), b = D.evaluateEn({ measured: 62.3, assigned: 59.6, U_lab: 0.9129, U_ref: 1.6 });
    return [near('E&G: En', a.En, 0.54, 2), same('E&G', a.verdict, 'pass'), near('F&H: En', b.En, 1.47, 2), same('F&H', b.verdict, 'fail')];
  } },
  { id: 6, name: 'Hiệu chuẩn mômen bằng quả cân', run() {
    const M = require('./mooney'), kit = { m1: 10204.6, m2: 10204.5, U1: 0.5, U2: 0.5, k: 2, r: 41.465, Ur: 0.05, friction: 0.1 };
    const g = (two) => M.evaluateTorque({ input: { zero: [0, 0, 0], two }, kit, T: 0.5, d: 0.5, approved83: true }), a = g([99.5, 100, 100]), b = g([100.5, 100.5, 100]);
    return [near('MU_ref 2 quả', a.ref2, 99.74, 2), near('MU_ref 1 quả', a.ref1, 49.87, 2), near('Trung bình', a.final.mean, 99.83, 2), near('E', a.final.E, 0.09, 2), same('99,5 – 100 – 100', a.verdict, 'pass'),
      near('Trung bình lần 2', b.final.mean, 100.33, 2), near('E lần 2', b.final.E, 0.59, 2), same('100,5 – 100,5 – 100', b.verdict, 'fail'), near('U₀', a.U0, 0.17, 2)];
  } },
  { id: 7, name: 'Tốc độ rôto', run() {
    const M = require('./mooney'), g = (times) => M.evaluateSpeed({ times, LL: 297, UL: 303 }), a = g([299.8, 300.6]), b = g([296.5, 296.9]);
    return [near('t trung bình', a.t, 300.2, 1), near('n', a.n, 1.999, 3), same('299,8 và 300,6 s', a.verdict, 'pass'), same('296,5 và 296,9 s', b.verdict, 'fail')];
  } },
  { id: 8, name: 'Nhiệt độ mâm', run() {
    const M = require('./mooney'), rows = (xs, off = 0) => xs.map((x, i) => ({ t: i * 2, read: x, shown: x + off })), ok = [100, 100, 100, 100, 100, 100];
    const g = (xs, off) => M.evaluateTemp({ set: 100, T: 0.5, U: 0.15, corrTop: 0, corrBottom: 0, top: rows(xs, off), bottom: rows(ok) });
    return [near('Dải chấp nhận ±', g(ok).accept, 0.35, 2), same('99,8 – 100,3', g([99.8, 100, 100.1, 100.3, 100, 99.9]).verdict, 'pass'), same('Một lần 100,4', g([99.8, 100, 100.4, 100.3, 100, 99.9]).verdict, 'inconclusive'), same('Sai số chỉ thị +0,3: cảnh báo vàng', g(ok, 0.3).warnings.length, 1)];
  } },
  { id: 9, name: 'Giấy chứng nhận nhiệt độ mâm (C2)', run() {
    const M = require('./mooney'), g = (correction, R) => M.evaluatePlateCal({ correction, U: 0.3, T: 0.5, at: 100, R: { ...M.RULES, ...R } }), a = g(0), b = g(0.4);
    return [same('57/TB (0,0; U 0,3): (1)', a.verdict, 'pass'), same('57/TB: (2) phải áp dụng số hiệu chính', a.need, false), near('148/TB (+0,4; U 0,3): |SHC| + U', b.sum, 0.7, 1), same('148/TB: (1)', b.verdict, 'inconclusive'),
      same('148/TB: (2) cảnh báo vàng', b.need, true), same('U tối đa 0,5 °C: áp số hiệu chính là đủ', g(0.4, { cal_u_max: 0.5 }).uOk, true), same('U tối đa 0,25 °C: áp số hiệu chính là đủ', g(0.4, { cal_u_max: 0.25 }).uOk, false)];
  } },
  { id: 10, name: 'Bảo trì – việc quá hạn và hạn hiệu chuẩn mômen lại', run() {
    const T = require('./maint-tasks'), t = { frequency: 'ngay', start_date: '2026-03-02' }, rq = [{ due_date: '2026-03-02', reason: 'Tháo khuôn vệ sinh' }];
    return [same('Việc hằng ngày chưa làm, 16:00', T.taskState(t, { today: '2026-03-02', hour: 16 }).state, 'todo'), same('Việc hằng ngày chưa làm, 17:00', T.taskState(t, { today: '2026-03-02', hour: 17 }).state, 'overdue'),
      same('Tháo khuôn: trong ngày', T.torqueState(rq, '2026-03-02').level, 'warn'), same('Tháo khuôn: hôm sau', T.torqueState(rq, '2026-03-03').level, 'stop')];
  } },
  { id: 11, name: 'Nội dung bản in QF 16-10', run() {
    const { buildMonth } = require('./month-1610'), { renderChart } = require('./xchart-svg'), l = lim1(), P = 'Người Thử';
    const xs = [78.9, 79.1, 79.4], results = xs.map((value, i) => { const r = X.evaluateX({ value, ...l }); return { date: day(i + 1), value, qc_grade: r.grade, qc: { reasons: r.reasons || [] }, qc_extra: r.grade === 'C' ? { values: [78.6, 78.8] } : null, handling: r.grade === 'K' ? 'Đo lại' : '', lot_code: 'QC-1', performed_by_name: P }; });
    const en = D.evaluateEn({ measured: 43.4, assigned: 42.5, U_lab: 0.9129, U_ref: 1.4 });
    const task = { id: 1, name: 'Vệ sinh khuôn', frequency: 'ngay', input_kind: 'tick', active: true }, week = { id: 2, name: 'Kiểm tra khí nén', frequency: 'tuan', input_kind: 'tick', active: true };
    const m = buildMonth({ month: '2026-03', results, tasks: [task, week], en: [{ date: day(2), material: 'E&G', assigned: 42.5, U_ref: 1.4, U_lab: 0.9129, readings: [43.2, 43.6], measured: 43.4, En: en.En, verdict: en.verdict, by: P }],
      logs: [{ id: 1, task_id: 1, log_date: day(1), status: 'done', frequency: 'ngay', task_name: task.name, by: P }, { id: 2, task_id: 2, log_date: day(1), status: 'done', frequency: 'tuan', task_name: week.name, by: P }, { id: 3, task_id: 3, log_date: day(3), status: 'done', frequency: 'su_kien', task_name: 'Tháo khuôn vệ sinh', by: P }],
      torque: [{ source: 'task', source_id: 3, due_date: day(3) }] });
    const letters = m.grid.filter((c) => c.cells.length).map((c) => c.cells[0].letter).join(' ');
    return [same('Mục 2: chữ Đ / C / K', letters, 'Đ C K'), same('Mục 2: số ô C và K', `${m.stats[0].C} và ${m.stats[0].K}`, '1 và 1'), same('Mục 3: việc hằng ngày', m.daily[0].cells[1].text, '✓'), same('Mục 4: việc hằng tuần', m.weekly[0].cells[0].text.includes('✓'), true),
      same('Mục 5: En', m.enRows[0].En, '0,54'), same('Mục 6: việc theo sự kiện, còn nợ hiệu chuẩn mômen', m.jobs.length === 1 && /CHƯA LÀM/.test(m.jobs[0].torque), true), same('Mục 7: bất thường có mẫu QC K', m.abnormal.some((x) => /\(K\)/.test(x)), true), 
      same('Biểu đồ: nhãn GIỚI HẠN TẠM khi chưa có σ chính thức', renderChart(xs.map((value, i) => ({ value, grade: 'D', date: day(i + 1), lot: 'QC-1', ...l, tam: true }))).includes('GIỚI HẠN TẠM'), true),
      same('Biểu đồ: σ chính thức thì hết nhãn', renderChart(xs.map((value, i) => ({ value, grade: 'D', date: day(i + 1), lot: 'QC-1', ...l, tam: false }))).includes('GIỚI HẠN TẠM'), false)];
  } },
  { id: 12, name: 'Áp suất khí đóng khuôn máy Wallace (Đợt 4b)', run() {
    const P = require('./pressure'), A = '2026-03-02', eq = (unit) => Object.entries(P.DEFAULTS[unit]).map(([position, v], i) => ({ id: i + 1, position, unit, active_from: A, ...v }));
    const enter = (unit, form, limits = eq(unit)) => { const r = P.readForm({ limits, date: A, have: new Map(), field: (k) => form[k] }), g = P.group(r.rows.map((x) => ({ ...x, check_date: A }))); return { ...r, st: (p) => (g.get(`${A}|${p}`) || { state: 'none' }).state, g }; };
    const lo = (v, after) => enter('bar', { pf_lower: v, pa_lower: after }), up = (v, after, unit = 'bar') => enter(unit, { pf_upper: v, pa_upper: after }), S = P.STATE;
    const adj = lo('3,3', '3,5'), first = { equipment_id: 1, result: 'warn', is_after_adjust: false }, three = ['2026-03-02', '2026-03-04', '2026-03-06'].map((check_date) => ({ ...first, check_date }));
    const days = Array.from({ length: 31 }, (_, i) => `2026-03-${String(i + 1).padStart(2, '0')}`), printed = P.monthRows({ limits: eq('bar'), checks: adj.rows.map((x) => ({ ...x, check_date: A })), days });
    return [same('Mâm dưới 3,5', S[lo('3,5').st('lower')], 'Đạt'), same('Mâm dưới 3,4 (đúng biên)', S[lo('3,4').st('lower')], 'Đạt'), same('Mâm dưới 3,6 (đúng biên)', S[lo('3,6').st('lower')], 'Đạt'),
      same('Mâm dưới 3,3: chờ giá trị sau khi chỉnh', S[lo('3,3').st('lower')], 'Cảnh báo'), same('3,3 → 3,5: số dòng lưu', adj.rows.length, 2), same('3,3 → 3,5: kết luận ngày', S[adj.st('lower')], 'Đạt sau khi chỉnh'), same('3,3 → 3,5: bản in', printed.rows[0].cells[1].text, '3,3 → 3,5'),
      same('Mâm trên 5,7 → 5,6', S[up('5,7', '5,6').st('upper')], 'Không đạt – không đo mẫu'), same('Nhập "5,2"', up('5,2').rows[0].value, 5.2), same('Nhập "5.2"', up('5.2').rows[0].value, 5.2),
      same('Nhập 35 bar: không lưu', lo('35').rows.length === 0 && lo('35').errors.length === 1, true), same('148/TB (không có giới hạn): không có ô nhập', enter('bar', { pf_lower: '3,5' }, []).rows.length, 0),
      same('3 lần Cảnh báo trong 7 ngày', P.adjustCount(three, '2026-03-08') >= P.TREND.count, true), same('Lần đầu đã quá 7 ngày: chưa cảnh báo', P.adjustCount(three, '2026-03-09') >= P.TREND.count, false), same('Đơn vị psi, mâm trên 75', S[up('75', '', 'psi').st('upper')], 'Đạt')];
  } },
  // Đợt 5 – máy đo độ dẻo nhanh P0/PRI. Số trong ngoặc: ca ở mục 6 của yêu cầu Đợt 5.
  { id: 13, name: 'P0: trung vị mẫu QC và mẫu chuẩn B&D/6-26 (Đợt 5, ca 1, 6–9)', run() {
    const P = require('./p0'), CE = require('./check-eval'), M = { ...P.MATERIAL, id: 1, active: true };
    const en = (t, date = '2026-12-30') => CE.evaluateItem({ id: 1, name: 'Mẫu chuẩn', method: 'en', decision_rule: 'en', unit: P.UNIT, u_lab: P.U_LAB, n_readings: 3, is_p0: true }, { readings: t }, { material: M, materialUsable: CE.materialUsable(M, date) });
    const a = en('34,5; 35,0; 34,0'), b = en('35,7; 35,2; 36,0'), c = en('36,8; 37,0; 36,1');
    return [near('QC 45,0 / 46,5 / 45,5: trung vị', P.median([45, 46.5, 45.5]), 45.5, 1), near('Mẫu chuẩn 34,5 / 35,0 / 34,0: x', a.row.measured, 34.5, 1), near('√(U_PTN² + U_chuẩn²)', Math.hypot(P.U_LAB, M.uncertainty), 1.9293, 4), near('x = 34,5: En', a.params.En, 0.36, 2), same('x = 34,5', a.verdict, 'pass'),
      near('x = 35,7: En', b.params.En, 0.98, 2), same('x = 35,7', b.verdict, 'pass'), near('x = 36,8: En', c.params.En, 1.55, 2), same('x = 36,8', c.verdict, 'fail'), same('Ngày 08/02/2027: dùng được lô B&D/6-26', CE.materialUsable(M, '2027-02-08').ok, true), same('Ngày 09/02/2027: dùng được lô B&D/6-26', CE.materialUsable(M, '2027-02-09').ok, false)];
  } },
  { id: 14, name: 'P0: căn chuẩn độ dày hằng tuần (Đợt 5, ca 2–4, 16, 17)', run() {
    const P = require('./p0'), tam = P.snapGauge({ id: 1, code: 'CAN-1MM-01', nominal_mm: 1, actual_mm: 1, is_provisional: true }), gcn = P.snapGauge({ id: 1, code: 'CAN-1MM-01', nominal_mm: 1, actual_mm: 1.002, u_mm: 0.002, is_provisional: false });
    const w = (R, after, gauge = tam) => P.evaluateWeekly({ gauge, before: { zero: 0, R }, after }), ok = [100, 100.5, 100], a = w(ok), b = w([101.5, 101, 101.5]), b2 = w([101.5, 101, 101.5], { zero: 0, R: ok }), c = w([99.5, 100.5, 101]), g = w(ok, null, gcn);
    const bad = (date) => ({ date, before: { verdict: 'fail' } }), T = (ds) => P.inTrend(ds.map(bad), '2026-12-30') >= P.RULES.trend_n;
    return [near('100,0 / 100,5 / 100,0: R̄ (mm)', a.before.mean, 1.0017, 4), near('E (mm)', a.before.E, 0.0017, 4), near('ΔR (mm)', a.before.dR, 0.005, 3), same('Kết luận', a.verdict, 'pass'), same('Căn chưa hiệu chuẩn: ghi "Tạm"', tam.provisional, true),
      near('101,5 / 101,0 / 101,5: R̄ (mm)', b.before.mean, 1.0133, 4), near('E (mm)', b.before.E, 0.0133, 4), same('Phần Trước', b.before.verdict, 'fail'), same('Bắt buộc nhập phần Sau', b.needAfter && b.verdict === null, true), same('Sau Đạt: báo PT.TB', b2.notify, true), same('Sau Đạt: kết luận', b2.verdict, 'pass'), same('Sau vẫn Không đạt: ngừng sử dụng máy', w([101.5, 101, 101.5], { zero: 0, R: [102, 102, 102] }).stop, true),
      near('99,5 / 100,5 / 101,0: E (mm)', c.before.E, 0.0033, 4), near('ΔR (mm)', c.before.dR, 0.015, 3), same('Phần Trước (ΔR)', c.before.verdict, 'fail'), same('2 lần Trước Không đạt trong 3 tháng: cảnh báo', T(['2026-10-05', '2026-12-28']), true), same('Lần đầu đã quá 3 tháng: cảnh báo', T(['2026-09-28', '2026-12-28']), false),
      near('Có GCN, giá trị thực 1,002: E (mm)', g.before.E, -0.0003, 4), same('Có GCN: kết luận', g.verdict, 'pass'), same('Có GCN: ghi "Tạm"', gcn.provisional, false)];
  } },
  { id: 15, name: 'P0: điểm 0 và hiệu chuẩn khe hở hằng ngày (Đợt 5, ca 10, 11)', run() {
    const P = require('./p0'), gap = (...r) => P.gapState(r.map((result) => ({ result }))), z = (...v) => P.zeroState(v.map((value) => ({ value })));
    return [same('H:P2, H:P2', P.GAP_STATE[gap('H:P2', 'H:P2')], 'Không đạt – không đo mẫu'), same('H:P2, H:P2: lưu mẫu QC phải ghi lý do', !!P.gateText({ gap: gap('H:P2', 'H:P2'), zero: 'ok' }), true), same('H:P2, Hoàn tất', P.GAP_STATE[gap('H:P2', 'done')], 'Hoàn tất'), same('Một lần lỗi', P.GAP_STATE[gap('H:P1')], 'Lỗi, làm lại'),
      same('Hoàn tất, điểm 0 = 0,0: lưu mẫu QC phải ghi lý do', !!P.gateText({ gap: gap('done'), zero: z(0) }), false), same('Điểm 0 = 0,3', P.ZERO_STATE[z(0.3)], 'Không đo, báo Phụ trách thiết bị'), same('Điểm 0 = 0,0', P.ZERO_STATE[z(0)], 'Đạt')];
  } },
  { id: 16, name: 'P0: biên bản định kỳ QF 16-25 (Đợt 5, ca 5, 12–15)', run() {
    const P = require('./p0'), rows = (mx) => [100, 100.1, 100, mx, 100, 99.9].map((read, i) => ({ t: i * 2, read, shown: null })), t = (mx) => P.evaluateTemp({ U: 0.2, corr: [0, 0], top: rows(mx), bottom: rows(100) });
    const gauge = P.snapGauge({ code: 'CAN-1MM-01', nominal_mm: 1, actual_mm: 1, is_provisional: true }), d = (zero2) => P.evaluateThickness([{ gauge, before: { zero: 0, R: [100, 100.5, 100], zero2 }, after: null }]).verdict, s = (x) => P.evaluateTime({ heat: [15, 15, 15], press: [x, x, x] }).verdict;
    return [near('U = 0,2: cận trên (°C)', t(100).hi, 100.8, 1), same('Nhiệt độ cao nhất 100,6', t(100.6).verdict, 'pass'), same('Cao nhất 101,0', t(101).verdict, 'inconclusive'), same('Cao nhất 101,3', t(101.3).verdict, 'fail'), same('Thời gian nén trung bình 15,3 s', s(15.3), 'pass'), same('Thời gian nén trung bình 15,6 s', s(15.6), 'fail'),
      same('Độ dày, Z₂ = 0,0', d(0), 'pass'), same('Độ dày, Z₂ = 0,2', d(0.2), 'fail'), same('Lực 100,5 N, U = 0,3 N', P.evaluateForce({ xs: [100.5, 100.5, 100.5], U: 0.3 }).verdict, 'pass'), same('Lực 101,0 N, U = 0,3 N', P.evaluateForce({ xs: [101, 101, 101], U: 0.3 }).verdict, 'inconclusive'),
      same('Đường kính 10,02 mm (đúng biên)', P.evaluateInitial({ dia: 10.02, surface: 'pass', cutter: 'pass' }).verdict, 'pass'), same('Một phần Không đạt: kết luận chung', P.overall({ a: { verdict: 'pass' }, b: { verdict: 'inconclusive' }, c: { verdict: 'fail' } }), 'fail'), same('Có phần Không kết luận được', P.overall({ a: { verdict: 'pass' }, b: { verdict: 'inconclusive' }, c: null }), 'inconclusive')];
  } },
  { id: 17, name: 'Mẫu chuẩn hằng tháng: hạn đo, nhắc việc, duyệt giới hạn lô QC, bản in (Đợt 5b)', run() {
    const CE = require('./check-eval'), h = require('./helpers'), { buildMonth } = require('./month-1610'), due = (d) => CE.itemDue({ method: 'en', frequency: 'monthly' }, d, h), st = (last, today) => { const m = CE.enMonth(last, today); return m.done ? 'đã đo' : m.late ? 'quá hạn' : 'nhắc'; };
    const gate = (days, open, reason) => { const g = X.enGate({ lastPass: h.addDays('2027-02-10', -days), open, reason, today: '2027-02-10' }); return !g ? 'được duyệt' : g.block ? 'không được duyệt' : 'phải ghi lý do'; };
    const r = (d, En) => ({ date: d, material: 'E&G', assigned: 42.5, U_ref: 1.4, U_lab: 0.9129, readings: [43.2, 43.6], measured: 43.4, En, verdict: En <= 1 ? 'pass' : 'fail', by: 'Người Thử' }), rows = (en) => { const m = buildMonth({ month: '2027-01', en }); return m.enRows.length + m.enBlank; };
    return [same('Đo 02/01: hạn kế tiếp', due('2027-01-02'), '2027-02-07'), same('Đo 31/01: hạn kế tiếp', due('2027-01-31'), '2027-02-07'), same('Đo 05/01, xem 20/01', st('2027-01-05', '2027-01-20'), 'đã đo'), same('Đo 05/01, xem 03/02', st('2027-01-05', '2027-02-03'), 'nhắc'), same('Đo 05/01, xem 10/02', st('2027-01-05', '2027-02-10'), 'quá hạn'),
      same('En ≤ 1 cách 30 ngày', gate(30, false, ''), 'được duyệt'), same('En ≤ 1 cách 40 ngày, chưa ghi lý do', gate(40, false, ''), 'phải ghi lý do'), same('En ≤ 1 cách 40 ngày, có lý do', gate(40, false, 'x'), 'được duyệt'), same('Có En > 1 chưa khắc phục, có lý do', gate(30, true, 'x'), 'không được duyệt'),
      same('QF 16-10 mục 5, 1 lần đo 2 mẫu: số dòng', rows([r('2027-01-04', 0.54), r('2027-01-04', 0.49)]), 2), same('Thêm lần đo lại: số dòng', rows([r('2027-01-04', 1.2), r('2027-01-04', 0.49), r('2027-01-05', 0.6), r('2027-01-05', 0.5)]), 4)];
  } },
];

module.exports = { CASES, INITIAL, DAILY };
