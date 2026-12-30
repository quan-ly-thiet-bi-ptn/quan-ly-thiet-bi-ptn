'use strict';
// D6.2 – cấu hình kiểm tra KHỞI TẠO theo HD 16-02 lần 03 (hiệu lực 21/12/2026) và trả lời của PTN (21/12/2026).
// Đây CHỈ là dữ liệu nạp lần đầu (qua công cụ "Nạp cấu hình kiểm tra", có chạy thử). Sau khi nạp, mọi giá trị
// được lưu trong bảng equipment_check_items và sửa trên giao diện – phần mềm không đọc lại file này để tính toán.
//
// Giới hạn ghi dạng [LL, UL] TƯƠNG ĐỐI so với danh định (limit_mode 'relative'), trừ khi ghi absolute: true.
// resolution / ref_resolution: chỉ điền khi tài liệu đã nêu (D4.6); còn lại để trống → phiếu kiểm tra nhắc PT.TB nhập.

const Q3 = '2,5,8,11'; // tháng thực hiện kế hoạch 2026 (D6.4) – PT.TB chỉnh từng dòng

const BALANCES = ['85/TB', '87/TB', '128/TB', '163/TB'];
const MOONEY = ['57/TB', '90/TB', '92/TB', '133/TB', '148/TB', '155/TB', '159/TB', '160/TB', '162/TB', '171/TB', '172/TB'];

const oven = (name, nominal, tol, extra = {}) => ({
  name, category: 'periodic', frequency: '3m', form_code: 'QF 16-12', method: 'setpoint', decision_rule: 'simple',
  unit: '°C', nominal, limits: [-tol, tol], ref: '06/TB', reference_mode: 'interpolate', ref_resolution: 0.1, plan_months: Q3, ...extra,
});

