/**
 * Centralized configuration and heuristic thresholds for SPDT NTP Validator.
 */
export const CONFIG = Object.freeze({
  RULE_VERSION: '1.1',

  // Precision & limits
  QTY_SCALE: 100,              // 2 decimal places (centi-units)
  VAL_ROUND_STEP: 100,         // nearest 100 Rp for split7
  MAX_QTY_CENTI: 99999999,     // 999.999,99
  MAX_VAL_RP: 999999999,       // 999.999.999

  // Heuristics (PRD 7.4 & 7.5)
  ROUNDING_DIFF_RATIO: 0.05,   // |diff| <= 5% of total
  COMMA_RATIO_TOLERANCE: 0.15, // +-15% around 10x or 0.1x
  PRICE_RATIO_MAX: 1.25,       // max(p) / min(p) > 1.25 => price disparity
  H7_DEVIATION_WARN: 0.50,     // >50% deviation from H-1..H-6 average
});

export const DAY_COLUMNS = Object.freeze([
  { day: 1, label: 'H-1', qtyCol: 5, valCol: 6 },
  { day: 2, label: 'H-2', qtyCol: 7, valCol: 8 },
  { day: 3, label: 'H-3', qtyCol: 9, valCol: 10 },
  { day: 4, label: 'H-4', qtyCol: 11, valCol: 12 },
  { day: 5, label: 'H-5', qtyCol: 13, valCol: 14 },
  { day: 6, label: 'H-6', qtyCol: 15, valCol: 16 },
  { day: 7, label: 'H-7', qtyCol: 17, valCol: 18 },
]);

export const TOTAL_COLUMNS = Object.freeze({
  label: 'Total',
  qtyCol: 19,
  valCol: 20,
});
