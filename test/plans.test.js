'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { externalMonths, cycleFromText } = require('../src/routes/plans');

const TXT = 'Theo hợp đồng bảo trì – kế hoạch 2026: tháng 4';

test('E3: bảo trì bên ngoài chu kỳ 6 tháng → kế hoạch năm hiện 2 đợt', () => {
  assert.deepStrictEqual(externalMonths(TXT, 6, '2027-04-10', 2026), [4, 10]);
  assert.deepStrictEqual(externalMonths(TXT, 6, '2027-04-10', 2027), [4, 10]);
});

test('E3: chu kỳ 12 tháng / văn bản ghi "1 năm/lần" → 1 đợt', () => {
  assert.deepStrictEqual(externalMonths(TXT, 12, null, 2027), [4]);
  assert.deepStrictEqual(externalMonths('1 năm/lần theo hợp đồng – kế hoạch 2026: tháng 4', 6, '2027-04-10', 2027), [4]);
});

test('E3: kế hoạch đã ghi đủ các tháng thì giữ nguyên; "2 đợt/năm" = 6 tháng', () => {
  assert.deepStrictEqual(externalMonths('Bảo trì ngoài tháng 3 và 9', 6, null, 2027), [3, 9]);
  assert.strictEqual(cycleFromText('2 đợt/năm'), 6);
  assert.deepStrictEqual(externalMonths('Bảo trì ngoài 2 đợt/năm', 12, '2027-05-02', 2027), [5, 11]);
});

test('E3: không có kế hoạch bên ngoài → không có đợt nào', () => {
  assert.deepStrictEqual(externalMonths('', 6, '2027-04-10', 2027), []);
  assert.deepStrictEqual(externalMonths(null, 6, null, 2027), []);
});