const GROUPS = [
  { group: '1a', equipment: BALANCES, items: [{
    name: 'Kiểm tra mức cân thường dùng 20 g (HD 16-07 mục 5.1)', category: 'routine', frequency: 'daily', form_code: 'QF 16-09',
    method: 'indication', decision_rule: 'simple', unit: 'mg', nominal: 20000, nominal_text: '20 g', limits: [-1.0, 1.0],
    ref: '127/TB-A', reference_mode: 'exact', ref_resolution: 0,
    per: { '85/TB': { resolution: 0.1 } },
  }] },
  { group: '1b', equipment: BALANCES, items: [{
    name: 'Độ lặp lại, tải lệch tâm, các mức cân ⅓ Max – ½ Max – Max (HD 16-07 mục 5.2)', category: 'periodic', frequency: '3m', form_code: 'QF 16-16',
    method: 'indication', decision_rule: 'simple', unit: 'mg', nominal_text: '⅓ Max, ½ Max, Max', limit_text: 'Theo HD 16-07 mục 8 (mpe sau sử dụng = 2 × mpe ban đầu)',
    ref: '127/TB-A', reference_mode: 'exact', ref_resolution: 0, plan_months: Q3,
  }] },
  { group: '2', equipment: ['08/TB', '37/TB'], items: [oven('Nhiệt độ tại 100 °C (đầu dò)', 100, 5)] },
  { group: '2', equipment: ['38/TB', '161/TB'], items: [oven('Nhiệt độ tại 70 °C (đầu dò)', 70, 5), oven('Nhiệt độ tại 105 °C (đầu dò)', 105, 5)] },
  { group: '2', equipment: ['84/TB'], items: [oven('Nhiệt độ tại 105 °C (đầu dò)', 105, 5)] },
  { group: '2', equipment: ['165/TB'], items: [oven('Nhiệt độ tại 105 °C (đầu dò)', 105, 2)] },
  { group: '3', equipment: ['89/TB', '154/TB', '167/TB', '177/TB'],
    items: [1, 2, 3, 4].map((n) => oven(`Nhiệt độ ngăn ${n} tại 140 °C`, 140, 0.5, {
      form_code: 'QF 16-13', decision_rule: 'guarded', per: { '89/TB': { resolution: 0.1 } },
    })) },
  { group: '4', equipment: ['95/TB', '149/TB', '164/TB'], items: [oven('Nhiệt độ tại 550 °C (đầu dò)', 550, 25)] },
  { group: '5', equipment: ['29/TB', '42/TB', '178/TB'], items: [
    oven('Nhiệt độ mâm trên tại 150 °C', 150, 3, { form_code: 'QF 16-15' }),
    oven('Nhiệt độ mâm dưới tại 150 °C', 150, 3, { form_code: 'QF 16-15' }),
    { name: 'Thời gian ép 5 phút', category: 'periodic', frequency: '3m', form_code: 'QF 16-15', method: 'indication', decision_rule: 'simple',
      unit: 'phút', nominal: 5, limits: [-0.2, 0.2], ref: 'L 1', reference_mode: 'interpolate', plan_months: Q3,
      notes: 'Đo bằng đồng hồ bấm giây L 1 / L 2; quy tắc theo TUR (D6.3) với U của đồng hồ bấm giây theo GCN.' },
  ] },
  { group: '6a', equipment: MOONEY, items: [{
    name: 'Mẫu QC', category: 'routine', frequency: 'daily', form_code: 'QF 16-10', method: 'control_limits', decision_rule: 'control_limits',
    limit_text: 'Lmin – Lmax của lô mẫu QC', notes: 'Chọn lô mẫu QC (danh mục chất chuẩn) và nhập TB, s, Lmin, Lmax.',
  }] },
  { group: '6b', equipment: MOONEY, items: [{
    name: 'Mẫu chuẩn (En ≤ 1)', category: 'periodic', frequency: 'monthly', form_code: 'QF 16-10', method: 'en', decision_rule: 'en',
    limit_text: 'En ≤ 1', notes: 'Chọn mẫu chuẩn (giá trị ấn định ± U) và nhập U_PTN của chỉ tiêu.',
  }] },
  { group: '7', equipment: ['150/TB', '175/TB'], items: [{
    name: 'Tốc độ vòng quay 14 000 v/ph', category: 'periodic', frequency: '3m', form_code: 'QF 16-20', method: 'indication', decision_rule: 'guarded',
    unit: 'v/ph', nominal: 14000, limits: [-200, 200], ref: '74/TB', reference_mode: 'interpolate', plan_months: Q3,
  }] },
  { group: '8a', equipment: ['169/TB', '173/TB'], items: [{
    name: 'Nhiệt độ trục cán (cảm biến trên máy)', category: 'routine', frequency: 'daily', form_code: 'QF 16-18', method: 'monitor', decision_rule: 'monitor',
    unit: '°C', nominal: 30, limits: [-5, 5], notes: 'Không có chuẩn ngoài → không tính U, ghi "theo dõi".',
  }] },
  { group: '8b', equipment: ['169/TB', '173/TB'], items: [
    { name: 'Khe hở trục cán (HD 16-03)', category: 'periodic', frequency: '3m', form_code: 'QF 16-19', method: 'setpoint', decision_rule: 'simple',
      unit: 'mm', absolute: true, limits: [1.52, 1.86], ref: '138/TB', reference_mode: 'interpolate', plan_months: Q3 },
    { name: 'Tốc độ trục cán 24,0 v/ph', category: 'periodic', frequency: '3m', form_code: 'QF 16-19', method: 'indication', decision_rule: 'simple',
      unit: 'v/ph', nominal: 24.0, limits: [-1, 1], ref: '74/TB', reference_mode: 'interpolate', plan_months: Q3,
      notes: 'Nằm ngoài điểm HC của 74/TB → phần mềm cảnh báo "ngoài phạm vi hiệu chuẩn của chuẩn" (D6.2 ghi chú).' },
    { name: 'Tốc độ trục cán 33,6 v/ph', category: 'periodic', frequency: '3m', form_code: 'QF 16-19', method: 'indication', decision_rule: 'simple',
      unit: 'v/ph', nominal: 33.6, limits: [-1, 1], ref: '74/TB', reference_mode: 'interpolate', plan_months: Q3 },
  ] },
  { group: '9', equipment: ['170/TB'], items: [4.01, 7.0, 10.01].map((ph) => ({
    name: `Kiểm tra sau hiệu chuẩn – dung dịch pH ${String(ph.toFixed(2)).replace('.', ',')} (HD 16-04)`, category: 'routine', frequency: 'each_use',
    form_code: 'QF 16-11', method: 'indication', decision_rule: 'simple', unit: 'pH', nominal: ph, limits: [-0.05, 0.05], reference_mode: 'exact',
    notes: 'Chọn dung dịch chuẩn (U theo giấy chứng nhận); quy tắc theo TUR (D6.3).',
  })) },
  { group: '10', equipment: ['156/TB'], items: [
    { name: 'Độ thu hồi (NH4)2SO4 0,020 N (HD 16-11)', category: 'periodic', frequency: 'procedure', form_code: 'QF 16-17', method: 'setpoint', decision_rule: 'simple',
      unit: '%', absolute: true, limits: [97, 103], plan_months: '5,10', notes: 'Chọn dung dịch (NH4)2SO4 trong danh mục chất chuẩn.' },
    { name: 'Độ kín', category: 'periodic', frequency: '6m', form_code: 'QF 16-17', method: 'monitor', decision_rule: 'monitor',
      limit_text: 'Kín – không rò rỉ', plan_months: '5,10' },
  ] },
];

// Danh sách phẳng: một dòng cho mỗi (thiết bị × chỉ tiêu).
function seedRows() {
  const rows = [];
  for (const g of GROUPS) {
    for (const code of g.equipment) {
      g.items.forEach((it) => {
        const { per, limits, absolute, ref, ...rest } = it;
        rows.push({
          group_code: g.group, equipment_code: code, ref_code: ref || null,
          lower_limit: limits ? limits[0] : null, upper_limit: limits ? limits[1] : null,
          limit_mode: absolute ? 'absolute' : 'relative',
          ...rest, ...((per && per[code]) || {}),
        });
      });
    }
  }
  return rows;
}

const D6_CODES = () => [...new Set(seedRows().map((r) => r.equipment_code))];

module.exports = { GROUPS, seedRows, D6_CODES };
