'use strict';
// Đợt 3 – G1 (QF 16-01), G4 (QF 16-04): dựng bảng theo đúng cột biểu mẫu giấy TT 16.
// Hàm thuần (không đụng CSDL / web). Một bảng dùng chung cho trang in và tệp Excel:
//   { formCode, title, columns: [{ header, sub?, width, left? }], rows: [[...]], notes: [] }
const h = require('./helpers');
const CE = require('./check-eval');

// 12 → "1 năm", 6 → "6 tháng", 18 → "18 tháng".
function cycleText(months) {
  const n = Number(months);
  if (!n || n < 1) return '';
  return n % 12 === 0 ? `${n / 12} năm` : `${n} tháng`;
}

function specText(e) {
  const specs = String(e.specs || '').replace(/\r/g, '').trim();
  const out = [];
  if (e.model && !specs.toLowerCase().includes(String(e.model).toLowerCase())) out.push(`Model: ${e.model}`);
  if (specs) out.push(specs);
  else {
    if (e.measuring_range) out.push(`Phạm vi đo: ${e.measuring_range}`);
    if (e.accuracy) out.push(`Độ chính xác: ${e.accuracy}`);
  }
  return out.join('\n');
}

const makerText = (e) => [e.manufacturer, e.country_of_origin].filter((x, i, a) => x && a.indexOf(x) === i).join(' – ');

// Tần suất kiểm tra: theo chỉ tiêu đang dùng (freqs) nếu có, không có → tần suất ghi ở hồ sơ thiết bị.
function checkFreqText(e, freqs = []) {
  if (freqs.length) {
    const order = Object.keys(CE.FREQ_LABEL);
    return [...new Set(freqs)].sort((a, b) => order.indexOf(a) - order.indexOf(b)).map((f) => CE.FREQ_LABEL[f] || f).join('; ');
  }
  if (!e.requires_intermediate_check || !e.intermediate_check_interval) return '';
  if (e.intermediate_check_interval === 'samples') return e.intermediate_check_samples ? `${e.intermediate_check_samples} mẫu/lần` : 'Theo số mẫu';
  return h.labels.icInterval[e.intermediate_check_interval] || '';
}

function statusNote(e) {
  return [e.status !== 'in_use' ? h.labels.status[e.status] : '', e.rarely_used ? 'Ít sử dụng' : ''].filter(Boolean).join('; ');
}

// Năm trong giá trị ngày linh hoạt ("1998", "2019-03", "2019-03-15").
const yearOf = (v) => (/^\d{4}/.test(String(v || '')) ? Number(String(v).slice(0, 4)) : null);

// QF 16-01. freqs: Map(equipment_id → [tần suất]). Thiết bị nhận sau năm lập danh sách không đưa vào.
function equipmentListTable(list, { year, freqs = new Map() }) {
  const rows = list.filter((e) => { const y = yearOf(e.purchase_date) || yearOf(e.in_service_date); return !y || y <= year; });
  return {
    formCode: 'QF 16-01',
    title: `DANH SÁCH THIẾT BỊ NĂM ${year}`,
    columns: [
      { header: 'TT', sub: 'N⁰', width: 5 },
      { header: 'Tên thiết bị', sub: 'Equipment/ Instrument', width: 28, left: true },
      { header: 'Đặc tính kỹ thuật chính', sub: 'Specification', width: 42, left: true },
      { header: 'Mã hiệu', sub: 'Code', width: 12 },
      { header: 'Nhà sản xuất', sub: 'Manufacturer', width: 15 },
      { header: 'Ngày nhận', sub: 'Received date', width: 11 },
      { header: 'Ngày vận hành', sub: 'Use date', width: 11 },
      { header: 'Tần suất kiểm tra', sub: 'Checking frequence', width: 14 },
      { header: 'Tần suất bảo trì', sub: 'Maintenance frequence', width: 12 },
      { header: 'Tần suất hiệu chuẩn', sub: 'Calibration frequence', width: 12 },
      { header: 'Ghi chú', sub: '', width: 14 },
    ],
    rows: rows.map((e, i) => [
      i + 1, [e.name, e.name_en].filter(Boolean).join('/ '), specText(e), e.code, makerText(e),
      h.fmtFlexDate(e.purchase_date) || '-', h.fmtFlexDate(e.in_service_date) || '-',
      checkFreqText(e, freqs.get(e.id)) || '-',
      (e.requires_maintenance && cycleText(e.maintenance_interval_months)) || '-',
      (e.requires_calibration && cycleText(e.calibration_interval_months)) || '-',
      statusNote(e),
    ]),
  };
}

