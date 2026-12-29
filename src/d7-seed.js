'use strict';
// D7.9 (phần 4a) – dữ liệu khởi tạo mẫu QC X-chart và mẫu chuẩn En cho 5 máy Mooney. Chỉ là giá trị ban đầu, sau đó sửa trên giao diện.
// Hàm planD7 THUẦN: nhận dữ liệu hiện có → danh sách việc sẽ làm. Ô đã có giá trị thì giữ, không ghi đè.
const MACHINES = [
  { code: '57/TB', resolution: 0.5 }, { code: '133/TB', resolution: 0.5 }, { code: '159/TB', resolution: 0.5 }, { code: '171/TB', resolution: 0.5 },
  { code: '148/TB', resolution: null }, // Montech: tài liệu chưa ghi bậc đọc → PTN nhập
];
const CERT = 'CN số 27/2026/RM – Viện NC Cao su Việt Nam';
const MATERIALS = [
  { code: 'E&G/6-26', name: 'Mẫu chuẩn độ nhớt Mooney E&G/6-26', kind: 'crm', unit: 'MU', assigned_value: 42.5, uncertainty: 1.4, coverage_k: 2, lot_no: 'E&G/6-26', certificate_no: CERT, expiry_date: '2027-02-04' },
  { code: 'F&H/6-26', name: 'Mẫu chuẩn độ nhớt Mooney F&H/6-26', kind: 'crm', unit: 'MU', assigned_value: 59.6, uncertainty: 1.6, coverage_k: 2, lot_no: 'F&H/6-26', certificate_no: CERT, expiry_date: '2027-02-04' },
];
const U_LAB = 0.9129, N_READINGS = 2;
const EN = { category: 'periodic', frequency: 'weekly', form_code: 'QF 16-10', method: 'en', decision_rule: 'en', limit_text: 'En ≤ 1', limit_mode: 'relative', reference_mode: 'interpolate' };
const TARGET = [
  { group: '6a', set: { method: 'xchart', decision_rule: 'xchart', limit_text: null, notes: 'Giới hạn theo lô × máy, xem trang Mẫu QC (HD 19-01).' }, fill: { unit: 'MU' }, useResolution: true,
    create: { name: 'Mẫu QC', category: 'routine', frequency: 'daily', form_code: 'QF 16-10', limit_mode: 'relative', reference_mode: 'interpolate' }, done: (i) => i.method === 'xchart' },
  { group: '6b', set: { name: 'Mẫu chuẩn mức độ nhớt thấp (En ≤ 1)', notes: null }, fill: { unit: 'MU', u_lab: U_LAB, n_readings: N_READINGS, material: 'E&G/6-26' }, create: EN, done: (i) => !!i.reference_material_id && i.u_lab !== null && i.n_readings !== null },
  { group: '6c', set: { name: 'Mẫu chuẩn mức độ nhớt cao (En ≤ 1)', notes: null }, fill: { unit: 'MU', u_lab: U_LAB, n_readings: N_READINGS, material: 'F&H/6-26' }, create: EN, done: () => true },
];
const FIELD_LABEL = { name: 'Tên', method: 'Cách tính', decision_rule: 'Quy tắc', limit_text: 'Ghi chú giới hạn', notes: 'Ghi chú', unit: 'Đơn vị', u_lab: 'U_PTN', n_readings: 'Số lần đo', material: 'Mẫu chuẩn', resolution: 'Độ phân giải' };

