import { DAY_COLUMNS } from './config.js';

export function sum(arr) {
  let total = 0;
  for (let i = 0; i < arr.length; i += 1) {
    total += arr[i];
  }
  return total;
}

/**
 * Validate a Blok V row (internal integer representation).
 *
 * row = {
 *   qty: [q1..q7],          // centi-units
 *   val: [v1..v7],          // rupiah
 *   totalQty: number | null,// K19 (centi), null if empty
 *   totalVal: number | null // K20 (rupiah), null if empty
 * }
 *
 * Convention (PRD 7.2): diff = computed - total
 * Negative => daily sum is LESS than total.
 * Positive => daily sum is MORE than total.
 */
export function validate(row) {
  const sumQty = sum(row.qty.slice(0, 7));
  const sumVal = sum(row.val.slice(0, 7));

  const missingTotalQty = row.totalQty === null || row.totalQty === undefined;
  const missingTotalVal = row.totalVal === null || row.totalVal === undefined;

  const diff146 = missingTotalQty ? null : sumQty - row.totalQty;
  const diff147 = missingTotalVal ? null : sumVal - row.totalVal;

  const e146 = !missingTotalQty && diff146 !== 0;
  const e147 = !missingTotalVal && diff147 !== 0;

  // Consistency check: qty == 0 && val > 0 or qty > 0 && val == 0 (PRD 11)
  const dayInconsistencies = [];
  for (let i = 0; i < 7; i += 1) {
    const q = row.qty[i];
    const v = row.val[i];
    if ((q === 0 && v > 0) || (q > 0 && v === 0)) {
      const col = DAY_COLUMNS[i];
      dayInconsistencies.push({
        dayIndex: i,
        cell: col.label,
        message: `Jumlah dan nilai tidak konsisten pada ${col.label} (K${col.qtyCol}/K${col.valCol}).`,
      });
    }
  }

  return {
    sumQty,
    sumVal,
    diff146,
    diff147,
    e146,
    e147,
    missingTotalQty,
    missingTotalVal,
    isValid: !e146 && !e147 && !missingTotalQty && !missingTotalVal,
    dayInconsistencies,
  };
}