// Độ chính xác yêu cầu: ô "Yêu cầu độ chính xác" của hồ sơ; để trống → lấy từ bảng số hiệu chính của GCN hiện hành.
function requiredAccuracy(e, points = []) {
  const own = String(e.acceptance_criteria || '').trim();
  if (own) return own;
  const byUnit = new Map();
  const texts = [];
  for (const p of points) {
    if (p.accuracy_value !== null && p.accuracy_value !== undefined) {
      const u = p.accuracy_unit || '';
      if (!byUnit.has(u)) byUnit.set(u, new Set());
      byUnit.get(u).add(Number(p.accuracy_value));
    } else if (p.required_accuracy && !texts.includes(p.required_accuracy.trim())) texts.push(p.required_accuracy.trim());
  }
  const out = [];
  for (const [u, set] of byUnit) {
    const v = [...set].sort((a, b) => a - b);
    const f = (x) => `± ${h.fmtNum(x)}`;
    out.push((v.length > 3 ? `${f(v[0])} … ${f(v[v.length - 1])}` : v.map(f).join('; ')) + (u ? ` ${u}` : ''));
  }
  return [...out, ...texts].join('; ');
}

// Tháng hiệu chuẩn theo kế hoạch trong năm: neo = hạn HC kế tiếp, lặp theo chu kỳ.
function calMonths(nextDate, months, year) {
  if (!nextDate) return [];
  const [y, m] = String(nextDate).split('-').map(Number);
  const cyc = Number(months) || 0;
  if (cyc < 1) return y === year ? [m] : [];
  const out = [];
  for (let k = 1; k <= 12; k += 1) if ((((year - y) * 12 + k - m) % cyc + cyc) % cyc === 0) out.push(k);
  return out;
}

// QF 16-04. done: Map(equipment_id → ['YYYY-MM-DD', …] các lần HC/KĐ trong năm); points: Map(equipment_id → điểm HC).
// Thiết bị chưa đến kỳ trong năm (VD chu kỳ 5 năm) không đưa vào bảng, trả ở notDue để người lập kiểm tra.
function calibrationPlanTable(list, { year, today, done = new Map(), points = new Map() }) {
  const rows = [];
  const notDue = [];
  const noDate = [];
  const noAccuracy = [];
  for (const e of list) {
    const d = [...new Set(done.get(e.id) || [])].sort();
    const next = e.next_calibration_date ? String(e.next_calibration_date).slice(0, 10) : null;
    const months = calMonths(next, e.calibration_interval_months, year);
    const overdue = !!next && next < today && Number(next.slice(0, 4)) < year && year <= Number(today.slice(0, 4));
    if (!months.length && !d.length && !overdue && next) { notDue.push({ code: e.code, next }); continue; }
    if (!next) noDate.push(e.code);
    const when = [];
    if (months.length) when.push(months.map((m) => `Tháng ${m}/${year}`).join(', '));
    else if (!next && !d.length) when.push('Chưa có hạn HC');
    if (overdue) when.push(`Quá hạn từ ${h.fmtDate(next)}`);
    if (d.length) when.push(`Đã HC ${d.map((x) => h.fmtDate(x)).join(', ')}`);
    const acc = requiredAccuracy(e, points.get(e.id));
    if (!acc) noAccuracy.push(e.code);
    rows.push([
      rows.length + 1, e.name, e.code, e.country_of_origin || '', specText(e), acc, e.purpose || '',
      e.calibration_interval_months ? Math.round((e.calibration_interval_months / 12) * 100) / 100 : '', when.join('\n'),
    ]);
  }
  return {
    formCode: 'QF 16-04',
    title: `DANH MỤC THIẾT BỊ CẦN KIỂM TRA, HIỆU CHUẨN NĂM ${year}`,
    columns: [
      { header: 'STT', width: 5 },
      { header: 'TÊN THIẾT BỊ', width: 26, left: true },
      { header: 'MÃ HIỆU', width: 12 },
      { header: 'NƯỚC SẢN XUẤT', width: 13 },
      { header: 'ĐẶC TÍNH KỸ THUẬT', width: 40, left: true },
      { header: 'ĐỘ CHÍNH XÁC YÊU CẦU', width: 18 },
      { header: 'CHỨC NĂNG SỬ DỤNG', width: 22, left: true },
      { header: 'CHU KỲ HIỆU CHUẨN (năm)', width: 11 },
      { header: 'THỜI GIAN THỰC HIỆN', width: 18 },
    ],
    rows, notDue, noDate, noAccuracy,
  };
}