// equipment: [{ id, code, name, status }]; items: chỉ tiêu đang dùng của các máy; materials: [{ id, code }]
function planD7({ equipment, items, materials }) {
  const norm = (s) => String(s || '').trim().toLowerCase();
  const matBy = new Map(materials.map((m) => [norm(m.code), m]));
  const matPlan = MATERIALS.map((m) => ({ ...m, status: matBy.has(norm(m.code)) ? 'exists' : 'new' }));
  const rows = [];
  for (const mc of MACHINES) {
    const e = equipment.find((x) => norm(x.code) === norm(mc.code)) || null;
    for (const t of TARGET) {
      const row = { code: mc.code, equipment: e, group: t.group, changes: [], values: {}, notes: [] };
      rows.push(row);
      if (!e || e.status === 'retired') { row.status = 'missing'; row.notes.push(e ? 'Thiết bị đã ngưng sử dụng' : 'Không có thiết bị mã này'); row.name = t.set.name || t.create.name; continue; }
      const it = items.find((x) => x.equipment_id === e.id && x.group_code === t.group && x.active);
      const fill = { ...t.fill, ...(t.useResolution && mc.resolution ? { resolution: mc.resolution } : {}) };
      row.name = (t.set.name || (it && it.name) || t.create.name);
      row.item = it || null;
      if (t.useResolution && !mc.resolution && !(it && it.resolution !== null)) row.notes.push('Chưa có độ phân giải trong tài liệu: PTN nhập ở Chỉ tiêu kiểm tra');
      if (it && t.done(it)) { row.status = 'exists'; continue; }
      row.status = it ? 'update' : 'new';
      if (!it) { row.values = { group_code: t.group, ...t.create, ...t.set, ...fill }; }
      else {
        row.values = { ...t.set };
        for (const [k, v] of Object.entries(fill)) {
          const cur = k === 'material' ? it.reference_material_id : it[k];
          if (cur === null || cur === undefined || cur === '') row.values[k] = v; else if (k !== 'material' && String(cur) !== String(v)) row.notes.push(`${FIELD_LABEL[k]} đang là ${cur}: giữ nguyên`);
        }
      }
      for (const [k, v] of Object.entries(row.values)) {
        const from = it ? (k === 'material' ? null : it[k]) : null;
        if (FIELD_LABEL[k] && String(from ?? '') !== String(v ?? '')) row.changes.push({ field: k, label: FIELD_LABEL[k], from: from ?? null, to: v });
      }
    }
  }
  return { materials: matPlan, rows };
}
// D7.3 mục 5 (phần 4b) – việc bảo trì ban đầu. (*) = hiệu chuẩn mômen lại.
const W = (name, frequency, o = {}) => ({ name, frequency, input_kind: 'tick', unit: null, needs_torque_cal: false, ...o });
// after: xếp ngay sau việc đứng trước (cùng số thứ tự), nên máy đã nạp danh sách cũ thêm vào vẫn đúng chỗ.
const PRESSURE = [W('Áp suất khí', 'ngay', { input_kind: 'so', unit: 'bar' }), W('Áp suất mâm trên', 'ngay', { input_kind: 'so', unit: 'bar', after: true }), W('Áp suất mâm dưới', 'ngay', { input_kind: 'so', unit: 'bar', after: true })];
const WALLACE = [
  W('Vệ sinh rôto, khuôn sau mỗi mẫu', 'ngay'), ...PRESSURE, W('Tra dầu bi dầm chữ U', 'ngay'), W('Rôto quay tự do, không tiếng lạ', 'ngay'),
  W('Kiểm tra mức dầu hộp số (EP320)', 'tuan'), W('Vệ sinh khoang khuôn', 'tuan'), W('Thay dầu hộp số', '6_thang'), W('Thay ổ bi trục đứng', 'nam'),
  W('Tháo khuôn vệ sinh', 'su_kien', { needs_torque_cal: true }), W('Thay bi dầm chữ U', 'su_kien', { needs_torque_cal: true }),
];
const MONTECH = [
  W('Vệ sinh rôto, khuôn', 'ngay'), ...PRESSURE, W('Rôto quay tự do', 'ngay'), W('Vệ sinh khoang khuôn', 'tuan'), W('Tháo khuôn vệ sinh', 'su_kien', { needs_torque_cal: true }),
];
const TASKS = { '57/TB': WALLACE, '133/TB': WALLACE, '159/TB': WALLACE, '171/TB': WALLACE, '148/TB': MONTECH };
// tasks: việc đã có (kể cả ngừng dùng) → trùng tên trên cùng máy thì bỏ qua.
function planTasks({ equipment, tasks }) {
  const norm = (s) => String(s || '').trim().toLowerCase();
  return Object.entries(TASKS).flatMap(([code, list]) => {
    const e = equipment.find((x) => norm(x.code) === norm(code)) || null;
    return list.map((t, i) => ({ ...t, code, equipment: e, seq: list.slice(0, i + 1).filter((x) => !x.after).length, status: !e || e.status === 'retired' ? 'missing' : tasks.some((x) => x.equipment_id === e.id && norm(x.name) === norm(t.name)) ? 'exists' : 'new' }));
  });
}
// D7.9 (phần 4c) – bộ gá và chỉ tiêu QF 16-22, QF 16-23. Chỉ tạo mới; máy đã có chỉ tiêu cùng loại (kể cả ngừng dùng) thì bỏ qua.
const KIT = { name: 'Bộ gá hiệu chuẩn mômen Wallace', weights: '46/TB-6,7', m1_name: '46/TB-6', m1_match: 'PC-1', m2_name: '46/TB-7', m2_match: 'PC-2', friction: 0.1, r_mm: 41.465, u_mm: 0.05,
  note: 'r tạm tính theo thiết kế (HD 16-08 Phụ lục 1); U = 0,05 mm là giả thiết. Thay bằng r đo thực tế.' };
