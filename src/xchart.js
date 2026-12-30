'use strict';
// D7.1 – Biểu đồ giá trị đơn (X-chart) cho mẫu QC (HD 19-01 lần 03; ISO 7870-2:2023).
// Module THUẦN: không CSDL, không đọc đồng hồ. Quy tắc (số điểm, bội số σ…) nhận từ cấu hình "qc_rules".
const { mean, stdev } = require('./decision');

const RULES = {
  init_n: 10,        // số kết quả ban đầu để lập giới hạn lô mới
  sigma_n: 20,       // số ngày có kết quả tối thiểu để tính σ chính thức
  warn_k: 2,         // giới hạn cảnh báo ± kσ
  action_k: 3,       // giới hạn hành động ± kσ
  run_n: 7,          // số điểm liên tiếp cùng phía CL
  extra_n: 2,        // số mẫu đo thêm khi C
  lot_months: 3,     // hạn dùng mặc định của lô QC (tháng) từ ngày chuẩn bị
  review_months: 6,  // chu kỳ nhắc xem xét lại σ
  expire_days: 30,   // nhắc trước khi lô mẫu hết hạn
  en_days: 35,       // khi duyệt giới hạn: cần có En ≤ 1 trong số ngày này (mẫu chuẩn đo 1 lần/tháng)
};
const D2 = 1.128; // hệ số d2 cho n = 2 (hằng số thống kê, không phải cấu hình)
const GRADE = { D: 'Đạt', C: 'Cảnh báo', K: 'Không đạt' };

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const eps = (...xs) => 1e-9 * Math.max(1, ...xs.map(Math.abs));
const vn = (v, d = 3) => String(Math.round(v * 10 ** d) / 10 ** d).replace('.', ',');

// Giới hạn tạm từ các kết quả ban đầu: CL = trung bình, σ tạm = độ lệch chuẩn mẫu (n − 1).
function initialLimits(values, rules = RULES) {
  const xs = (values || []).filter(isNum);
  const errors = [];
  if (xs.length !== rules.init_n) errors.push(`Cần đủ ${rules.init_n} kết quả ban đầu (đang có ${xs.length})`);
  if (xs.length < 2) return { ok: false, n: xs.length, CL: xs.length ? xs[0] : null, sigma: null, errors };
  const sigma = stdev(xs);
  if (!(sigma > 0)) errors.push('σ = 0 (các kết quả giống hệt nhau) – không lập được giới hạn kiểm soát');
  return { ok: errors.length === 0, n: xs.length, CL: mean(xs), sigma, errors };
}

// Đường giới hạn quanh CL.
function bands({ CL, sigma }, rules = RULES) {
  return { warnLow: CL - rules.warn_k * sigma, warnHigh: CL + rules.warn_k * sigma, actLow: CL - rules.action_k * sigma, actHigh: CL + rules.action_k * sigma };
}

// σ nhỏ hơn phần đóng góp của độ phân giải (d/√12) → giới hạn hẹp hơn khả năng đọc của máy.
function sigmaBelowResolution(sigma, d) { return isNum(d) && d > 0 && isNum(sigma) && sigma < d / Math.sqrt(12) - 1e-12; }

// σ chính thức = MR̄ / 1,128 (HD 19-01).
// rows: [{ value, lot_id, date: 'YYYY-MM-DD', ts, grade }] – kết quả hằng ngày, KHÔNG gồm các kết quả ban đầu.
// Mỗi ngày (theo từng lô) lấy kết quả đầu tiên; bỏ điểm K (có nguyên nhân) và không ghép cặp qua điểm K; không ghép cặp qua điểm chuyển lô.
function officialSigma(rows, rules = RULES) {
  const byLot = new Map();
  for (const r of rows || []) if (isNum(r.value)) { if (!byLot.has(r.lot_id)) byLot.set(r.lot_id, []); byLot.get(r.lot_id).push(r); }
  const mrs = [], days = new Set();
  let used = 0, excludedK = 0;
  for (const list of byLot.values()) {
    list.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
    const seen = new Set();
    let prev = null;
    for (const r of list) {
      if (r.grade === 'K') { excludedK += 1; prev = null; continue; }
      if (seen.has(r.date)) continue;
      seen.add(r.date); days.add(r.date); used += 1;
      if (prev !== null) mrs.push(Math.abs(r.value - prev));
      prev = r.value;
    }
  }
  const mrBar = mrs.length ? mean(mrs) : null;
  const sigma = mrBar === null ? null : mrBar / D2;
  return { ready: days.size >= rules.sigma_n && sigma > 0, n: days.size, used, pairs: mrs.length, excludedK, mrBar, sigma, need: Math.max(0, rules.sigma_n - days.size) };
}

