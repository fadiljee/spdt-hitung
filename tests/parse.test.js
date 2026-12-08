import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseQty,
  parseVal,
  formatQty,
  formatVal,
  formatCopyQty,
  formatCopyVal,
} from '../js/core/parse.js';

test('TC-10: Parser angka standar & format campuran', () => {
  assert.equal(parseVal('12.600').value, 12600);
  assert.equal(parseVal('12,600').value, 12600);
  assert.equal(parseQty('0,5').value, 50);
  assert.equal(parseQty('0.5').value, 50);
  assert.equal(parseQty('Rp 1.234,56').value, 123456);
  assert.equal(parseQty('1,234.56').value, 123456);
  assert.equal(parseVal('Rp 88.000').value, 88000);
});

test('Parser menolak angka negatif & karakter tidak valid', () => {
  assert.equal(parseQty('-0,5').valid, false);
  assert.equal(parseVal('-1000').valid, false);
  assert.equal(parseQty('abc').valid, false);
  assert.equal(parseVal('12ab').valid, false);
});

test('Parser menangani input kosong & batas maksimum', () => {
  assert.deepEqual(parseQty(''), { empty: true, valid: true, value: 0 });
  assert.deepEqual(parseVal('   '), { empty: true, valid: true, value: 0 });
  assert.equal(parseQty('999999,99').valid, true);
  assert.equal(parseQty('1000000').valid, false);
  assert.equal(parseVal('999999999').valid, true);
  assert.equal(parseVal('1000000000').valid, false);
});

test('Parser membulatkan > 2 desimal dan memberi peringatan', () => {
  const res = parseQty('0,145');
  assert.equal(res.valid, true);
  assert.equal(res.value, 15);
  assert.ok(res.warning);
});

test('Parser mendeteksi ambiguitas pada Jumlah (3 digit setelah pemisah, angka >= 1)', () => {
  const res = parseQty('1,234');
  assert.equal(res.valid, true);
  assert.ok(res.ambiguous);
  assert.equal(res.ambiguous.decimalCenti, 123);
  assert.equal(res.ambiguous.thousandCenti, 123400);

  const asThousand = parseQty('1,234', { resolveAmbiguous: 'thousand' });
  assert.equal(asThousand.value, 123400);
  assert.equal(asThousand.ambiguous, undefined);
});

test('Formatter tampilan dan format salin', () => {
  assert.equal(formatQty(14), '0,14');
  assert.equal(formatQty(100), '1');
  assert.equal(formatQty(-2, { signed: true }), '−0,02');
  assert.equal(formatQty(2, { signed: true }), '+0,02');
  assert.equal(formatVal(12600), '12.600');
  assert.equal(formatVal(-2000, { signed: true }), '−2.000');
  assert.equal(formatCopyQty(16), '0,16');
  assert.equal(formatCopyQty(16, { decimalSep: '.' }), '0.16');
  assert.equal(formatCopyVal(12600), '12600');
  assert.equal(formatCopyVal(12600, { thousandSep: true }), '12.600');
});

test('Property test: parse(format(x)) === x untuk 300 nilai acak', () => {
  for (let i = 0; i < 300; i += 1) {
    const centi = Math.floor(Math.random() * 1000000); // 0 .. 9.999,99
    const formattedQty = formatQty(centi, { thousandSep: false });
    const parsedQty = parseQty(formattedQty);
    assert.equal(parsedQty.valid, true);
    assert.equal(parsedQty.value, centi, `Qty roundtrip failed for ${centi} -> ${formattedQty}`);

    const rp = Math.floor(Math.random() * 50000000);
    const formattedVal = formatVal(rp);
    const parsedVal = parseVal(formattedVal);
    assert.equal(parsedVal.valid, true);
    assert.equal(parsedVal.value, rp, `Val roundtrip failed for ${rp} -> ${formattedVal}`);
  }
});
