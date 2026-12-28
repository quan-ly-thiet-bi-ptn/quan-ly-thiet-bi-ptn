const test = require('node:test');
const assert = require('node:assert/strict');
const { canUse, guard } = require('../src/scope');
const SEED = require('../src/test-params-seed');

const run = (method, path, scope, extra = {}) => new Promise((ok, no) => {
  const res = { status: (c) => ({ render: () => ok(c) }) };
  Promise.resolve(guard({ user: { role: 'analyst', scope }, method, path, query: {}, body: {}, ...extra }, res, () => ok('next'))).catch(no);
});

test('canUse: không giới hạn khi scope = null, có giới hạn thì theo danh sách', () => {
  assert.equal(canUse({ scope: null }, 9), true); assert.equal(canUse({ scope: new Set([1]) }, '1'), true);
  assert.equal(canUse({ scope: new Set([1]) }, 2), false); assert.equal(canUse(null, 1), false);
});
test('guard: xem thì cho, thao tác đúng máy thì cho, đường dẫn ghi lạ thì chặn', async () => {
  const s = new Set([1]);
  assert.equal(await run('GET', '/equipment/2', s), 'next'); assert.equal(await run('POST', '/care/1', s), 'next'); assert.equal(await run('POST', '/CARE/1/', s), 'next');
  assert.equal(await run('POST', '/users', s), 403); assert.equal(await run('POST', '/equipment/1', s), 403); assert.equal(await run('POST', '/care/%32', s), 403);
  assert.equal(await run('POST', '/users', null), 'next');
});
test('Bảng đề xuất: tên không trùng, một thiết bị không lặp trong cùng chỉ tiêu, thiết bị dùng chung không nằm ở chỉ tiêu khác', () => {
  assert.equal(new Set(SEED.map((x) => x.name.toLowerCase())).size, SEED.length);
  const shared = new Set(SEED.filter((x) => x.shared).flatMap((x) => x.eq));
  for (const x of SEED) { assert.equal(new Set(x.eq).size, x.eq.length); assert.ok(x.name.length <= 120); if (!x.shared) x.eq.forEach((c) => assert.ok(!shared.has(c), c)); }
});
test('Danh sách chỉ tiêu trên biểu mẫu: thứ tự không đổi khi gợi ý đã thành danh mục', () => {
  const { sortParams } = require('../src/equipment-params');
  const l = SEED.map((s) => ({ name: s.name, group_name: s.group })), want = l.map((x) => x.name);
  assert.deepEqual(sortParams([...l].reverse()).map((x) => x.name), want);
  assert.deepEqual(sortParams([{ name: 'Lạ', group_name: null }, { name: 'Mới', group_name: 'Nhóm khác' }, ...l]).map((x) => x.name), [...want, 'Mới', 'Lạ']);
});