// Các kế hoạch đã có (QF 16-02, 16-02-1, 16-05, 16-21) → bảng để xuất Excel.
function planTable(kind, year, rows, fromItems) {
  const uniq = (a) => [...new Set(a.filter(Boolean))].join('; ');
  if (kind === 'check') {
    return {
      formCode: 'QF 16-05', title: `KẾ HOẠCH KIỂM TRA THIẾT BỊ GIỮA HAI KỲ HIỆU CHUẨN NĂM ${year}`,
      columns: [{ header: 'STT', width: 5 }, { header: 'TÊN THIẾT BỊ', width: 26, left: true }, { header: 'MÃ HIỆU', width: 12 }, { header: 'NỘI DUNG THỰC HIỆN', width: 46, left: true },
        { header: 'GIỚI HẠN CHO PHÉP', width: 24 }, { header: 'TẦN SUẤT KIỂM TRA (lần/năm)', width: 14 }, { header: 'THỜI GIAN THỰC HIỆN', width: 20 }, { header: 'GHI CHÚ', width: 26, left: true }],
      rows: rows.map((e, i) => (fromItems
        ? [i + 1, e.name, e.code, e.lines.map((l) => (e.lines.length > 1 ? '– ' : '') + l.content).join('\n'), e.lines.map((l) => l.limit || 'Chưa quy định').join('\n'),
          uniq(e.lines.map((l) => l.per_year)), uniq(e.lines.map((l) => l.when)), uniq(e.lines.map((l) => l.note))]
        : [i + 1, e.name, e.code, e.intermediate_check_content || '', e.intermediate_check_tolerance || '', e.per_year, e.when, e.intermediate_check_form || ''])),
    };
  }
  if (kind === 'maintenance') {
    const months = Array.from({ length: 12 }, (_, i) => i + 1);
    const mark = (plan, done, m) => (done.includes(m) ? '✓' : plan.includes(m) ? 'x' : '');
    return {
      formCode: 'QF 16-02', title: `KẾ HOẠCH KIỂM TRA/BẢO TRÌ THIẾT BỊ NĂM ${year}`,
      columns: [{ header: 'STT', width: 5 }, { header: 'Mã hiệu', width: 12 }, { header: 'Thiết bị – Nội dung', width: 50, left: true }, ...months.flatMap((m) => [{ header: `T${m} N`, width: 5 }, { header: `T${m} B`, width: 5 }])],
      rows: rows.map((e, i) => [i + 1, e.code, [`${e.name}${e.n_note ? ' ' + e.n_note : ''}`, e.internal_maintenance && `N: ${e.internal_maintenance}`, e.external_maintenance_plan && `B: ${e.external_maintenance_plan}`].filter(Boolean).join('\n'),
        ...months.flatMap((m) => [mark(e.n, e.doneN, m), mark(e.b, e.doneB, m)])]),
      footnote: 'Ghi chú: (1) thực hiện hằng ngày, trước khi sử dụng · (2) thực hiện hằng tuần · N: nội bộ · B: bên ngoài · x: kế hoạch · ✓: đã thực hiện.',
    };
  }
  if (kind === 'maintenance_external') {
    return {
      formCode: 'QF 16-02-1', title: `BẢNG TỔNG HỢP KẾT QUẢ SAU BẢO TRÌ BÊN NGOÀI NĂM ${year}`,
      columns: [{ header: 'STT', width: 5 }, { header: 'TÊN THIẾT BỊ', width: 28, left: true }, { header: 'MÃ HIỆU', width: 12 }, { header: 'CHỨC NĂNG', width: 28, left: true }, { header: 'VỊ TRÍ', width: 18 },
        { header: 'THỜI GIAN BẢO TRÌ', width: 14 }, { header: 'KẾT QUẢ SAU BẢO TRÌ', width: 30, left: true }, { header: 'GHI CHÚ', width: 30, left: true }],
      rows: rows.map((m, i) => [i + 1, m.name, m.code, m.purpose || '', m.location || '', h.fmtDate(m.performed_date || m.reported_date), m.verification || h.labels.maintStatus[m.status], [m.title, m.performed_by].filter(Boolean).join(' – ')]),
    };
  }
  return {
    formCode: 'QF 16-21', title: `KẾ HOẠCH VẬN HÀNH THIẾT BỊ ÍT SỬ DỤNG CỦA PHÒNG KIỂM NGHIỆM NĂM ${year}`,
    columns: [{ header: 'STT', width: 5 }, { header: 'PHÉP THỬ', width: 34, left: true }, { header: 'THIẾT BỊ', width: 34, left: true }, { header: 'THỜI GIAN THỰC HIỆN', width: 16 }, { header: 'NGƯỜI THỰC HIỆN', width: 18 }, { header: 'NGƯỜI KIỂM TRA', width: 18 }, { header: 'GHI CHÚ', width: 16 }],
    rows: rows.map((e, i) => [i + 1, e.purpose || '', `${e.code} – ${e.name}`, '', '', '', '']),
  };
}

module.exports = { cycleText, specText, checkFreqText, equipmentListTable, requiredAccuracy, calMonths, calibrationPlanTable, planTable };
