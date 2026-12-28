'use strict';
// Chỉ tiêu thử nghiệm trên biểu mẫu thiết bị (Thông tin chung).
const db = require('./db');
const h = require('./helpers');
const SEED = require('./test-params-seed');

const clean = (v) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, 120);
const uniq = (a) => [...new Map(a.filter(Boolean).map((x) => [x.toLowerCase(), x])).values()];

// Thứ tự cố định để không nhảy chỗ sau mỗi lần lưu: theo bảng gợi ý, nhóm và chỉ tiêu tự thêm xếp sau.
const GROUPS = [...new Set(SEED.map((s) => s.group))], ORDER = SEED.map((s) => s.name.toLowerCase());
const at = (a, v) => { const i = a.indexOf(v); return i < 0 ? a.length : i; };
const sortParams = (list) => [...list].sort((a, b) => at(GROUPS, a.group_name) - at(GROUPS, b.group_name) || (a.group_name ? 0 : 1) - (b.group_name ? 0 : 1)
  || String(a.group_name || '').localeCompare(String(b.group_name || ''), 'vi') || at(ORDER, a.name.toLowerCase()) - at(ORDER, b.name.toLowerCase()) || a.name.localeCompare(b.name, 'vi'));

// Danh mục đang có + tên gợi ý chưa có trong danh mục (chọn thì mới tạo).
async function options() {
  const all = await db.many('SELECT id, name, group_name, shared, active FROM test_params ORDER BY shared DESC, group_name NULLS LAST, id');
  const have = new Set(all.map((x) => x.name.toLowerCase()));
  const list = [...all.filter((x) => x.active).map((x) => ({ value: String(x.id), ...x })),
    ...SEED.filter((s) => !have.has(s.name.toLowerCase())).map((s) => ({ value: `moi:${s.name}`, name: s.name, group_name: s.group, shared: !!s.shared }))];
  return sortParams(list);
}
const selected = async (equipmentId) => (await db.many('SELECT param_id AS id FROM test_param_equipment WHERE equipment_id = $1', [equipmentId])).map((x) => String(x.id));

// null = biểu mẫu gửi lên không có phần chỉ tiêu → giữ nguyên.
function read(body) {
  if (body.params_form !== '1') return null;
  return { picked: h.arr(body.params).map(String), text: h.str(body.param_text, 500) || '' };
}
const names = async (t, id) => (await t.query('SELECT p.name FROM test_params p JOIN test_param_equipment x ON x.param_id = p.id WHERE x.equipment_id = $1 AND p.active ORDER BY p.shared DESC, p.group_name, p.id', [id])).rows.map((r) => r.name).join(', ');

// Trả về { before, after, created } khi có thay đổi, ngược lại null. t: giao dịch đang mở.
async function save(t, equipmentId, p, userId) {
  if (!p) return null;
  const before = await names(t, equipmentId), created = [];
  const ids = p.picked.filter((x) => /^\d{1,9}$/.test(x)).map(Number);
  const fresh = uniq([...p.picked.filter((x) => x.startsWith('moi:')).map((x) => clean(x.slice(4))), ...p.text.split(/[,;\n]/).map(clean)]);
  for (const name of fresh) {
    const s = SEED.find((x) => x.name.toLowerCase() === name.toLowerCase());
    let r = (await t.query('SELECT id FROM test_params WHERE lower(name) = lower($1)', [name])).rows[0];
    if (r) await t.query('UPDATE test_params SET active = TRUE WHERE id = $1 AND NOT active', [r.id]);
    else {
      r = (await t.query('INSERT INTO test_params (name, group_name, shared, created_by) VALUES ($1, $2, $3, $4) RETURNING id', [s ? s.name : name, s ? s.group : null, !!(s && s.shared), userId])).rows[0];
      created.push({ id: r.id, name: s ? s.name : name });
    }
    ids.push(r.id);
  }
  await t.query('DELETE FROM test_param_equipment WHERE equipment_id = $1 AND param_id IN (SELECT id FROM test_params WHERE active)', [equipmentId]);
  await t.query('INSERT INTO test_param_equipment (param_id, equipment_id) SELECT id, $1 FROM test_params WHERE active AND id = ANY($2::int[]) ON CONFLICT DO NOTHING', [equipmentId, ids]);
  const after = await names(t, equipmentId);
  return before === after && !created.length ? null : { before, after, created };
}
module.exports = { sortParams, options, selected, read, save };
