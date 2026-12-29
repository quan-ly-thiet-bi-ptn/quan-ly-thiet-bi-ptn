const test = require('node:test');
const assert = require('node:assert/strict');
const { convertPoint } = require('../src/datatools');
const { seedRows, D6_CODES } = require('../src/d6-seed');

test('C1: chuyển 1 dòng bảng số hiệu chính (dữ liệu dạng GCN thật)', () => {
  const r = convertPoint({ point: '140,0 0C', correction: '+ 0,2 0C', uncertainty: '0,2 0C', required_accuracy: '1,53 0C' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.values, { point_value: 140, point_unit: '°C', correction_value: 0.2, correction_unit: '°C', uncertainty_value: 0.2, uncertainty_unit: '°C', accuracy_value: 1.53, accuracy_unit: '°C' });
  assert.ok(r.notes.some((n) => /không có ±/.test(n)), 'độ chính xác không có ± phải có ghi chú');
});
test('C1: số hiệu chính "0" không đơn vị → lấy đơn vị của độ KĐBĐ, có ghi chú', () => {
  const r = convertPoint({ point: '2.000 g', correction: '0', uncertainty: '3 mg', required_accuracy: '10 mg' });
  assert.equal(r.values.correction_unit, 'mg'); assert.equal(r.values.point_value, 2000);
  assert.ok(r.notes.length >= 2);
});
test('C1: đơn vị số hiệu chính khác độ KĐBĐ → không chuyển (bỏ qua, báo lỗi)', () => {
  const r = convertPoint({ point: '20 g', correction: '0,1 g', uncertainty: '0,2 mg', required_accuracy: null });
  assert.equal(r.ok, false); assert.equal(r.values, null);
});
test('D6.2: bảng khởi tạo đủ dòng, đúng các giá trị đã chốt với PTN', () => {
  const rows = seedRows();
  const one = (code, re) => rows.find((r) => r.equipment_code === code && re.test(r.name));
  assert.equal(one('165/TB', /105/).upper_limit, 2, '165/TB ± 2 °C (câu 5)');
  assert.equal(one('89/TB', /ngăn 1/).decision_rule, 'guarded');
  assert.equal(one('177/TB', /ngăn 1/).upper_limit, 0.5, 'nhóm lão hoá có 177/TB (câu 3)');
  assert.equal(rows.some((r) => r.equipment_code === '19/TB'), false, '19/TB không có trong D6.2');
  assert.equal(one('29/TB', /Thời gian/).upper_limit, 0.2, 'thời gian ép ± 0,2 phút (câu 2)');
  assert.equal(one('57/TB', /Mẫu chuẩn/).frequency, 'weekly', 'mẫu chuẩn 1 tuần (câu 4)');
  assert.equal(rows.some((r) => ['73/TB', '158/TB', '141/TB', '98/TB'].includes(r.equipment_code)), false, 'không thêm COD, cân kỹ thuật (câu 6)');
  assert.equal(one('150/TB', /Tốc độ/).decision_rule, 'guarded');
  assert.equal(one('169/TB', /Khe hở/).limit_mode, 'absolute');
  // QF 16-05 (giữa kỳ) chỉ gồm các dòng 1b, 2, 3, 4, 5, 6b, 7, 8b, 10 (D6.5)
  const periodic = [...new Set(rows.filter((r) => r.category === 'periodic').map((r) => r.group_code))].sort();
  assert.deepEqual(periodic, ['10', '1b', '2', '3', '4', '5', '6b', '7', '8b'].sort());
  assert.equal(D6_CODES().length, 37);
});

test('D7.9 (4a): chỉ sửa 5 máy Mooney, giữ ô đã có giá trị, chạy lại không đổi gì', () => {
  const { planD7 } = require('../src/d7-seed');
  const equipment = ['57/TB', '133/TB', '159/TB', '171/TB', '148/TB', '90/TB'].map((code, i) => ({ id: i + 1, code, status: 'in_use' }));
  const base = { active: true, unit: null, resolution: null, u_lab: null, n_readings: null, reference_material_id: null };
  const items = equipment.flatMap((e) => [{ ...base, id: e.id * 10, equipment_id: e.id, group_code: '6a', name: 'Mẫu QC', method: 'control_limits' }, { ...base, id: e.id * 10 + 1, equipment_id: e.id, group_code: '6b', name: 'Mẫu chuẩn (En ≤ 1)', method: 'en', u_lab: e.id === 1 ? 1.2 : null }]);
  const p = planD7({ equipment, items, materials: [] });
  assert.equal(p.rows.length, 15);
  assert.equal(p.rows.filter((r) => r.status === 'update').length, 10);
  assert.equal(p.rows.filter((r) => r.status === 'new').length, 5);
  assert.ok(!p.rows.some((r) => r.code === '90/TB'));
  assert.equal(p.rows[1].values.u_lab, undefined);
  assert.equal(p.rows.find((r) => r.code === '148/TB' && r.group === '6a').values.resolution, undefined);
  assert.equal(p.rows[0].values.resolution, 0.5);
  const after = [];
  p.rows.forEach((r) => { const { material, ...v } = r.values; after.push({ ...base, ...(r.item || {}), ...v, equipment_id: r.equipment.id, group_code: r.group, active: true, reference_material_id: material ? 1 : null }); });
  const again = planD7({ equipment, items: after, materials: p.materials });
  assert.ok(again.rows.every((r) => r.status === 'exists'));
  assert.ok(again.materials.every((m) => m.status === 'exists'));
});

test('D7.3: danh sách việc khởi tạo – 4 Wallace 12 việc, Montech 7 việc, chạy lại không tạo trùng', () => {
  const { planTasks } = require('../src/d7-seed');
  const equipment = ['57/TB', '133/TB', '159/TB', '171/TB', '148/TB', '90/TB'].map((code, i) => ({ id: i + 1, code, status: 'in_use' }));
  const p = planTasks({ equipment, tasks: [] });
  assert.equal(p.length, 55); assert.ok(p.every((r) => r.status === 'new'));
  assert.equal(p.filter((r) => r.needs_torque_cal).length, 9);
  assert.ok(!p.some((r) => r.code === '148/TB' && /U|EP320/.test(r.name)));
  assert.ok(planTasks({ equipment, tasks: p.map((r) => ({ equipment_id: r.equipment.id, name: r.name })) }).every((r) => r.status === 'exists'));
  // Máy đã nạp danh sách cũ: chỉ thêm hai áp suất mâm, nằm ngay sau Áp suất khí.
  const old = p.filter((r) => !/mâm/.test(r.name)), add = planTasks({ equipment, tasks: old.map((r) => ({ equipment_id: r.equipment.id, name: r.name })) }).filter((r) => r.status === 'new');
  assert.equal(add.length, 10); assert.ok(add.every((r) => r.input_kind === 'so' && r.unit === 'bar' && r.frequency === 'ngay'));
  const w = [...old, ...add].filter((r) => r.code === '57/TB').sort((x, y) => x.seq - y.seq).map((r) => r.name);
  assert.deepEqual(w.slice(1, 5), ['Áp suất khí', 'Áp suất mâm trên', 'Áp suất mâm dưới', 'Tra dầu bi dầm chữ U']);
});
