import { CONFIG, DAY_COLUMNS } from './config.js';
import { formatQty, formatVal } from './parse.js';
import { validate } from './validate.js';
import { optionA, optionB } from './balance.js';

function median(values) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

function isNearFactor(ratio, target, tolerance) {
  return Math.abs(ratio - target) / target <= tolerance;
}

function isUniformSixDays(arr) {
  if (arr.length < 6) return false;
  const first = arr[0];
  if (first <= 0) return false;
  for (let i = 1; i < 6; i += 1) {
    if (arr[i] !== first) return false;
  }
  return true;
}

/**
 * Detect Option C anomalies:
 * 1) Comma typo (~10x or ~0.1x vs median of other positive days)
 * 2) Unit price disparity (max(p)/min(p) > 1.25)
 */
export function detectAnomalies(row) {
  const commaWarnings = [];
  const priceWarnings = [];
  const flaggedDays = new Set();

  // Collect positive quantities and unit prices (excluding inconsistent days)
  const positiveQtyDays = [];
  const unitPrices = [];

  for (let i = 0; i < 7; i += 1) {
    const q = row.qty[i];
    const v = row.val[i];
    if (q > 0) {
      positiveQtyDays.push({ i, q });
    }
    if (q > 0 && v > 0) {
      // Price per 1 full unit (since q is in centi-units, q / 100 is actual unit)
      const p = v / (q / CONFIG.QTY_SCALE);
      unitPrices.push({ i, p, q, v });
    }
  }

  // 1. Comma anomaly check on quantity (need at least 3 positive days to have a meaningful median of "other" days)
  if (positiveQtyDays.length >= 3) {
    for (const item of positiveQtyDays) {
      const others = positiveQtyDays.filter((d) => d.i !== item.i).map((d) => d.q);
      const med = median(others);
      if (med <= 0) continue;
      const ratio = item.q / med;
      if (isNearFactor(ratio, 10, CONFIG.COMMA_RATIO_TOLERANCE)) {
        const col = DAY_COLUMNS[item.i];
        const suggested = Math.round(item.q / 10);
        flaggedDays.add(item.i);
        commaWarnings.push({
          type: 'COMMA_QTY',
          dayIndex: item.i,
          cell: col.label,
          col: `K${col.qtyCol}`,
          message: `Cek ${col.label} (K${col.qtyCol}): ${formatQty(item.q)} kemungkinan ${formatQty(suggested)} (terindikasi salah koma 10×).`,
        });
      } else if (isNearFactor(ratio, 0.1, CONFIG.COMMA_RATIO_TOLERANCE)) {
        const col = DAY_COLUMNS[item.i];
        const suggested = Math.round(item.q * 10);
        flaggedDays.add(item.i);
        commaWarnings.push({
          type: 'COMMA_QTY',
          dayIndex: item.i,
          cell: col.label,
          col: `K${col.qtyCol}`,
          message: `Cek ${col.label} (K${col.qtyCol}): ${formatQty(item.q)} kemungkinan ${formatQty(suggested)} (terindikasi salah koma 0,1×).`,
        });
      }
    }
  }

  // 1b. Comma anomaly check on unit price (e.g. value typo by 10x/0.1x)
  if (unitPrices.length >= 3) {
    for (const item of unitPrices) {
      if (flaggedDays.has(item.i)) continue;
      const others = unitPrices.filter((d) => d.i !== item.i).map((d) => d.p);
      const med = median(others);
      if (med <= 0) continue;
      const ratio = item.p / med;
      if (isNearFactor(ratio, 10, CONFIG.COMMA_RATIO_TOLERANCE) || isNearFactor(ratio, 0.1, CONFIG.COMMA_RATIO_TOLERANCE)) {
        const col = DAY_COLUMNS[item.i];
        flaggedDays.add(item.i);
        commaWarnings.push({
          type: 'COMMA_PRICE',
          dayIndex: item.i,
          cell: col.label,
          col: `K${col.valCol}`,
          message: `Cek ${col.label} (K${col.qtyCol}/K${col.valCol}): harga satuan menyimpang ~10× dari hari lain (indikasi salah koma atau nol).`,
        });
      }
    }
  }

  // 2. Unit price disparity check (PRD 7.4: max(p)/min(p) > 1.25; also note moderate differences for TC-3)
  let priceRatio = 1;
  let minPrice = 0;
  let maxPrice = 0;
  if (unitPrices.length >= 2) {
    const prices = unitPrices.map((d) => d.p);
    minPrice = Math.min(...prices);
    maxPrice = Math.max(...prices);
    priceRatio = minPrice > 0 ? maxPrice / minPrice : 1;

    if (priceRatio > CONFIG.PRICE_RATIO_MAX) {
      priceWarnings.push({
        type: 'PRICE_DISPARITY',
        cell: 'Harga Satuan',
        message: `Beda harga satuan antarhari: terendah Rp ${formatVal(Math.round(minPrice))}/satuan vs tertinggi Rp ${formatVal(Math.round(maxPrice))}/satuan.`,
      });
    } else if (priceRatio > 1.05) {
      // Mild but real unit price difference across days (e.g., TC-3: 40.000 vs 35.000/kg => 1.14x)
      priceWarnings.push({
        type: 'PRICE_VARIATION',
        cell: 'Harga Satuan',
        message: `Terdapat perbedaan harga satuan antarhari (Rp ${formatVal(Math.round(minPrice))} vs Rp ${formatVal(Math.round(maxPrice))}/satuan).`,
      });
    }
  }

  return {
    commaWarnings,
    priceWarnings,
    flaggedDays: [...flaggedDays],
    priceRatio,
    minPrice,
    maxPrice,
  };
}