// Vị trí của 1 giá trị: z = (x − CL)/σ, phía so với CL, vùng.
function place(value, { CL, sigma }, rules = RULES) {
  const d = value - CL, a = Math.abs(d), e = eps(value, CL);
  return { z: d / sigma, side: d > e ? 1 : d < -e ? -1 : 0, zone: a <= rules.warn_k * sigma + e ? 'in' : a <= rules.action_k * sigma + e ? 'warn' : 'out' };
}

// Quy tắc xu hướng. seq: [{ side, zone }] cũ → mới, GỒM điểm hiện tại ở cuối. Điểm nằm đúng CL cắt chuỗi cùng phía.
function trends(seq, rules = RULES) {
  const out = [];
  const cur = seq[seq.length - 1];
  if (!cur || !cur.side) return out;
  const word = cur.side > 0 ? 'trên' : 'dưới';
  const last3 = seq.slice(-3);
  const beyond = (p) => p.zone !== 'in' && p.side === cur.side;
  if (beyond(cur) && last3.filter(beyond).length >= 2) out.push({ code: '2of3', text: `2/3 điểm liên tiếp ngoài ${cur.side > 0 ? '+' : '−'}${rules.warn_k}σ cùng phía` });
  const run = seq.slice(-rules.run_n);
  if (run.length === rules.run_n && run.every((p) => p.side === cur.side)) out.push({ code: 'run', text: `${rules.run_n} điểm liên tiếp cùng phía ${word} đường CL` });
  return out;
}

// Đánh giá 1 kết quả hằng ngày. history: [{ side, zone }] cũ → mới của cùng máy × chỉ tiêu × lô, đã đánh giá theo giới hạn lúc đó.
//   grade: 'D' | 'C' | 'K';  needExtra: phải đo thêm mẫu;  needHandling: phải ghi xử lý.
function evaluateX({ value, CL, sigma, history = [] }, rules = RULES) {
  if (!isNum(value) || !isNum(CL) || !(sigma > 0)) return { ok: false, errors: ['Thiếu giá trị đo hoặc giới hạn kiểm soát đã duyệt'] };
  const p = place(value, { CL, sigma }, rules);
  const b = bands({ CL, sigma }, rules);
  const tr = p.zone === 'out' ? [] : trends([...history, p], rules);
  const grade = p.zone === 'out' ? 'K' : p.zone === 'warn' || tr.length ? 'C' : 'D';
  const reasons = [];
  if (p.zone === 'out') reasons.push(`|x − CL| > ${rules.action_k}σ`);
  if (p.zone === 'warn') reasons.push(`${rules.warn_k}σ < |x − CL| ≤ ${rules.action_k}σ`);
  reasons.push(...tr.map((t) => t.text));
  return { ok: true, errors: [], grade, ...p, ...b, trends: tr, reasons, needExtra: p.zone === 'warn', needHandling: grade === 'K' || tr.length > 0 };
}

// Kết quả đo thêm khi C: mọi mẫu trong ± 2σ → "C – đã xử lý"; có mẫu ngoài ± 2σ → K.
function resolveExtra({ extra, CL, sigma }, rules = RULES) {
  const xs = (extra || []).filter(isNum);
  if (xs.length !== rules.extra_n) return { ok: false, errors: [`Nhập đủ ${rules.extra_n} kết quả đo thêm`] };
  const bad = xs.filter((x) => place(x, { CL, sigma }, rules).zone !== 'in');
  return { ok: true, errors: [], grade: bad.length ? 'K' : 'C', bad, text: bad.length ? `Mẫu đo thêm ${bad.map((x) => vn(x)).join('; ')} ngoài ± ${rules.warn_k}σ` : 'C – đã xử lý' };
}

const sigmaSourceText = (l) => (l.sigma_source === 'mr_20' ? `MR̄/1,128, n = ${l.n}` : `σ tạm = độ lệch chuẩn ${l.n} mẫu ban đầu`);

// Đợt 5b: điều kiện mẫu chuẩn khi duyệt giới hạn lô QC → null = được duyệt | { block, text }.
// lastPass: ngày có En ≤ 1 gần nhất | null; open: có mẫu chuẩn mà lần đo gần nhất En > 1 (chưa có En ≤ 1 mới hơn).
function enGate({ lastPass, open, today, reason }, rules = RULES) {
  if (open) return { block: true, text: 'Máy có kết quả mẫu chuẩn En > 1 chưa khắc phục – không duyệt giới hạn lô QC được' };
  const age = lastPass ? Math.round((Date.parse(today) - Date.parse(lastPass)) / 864e5) : null;
  if ((age === null || age > rules.en_days) && !reason) return { block: false, text: `Máy chưa có kết quả mẫu chuẩn En ≤ 1 trong ${rules.en_days} ngày. Muốn duyệt thì phải ghi lý do.` };
  return null;
}

module.exports = { enGate, RULES, D2, GRADE, initialLimits, bands, sigmaBelowResolution, officialSigma, place, trends, evaluateX, resolveExtra, sigmaSourceText, vn };
