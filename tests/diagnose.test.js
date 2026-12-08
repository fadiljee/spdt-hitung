import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeRow } from '../js/core/diagnose.js';

test('TC-1: Pembulatan bagi 7 Bawang Merah (Error 146, selisih -0,02, Opsi A K17 = 0,16)', () => {
  const res = analyzeRow({
    qty: [14, 14, 14, 14, 14, 14, 14],
    val: [5000, 5000, 5000, 5000, 5000, 5000, 5000],
    totalQty: 100,
    totalVal: 35000,
  });

  assert.equal(res.status.e146, true);
  assert.equal(res.status.e147, false);
  assert.equal(res.status.diff146, -2);
  assert.equal(res.diagnosis, 'ROUNDING');
  assert.equal(res.recommended, 'A');
  assert.equal(res.options.A.applicable, true);
  assert.equal(res.options.A.qty7, 16);
  assert.equal(res.options.B.totalQty, 98);
});

test('TC-2: Pembulatan nilai Rp Beras (Error 147, selisih +200, Opsi A K18 = 12.400)', () => {
  const res = analyzeRow({
    qty: [100, 100, 100, 100, 100, 100, 100],
    val: [12600, 12600, 12600, 12600, 12600, 12600, 12600],
    totalQty: 700,
    totalVal: 88000,
  });

  assert.equal(res.status.e146, false);
  assert.equal(res.status.e147, true);
  assert.equal(res.status.diff147, 200);
  assert.equal(res.diagnosis, 'ROUNDING');
  assert.equal(res.recommended, 'A');
  assert.equal(res.options.A.val7, 12400);
});

test('TC-3: Beda harga antarhari Daging Ayam (Error 147, selisih -2.000, Opsi B K20 = 38.000)', () => {
  const res = analyzeRow({
    qty: [30, 0, 30, 0, 0, 0, 40],
    val: [12000, 0, 12000, 0, 0, 0, 14000],
    totalQty: 100,
    totalVal: 40000,
  });

  assert.equal(res.status.e146, false);
  assert.equal(res.status.e147, true);
  assert.equal(res.status.diff147, -2000);
  assert.equal(res.diagnosis, 'PRICE_DIFF');
  assert.equal(res.recommended, 'B');
  assert.equal(res.options.B.totalVal, 38000);
  assert.ok(res.anomalies.priceWarnings.length > 0);
});

test('TC-5: Salah koma (H-2 = 5, hari lain 0,5) memicu Opsi C sebelum A/B', () => {
  const res = analyzeRow({
    qty: [50, 500, 50, 50, 50, 50, 50],
    val: [5000, 5000, 5000, 5000, 5000, 5000, 5000],
    totalQty: 350,
    totalVal: 35000,
  });

  assert.equal(res.diagnosis, 'COMMA_SUSPECT');
  assert.equal(res.recommended, null);
  assert.ok(res.anomalies.flaggedDays.includes(1)); // H-2 (index 1)
  assert.ok(res.anomalies.commaWarnings.some((w) => w.cell === 'H-2' && w.message.includes('0,5')));
});

test('TC-6: Data valid menghasilkan status VALID dan 0 error', () => {
  const res = analyzeRow({
    qty: [10, 10, 10, 10, 10, 10, 10],
    val: [1000, 1000, 1000, 1000, 1000, 1000, 1000],
    totalQty: 70,
    totalVal: 7000,
  });

  assert.equal(res.status.isValid, true);
  assert.equal(res.diagnosis, 'VALID');
});

test('TC-7: Opsi A tidak berlaku bila hasil H-7 negatif', () => {
  const res = analyzeRow({
    qty: [20, 20, 20, 20, 20, 20, 0],
    val: [2000, 2000, 2000, 2000, 2000, 2000, 0],
    totalQty: 100,
    totalVal: 12000,
  });

  assert.equal(res.status.e146, true);
  assert.equal(res.options.A.applicable, false);
  assert.equal(res.options.A.qty7, -20);
  assert.ok(res.options.A.reasons.length > 0);
  assert.equal(res.options.B.totalQty, 120);
});

test('TC-9: Dua error sekaligus (146 & 147) memberi K17 dan K18 di Opsi A', () => {
  const res = analyzeRow({
    qty: [14, 14, 14, 14, 14, 14, 14],
    val: [12600, 12600, 12600, 12600, 12600, 12600, 12600],
    totalQty: 100,
    totalVal: 88000,
  });

  assert.equal(res.status.e146, true);
  assert.equal(res.status.e147, true);
  assert.equal(res.options.A.qty7, 16);
  assert.equal(res.options.A.val7, 12400);
});
