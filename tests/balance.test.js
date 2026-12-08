import test from 'node:test';
import assert from 'node:assert/strict';
import { split7Qty, split7Val, optionA, optionB } from '../js/core/balance.js';
import { validate, sum } from '../js/core/validate.js';

test('TC-4: Auto-Generator Gula Pasir (Total Jumlah 0,25 & Total Nilai 4.200)', () => {
  const qtyRes = split7Qty(25);
  assert.deepEqual(qtyRes.days, [4, 4, 4, 4, 4, 4, 1]);
  assert.equal(sum(qtyRes.days), 25);

  const valRes = split7Val(4200);
  assert.deepEqual(valRes.days, [600, 600, 600, 600, 600, 600, 600]);
  assert.equal(sum(valRes.days), 4200);
});

test('TC-8: Total sangat kecil (0,05) menggunakan sebar per sentisatuan', () => {
  const qtyRes = split7Qty(5);
  assert.equal(qtyRes.strategy, 'spread');
  assert.deepEqual(qtyRes.days, [1, 1, 1, 1, 1, 0, 0]);
  assert.equal(sum(qtyRes.days), 5);
  assert.ok(qtyRes.notes.length > 0);
});

test('Total nilai sangat kecil (< 700 Rp) turun ke kelipatan 1 Rp', () => {
  const valRes = split7Val(500);
  assert.equal(valRes.strategy, 'unit');
  assert.equal(sum(valRes.days), 500);
  assert.ok(valRes.days.every((d) => d > 0));
  assert.ok(valRes.notes.length > 0);
});

test('Total nol menghasilkan seluruh hari 0', () => {
  assert.deepEqual(split7Qty(0).days, [0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(split7Val(0).days, [0, 0, 0, 0, 0, 0, 0]);
});

test('Property test: split7Qty dan split7Val selalu tepat sama dengan total (500 kasus acak)', () => {
  const edgeTotals = [0, 1, 2, 5, 6, 7, 8, 10, 25, 99, 100, 699, 700, 701, 4200, 88000];
  for (const t of edgeTotals) {
    const q = split7Qty(t);
    assert.equal(sum(q.days), t, `split7Qty(${t}) sum mismatch`);
    assert.ok(q.days.every((d) => d >= 0), `split7Qty(${t}) produced negative`);

    const v = split7Val(t);
    assert.equal(sum(v.days), t, `split7Val(${t}) sum mismatch`);
    assert.ok(v.days.every((d) => d >= 0), `split7Val(${t}) produced negative`);
  }

  for (let i = 0; i < 500; i += 1) {
    const tQty = Math.floor(Math.random() * 50000);
    const q = split7Qty(tQty);
    assert.equal(sum(q.days), tQty);
    assert.ok(q.days.every((d) => d >= 0));

    const tVal = Math.floor(Math.random() * 5000000);
    const v = split7Val(tVal);
    assert.equal(sum(v.days), tVal);
    assert.ok(v.days.every((d) => d >= 0));
  }
});

test('Property test: menerapkan Opsi A atau Opsi B selalu menghasilkan 0 error (300 kasus acak)', () => {
  for (let i = 0; i < 300; i += 1) {
    const qty = Array.from({ length: 7 }, () => Math.floor(Math.random() * 500));
    const val = Array.from({ length: 7 }, () => Math.floor(Math.random() * 50000));
    const totalQty = sum(qty) + (Math.floor(Math.random() * 41) - 20);
    const totalVal = sum(val) + (Math.floor(Math.random() * 4001) - 2000);
    if (totalQty < 0 || totalVal < 0) continue;

    const row = { qty, val, totalQty, totalVal };
    const status = validate(row);

    const optA = optionA(row, status);
    if (optA.applicable) {
      const fixedA = {
        ...row,
        qty: [...row.qty.slice(0, 6), optA.qty7],
        val: [...row.val.slice(0, 6), optA.val7],
      };
      const checkA = validate(fixedA);
      assert.equal(checkA.e146, false);
      assert.equal(checkA.e147, false);
    }

    const optB = optionB(row, status);
    const fixedB = {
      ...row,
      totalQty: optB.totalQty,
      totalVal: optB.totalVal,
    };
    const checkB = validate(fixedB);
    assert.equal(checkB.e146, false);
    assert.equal(checkB.e147, false);
  }
});