const base = { category: 'periodic', frequency: '3m', plan_months: '2, 5, 8, 11', reference_mode: 'interpolate', nominal: null, resolution: null, ref_resolution: null, limit_mode: 'relative' };
const mooneyItems = (mc) => [
  { ref: null, notes: mc.resolution ? [] : ['Phần mềm hãng, chưa liên kết chuẩn. Độ phân giải: PTN nhập'], methods: ['torque', 'torque_sw'], values: { ...base, group_code: '6d', name: 'Mômen xoắn', form_code: 'QF 16-22', unit: 'MU', lower_limit: -0.5, upper_limit: 0.5, ...(mc.resolution ? { method: 'torque', decision_rule: 'reading_simple', resolution: mc.resolution } : { method: 'torque_sw', decision_rule: 'simple', nominal: 100 }) } },
  { ref: 'L 1', notes: [], methods: ['speed'], values: { ...base, group_code: '6e', name: 'Tốc độ rôto (thời gian 10 vòng)', form_code: 'QF 16-22', unit: 's', method: 'speed', decision_rule: 'simple', limit_mode: 'absolute', lower_limit: 297, upper_limit: 303 } },
  { ref: '06/TB', notes: [], methods: ['plate_temp'], values: { ...base, group_code: '6f', name: 'Nhiệt độ mâm', form_code: 'QF 16-23', unit: '°C', method: 'plate_temp', decision_rule: 'guarded', frequency: '6m', plan_months: '10', nominal: 100, lower_limit: -0.5, upper_limit: 0.5, resolution: 0.1, ref_resolution: 0.1 } },
];
function planMooney({ equipment, items, kits }) {
  const find = (code) => equipment.find((x) => String(x.code).replace(/\s+/g, '').toLowerCase() === code.replace(/\s+/g, '').toLowerCase()) || null;
  const w = find(KIT.weights);
  const rows = MACHINES.flatMap((mc) => { const e = find(mc.code); return mooneyItems(mc).map((x) => { const ref = x.ref ? find(x.ref) : null;
    return { code: mc.code, equipment: e, ref, ref_code: x.ref, values: x.values, notes: [...x.notes, ...(x.ref && !ref ? [`Không có chuẩn mã ${x.ref}: PTN chọn sau`] : [])], status: !e || e.status === 'retired' ? 'missing' : items.some((i) => i.equipment_id === e.id && x.methods.includes(i.method)) ? 'exists' : 'new' }; }); });
  return { kit: { ...KIT, equipment: w, status: kits.length ? 'exists' : w ? 'new' : 'missing' }, rows };
}
const hasPreset = (code) => Object.hasOwn(TASKS, String(code || '').trim().toUpperCase());
module.exports = { hasPreset, planMooney, KIT, planTasks, planD7, MACHINES, MATERIALS, U_LAB };
