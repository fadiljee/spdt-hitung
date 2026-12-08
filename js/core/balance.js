import { CONFIG } from './config.js';
import { roundHalfUp } from './parse.js';
import { sum } from './validate.js';

/**
 * Split total quantity (in centi-units) across 7 days (PRD 7.3).
 * Guaranteed: sum(days) === totalCenti, all days >= 0.
 */
export function split7Qty(totalCenti) {
  const total = Math.max(0, Math.round(totalCenti));
  const notes = [];

  if (total === 0) {
    return {
      days: [0, 0, 0, 0, 0, 0, 0],
      base: 0,
      last: 0,
      total: 0,
      strategy: 'zero',
      notes,
    };
  }

  // Safety rule 1: if T < 7 centi (e.g. 0,05), spread 0,01 across first T days
  if (total < 7) {
    const days = [0, 0, 0, 0, 0, 0, 0];
    for (let i = 0; i < total; i += 1) {
      days[i] = 1;
    }
    notes.push('Total terlalu kecil untuk dibagi rata 7 hari; disebar per 0,01 ke sebagian hari.');
    notes.push('Perhatian: hari bernilai 0 dapat ditafsirkan tidak mengonsumsi.');
    return {
      days,
      base: days[0],
      last: days[6],
      total,
      strategy: 'spread',
      notes,
    };
  }

  let base = roundHalfUp(total / 7);
  let last = total - 6 * base;

  // Safety rule 1: if H7 <= 0, step down base until H7 > 0
  while (last <= 0 && base > 1) {
    base -= 1;
    last = total - 6 * base;
  }

  const days = [base, base, base, base, base, base, last];
  return {
    days,
    base,
    last,
    total,
    strategy: 'even',
    notes,
  };
}

/**
 * Split total Rupiah value across 7 days (PRD 7.3).
 * Prefers nearest 100 Rp for H-1..H-6; falls back to 1 Rp step for tiny totals (< 700).
 * Guaranteed: sum(days) === totalRp, all days >= 0.
 */
export function split7Val(totalRp) {
  const total = Math.max(0, Math.round(totalRp));
  const notes = [];

  if (total === 0) {
    return {
      days: [0, 0, 0, 0, 0, 0, 0],
      base: 0,
      last: 0,
      total: 0,
      strategy: 'zero',
      notes,
    };
  }

  // Safety rule 2: if total < 700, try step 100 first? Since 6*100 = 600 and 7*100 = 700,
  // total < 700 cannot give all 7 days >= 100. Check if >= 7 Rp -> round to 1 Rp.
  if (total < 7 * CONFIG.VAL_ROUND_STEP) {
    if (total < 7) {
      const days = [0, 0, 0, 0, 0, 0, 0];
      for (let i = 0; i < total; i += 1) {
        days[i] = 1;
      }
      notes.push('Total nilai terlalu kecil; disebar Rp 1 ke sebagian hari.');
      return { days, base: days[0], last: days[6], total, strategy: 'spread', notes };
    }

    let base = roundHalfUp(total / 7);
    let last = total - 6 * base;
    while (last <= 0 && base > 1) {
      base -= 1;
      last = total - 6 * base;
    }
    notes.push('Total nilai di bawah Rp 700; dibulatkan ke rupiah terdekat (bukan kelipatan 100).');
    return {
      days: [base, base, base, base, base, base, last],
      base,
      last,
      total,
      strategy: 'unit',
      notes,
    };
  }

  const step = CONFIG.VAL_ROUND_STEP;
  let base = roundHalfUp(total / 7 / step) * step;
  let last = total - 6 * base;

  while (last <= 0 && base >= step) {
    base -= step;
    last = total - 6 * base;
  }

  // If base dropped to 0 (shouldn't happen when total >= 700, but guard anyway)
  if (base === 0) {
    base = roundHalfUp(total / 7);
    last = total - 6 * base;
    notes.push('Dibulatkan ke rupiah terdekat agar seluruh hari bernilai positif.');
  }

  return {
    days: [base, base, base, base, base, base, last],
    base,
    last,
    total,
    strategy: 'hundred',
    notes,
  };
}

/**
 * Option A: Keep weekly totals (K19/K20), adjust H-7 (K17/K18). (PRD 7.4)
 */
export function optionA(row, validation) {
  const sumQty6 = sum(row.qty.slice(0, 6));
  const sumVal6 = sum(row.val.slice(0, 6));

  const missingTotalQty = validation.missingTotalQty;
  const missingTotalVal = validation.missingTotalVal;

  const qty7 = missingTotalQty ? null : row.totalQty - sumQty6;
  const val7 = missingTotalVal ? null : row.totalVal - sumVal6;

  const qtyInvalid = validation.e146 && (missingTotalQty || qty7 < 0);
  const valInvalid = validation.e147 && (missingTotalVal || val7 < 0);
  const applicable = !qtyInvalid && !valInvalid && (validation.e146 || validation.e147);

  const reasons = [];
  if (validation.e146 && qty7 !== null && qty7 < 0) {
    reasons.push(`Jumlah H-7 (K17) menjadi negatif karena Σ H-1..H-6 melebihi Total (K19).`);
  }
  if (validation.e147 && val7 !== null && val7 < 0) {
    reasons.push(`Nilai H-7 (K18) menjadi negatif karena Σ H-1..H-6 melebihi Total Nilai (K20).`);
  }
  if ((validation.missingTotalQty && validation.sumQty > 0) || (validation.missingTotalVal && validation.sumVal > 0)) {
    reasons.push('Kolom Total (K19/K20) belum diisi.');
  }

  // Deviation warning (> 50% from H-1..H-6 average)
  const warnings = [];
  if (validation.e146 && qty7 !== null && qty7 >= 0) {
    const avg6 = sumQty6 / 6;
    if (avg6 > 0 && Math.abs(qty7 - avg6) / avg6 > CONFIG.H7_DEVIATION_WARN) {
      warnings.push('Jumlah H-7 baru menyimpang > 50% dari rata-rata H-1..H-6 (kemungkinan bukan sekadar pembulatan).');
    }
  }
  if (validation.e147 && val7 !== null && val7 >= 0) {
    const avg6 = sumVal6 / 6;
    if (avg6 > 0 && Math.abs(val7 - avg6) / avg6 > CONFIG.H7_DEVIATION_WARN) {
      warnings.push('Nilai H-7 baru menyimpang > 50% dari rata-rata H-1..H-6 (kemungkinan bukan sekadar pembulatan).');
    }
  }

  return {
    applicable,
    qty7: validation.e146 ? qty7 : row.qty[6],
    val7: validation.e147 ? val7 : row.val[6],
    changesQty: validation.e146,
    changesVal: validation.e147,
    reasons,
    warnings,
  };
}

/**
 * Option B: Keep daily entries (K5..K18), adjust Totals (K19/K20). (PRD 7.4)
 */
export function optionB(row, validation) {
  return {
    applicable: validation.e146 || validation.e147 || validation.missingTotalQty || validation.missingTotalVal,
    totalQty: validation.sumQty,
    totalVal: validation.sumVal,
    changesQty: validation.e146 || validation.missingTotalQty,
    changesVal: validation.e147 || validation.missingTotalVal,
  };
}