/**
 * Full analysis pipeline for Mode 1 (PRD 7.5 & 8.4).
 */
export function analyzeRow(row) {
  const status = validate(row);
  const optA = optionA(row, status);
  const optB = optionB(row, status);
  const anomalies = detectAnomalies(row);

  const warnings = [
    ...status.dayInconsistencies.map((w) => ({ ...w, severity: 'warn' })),
    ...anomalies.commaWarnings.map((w) => ({ ...w, severity: 'comma' })),
    ...anomalies.priceWarnings.map((w) => ({ ...w, severity: 'price' })),
  ];

  let diagnosis = 'UNKNOWN';
  let diagnosisText = 'Penyebab selisih tidak terklasifikasi secara otomatis. Periksa kuesioner untuk memilih Opsi A atau Opsi B.';
  let recommended = null; // 'A' | 'B' | null

  // Priority 1: Valid
  if (status.isValid) {
    diagnosis = 'VALID';
    diagnosisText = 'Data valid, tidak ada yang perlu diubah.';
  }
  // Priority 2: Comma suspect (Option C)
  else if (anomalies.commaWarnings.length > 0) {
    diagnosis = 'COMMA_SUSPECT';
    diagnosisText = 'Terindikasi salah ketik koma/desimal pada rincian harian. Periksa sel yang disorot sebelum menerapkan Opsi A atau B.';
    recommended = null;
  }
  // Priority 3: Rounding split-7
  else {
    const qtyWithin5Pct = !status.e146 || (
      row.totalQty > 0 && Math.abs(status.diff146) / row.totalQty <= CONFIG.ROUNDING_DIFF_RATIO
    );
    const valWithin5Pct = !status.e147 || (
      row.totalVal > 0 && Math.abs(status.diff147) / row.totalVal <= CONFIG.ROUNDING_DIFF_RATIO
    );

    const qtyUniform = !status.e146 || isUniformSixDays(row.qty.slice(0, 6));
    const valUniform = !status.e147 || isUniformSixDays(row.val.slice(0, 6));

    if ((status.e146 || status.e147) && qtyWithin5Pct && valWithin5Pct && qtyUniform && valUniform && optA.applicable) {
      diagnosis = 'ROUNDING';
      diagnosisText = 'Selisih pembulatan bagi 7 hari. Disarankan mengubah H-7 agar Total mingguan tetap sesuai kuesioner.';
      recommended = 'A';
    }
    // Priority 4: Price difference across days (only 147 error, or daily prices differ)
    else if (status.e147 && !status.e146 && anomalies.priceRatio > 1.05) {
      diagnosis = 'PRICE_DIFF';
      diagnosisText = 'Terdapat beda harga beli antarhari sehingga Total Nilai (K20) tidak bisa dihitung dari satu harga rata-rata. Disarankan menyesuaikan Total Nilai (Opsi B).';
      recommended = 'B';
    }
    // If Option A is invalid (e.g., negative), nudge toward Option B
    else if (!optA.applicable && (status.e146 || status.e147)) {
      diagnosis = 'UNKNOWN';
      diagnosisText = 'Opsi A menghasilkan angka negatif. Periksa kemungkinan salah ketik atau gunakan Opsi B untuk menyesuaikan Total.';
      recommended = 'B';
    }
  }

  return {
    status,
    diagnosis,
    diagnosisText,
    recommended,
    options: {
      A: optA,
      B: optB,
    },
    anomalies,
    warnings,
  };
}
