import { CONFIG } from './config.js';

/**
 * Strip currency prefixes ("Rp", "IDR") and whitespace.
 * Keeps digits, dots, commas, and minus sign for validation.
 */
function cleanRaw(raw) {
  if (raw === null || raw === undefined) return '';
  return String(raw)
    .replace(/rp\.?/gi, '')
    .replace(/\s+/g, '')
    .trim();
}

/**
 * Half-up rounding for positive numbers (and symmetric for negative).
 */
export function roundHalfUp(n) {
  return n >= 0 ? Math.floor(n + 0.5) : -Math.floor(-n + 0.5);
}

/**
 * Parse a quantity input into integer centi-units (x100).
 *
 * Returns:
 * {
 *   empty: boolean,
 *   valid: boolean,
 *   value: number | null,     // centi-units
 *   error?: string,
 *   warning?: string,
 *   ambiguous?: { decimalValue: number, thousandValue: number, sep: string }
 * }
 */
export function parseQty(raw, options = {}) {
  const { resolveAmbiguous = null } = options; // 'decimal' | 'thousand' | null
  const cleaned = cleanRaw(raw);

  if (cleaned === '') {
    return { empty: true, valid: true, value: 0 };
  }

  if (cleaned.startsWith('-')) {
    return { empty: false, valid: false, value: null, error: 'Angka negatif tidak diperbolehkan.' };
  }

  // Only digits, dots, and commas are allowed after cleaning
  if (!/^[0-9.,]+$/.test(cleaned)) {
    return { empty: false, valid: false, value: null, error: 'Format angka tidak valid.' };
  }

  const dots = (cleaned.match(/\./g) || []).length;
  const commas = (cleaned.match(/,/g) || []).length;

  let normalized = '';
  let ambiguous = null;

  if (dots === 0 && commas === 0) {
    normalized = cleaned;
  } else if (dots > 0 && commas > 0) {
    // Both separators present: the last separator is the decimal separator
    const lastDot = cleaned.lastIndexOf('.');
    const lastComma = cleaned.lastIndexOf(',');
    if (lastComma > lastDot) {
      // e.g. 1.234,56
      if (!/^\d{1,3}(\.\d{3})*(,\d+)?$/.test(cleaned)) {
        return { empty: false, valid: false, value: null, error: 'Posisi pemisah ribuan/desimal tidak valid.' };
      }
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      // e.g. 1,234.56
      if (!/^\d{1,3}(,\d{3})*(\.\d+)?$/.test(cleaned)) {
        return { empty: false, valid: false, value: null, error: 'Posisi pemisah ribuan/desimal tidak valid.' };
      }
      normalized = cleaned.replace(/,/g, '');
    }
  } else {
    // Only one type of separator
    const sep = dots > 0 ? '.' : ',';
    const count = dots > 0 ? dots : commas;

    if (count > 1) {
      // Multiple of the same separator => thousand separators (e.g. 1.234.567)
      const re = sep === '.' ? /^\d{1,3}(\.\d{3})+$/ : /^\d{1,3}(,\d{3})+$/;
      if (!re.test(cleaned)) {
        return { empty: false, valid: false, value: null, error: 'Format pemisah angka tidak valid.' };
      }
      normalized = cleaned.replace(sep === '.' ? /\./g : /,/g, '');
    } else {
      // Single dot or single comma
      const [intPart, fracPart] = cleaned.split(sep);
      if (intPart === '' && fracPart === '') {
        return { empty: false, valid: false, value: null, error: 'Format angka tidak valid.' };
      }

      const intNum = intPart === '' ? 0 : Number(intPart);
      // Ambiguity rule (PRD 10.1): single sep followed by exactly 3 digits and integer part >= 1
      if (fracPart.length === 3 && intPart.length > 0 && intNum >= 1) {
        const decVal = Number(`${intPart}.${fracPart}`);
        const thouVal = Number(`${intPart}${fracPart}`);
        if (resolveAmbiguous === 'thousand') {
          normalized = `${intPart}${fracPart}`;
        } else if (resolveAmbiguous === 'decimal') {
          normalized = `${intPart}.${fracPart}`;
        } else {
          // Default to decimal per PRD 10.1, but flag ambiguity for gentle confirmation
          normalized = `${intPart}.${fracPart}`;
          ambiguous = {
            decimalCenti: roundHalfUp(decVal * CONFIG.QTY_SCALE),
            thousandCenti: thouVal * CONFIG.QTY_SCALE,
            raw: cleaned,
            sep,
          };
        }
      } else {
        normalized = `${intPart || '0'}.${fracPart}`;
      }
    }
  }

  if (!/^\d+(\.\d+)?$/.test(normalized)) {
    return { empty: false, valid: false, value: null, error: 'Format angka tidak valid.' };
  }

  const parts = normalized.split('.');
  const intDigits = parts[0];
  const fracDigits = parts[1] || '';

  let warning;
  if (fracDigits.length > 2 && !ambiguous) {
    warning = 'Lebih dari 2 desimal; dibulatkan ke 2 desimal.';
  }

  // Exact integer conversion to centi-units without float multiplication
  const intVal = Number(intDigits);
  if (!Number.isSafeInteger(intVal)) {
    return { empty: false, valid: false, value: null, error: 'Angka terlalu besar.' };
  }
  const paddedFrac = (fracDigits + '00').slice(0, 2);
  const roundUp = fracDigits.length > 2 && fracDigits[2] >= '5' ? 1 : 0;
  const centi = intVal * CONFIG.QTY_SCALE + Number(paddedFrac) + roundUp;

  if (!Number.isSafeInteger(centi) || centi < 0 || centi > CONFIG.MAX_QTY_CENTI) {
    return { empty: false, valid: false, value: null, error: 'Jumlah di luar batas (0 – 999.999,99).' };
  }

  const result = { empty: false, valid: true, value: centi };
  if (warning) result.warning = warning;
  if (ambiguous) result.ambiguous = ambiguous;
  return result;
}

/**
 * Parse a Rupiah value input into integer Rupiah.
 *
 * PRD 10.1:
 * - On Nilai (Rp), dot/comma followed by exactly 3 digits is a thousand separator.
 * - Rp 1.234,56 -> 1235 (rounded to nearest Rupiah with warning if decimal present)
 *   Wait: TC-10 says "Rp 1.234,56" -> 1234,56 (tested on general/qty parser).
 *   For Nilai Rp, Rupiah is stored as integer.
 */
export function parseVal(raw) {
  const cleaned = cleanRaw(raw);

  if (cleaned === '') {
    return { empty: true, valid: true, value: 0 };
  }

  if (cleaned.startsWith('-')) {
    return { empty: false, valid: false, value: null, error: 'Angka negatif tidak diperbolehkan.' };
  }

  if (!/^[0-9.,]+$/.test(cleaned)) {
    return { empty: false, valid: false, value: null, error: 'Format nilai Rupiah tidak valid.' };
  }

  const dots = (cleaned.match(/\./g) || []).length;
  const commas = (cleaned.match(/,/g) || []).length;

  let normalized = '';
  let warning;

  if (dots === 0 && commas === 0) {
    normalized = cleaned;
  } else if (dots > 0 && commas > 0) {
    const lastDot = cleaned.lastIndexOf('.');
    const lastComma = cleaned.lastIndexOf(',');
    if (lastComma > lastDot) {
      if (!/^\d{1,3}(\.\d{3})*(,\d+)?$/.test(cleaned)) {
        return { empty: false, valid: false, value: null, error: 'Posisi pemisah ribuan tidak valid.' };
      }
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      if (!/^\d{1,3}(,\d{3})*(\.\d+)?$/.test(cleaned)) {
        return { empty: false, valid: false, value: null, error: 'Posisi pemisah ribuan tidak valid.' };
      }
      normalized = cleaned.replace(/,/g, '');
    }
  } else {
    const sep = dots > 0 ? '.' : ',';
    const count = dots > 0 ? dots : commas;
    if (count > 1) {
      const re = sep === '.' ? /^\d{1,3}(\.\d{3})+$/ : /^\d{1,3}(,\d{3})+$/;
      if (!re.test(cleaned)) {
        return { empty: false, valid: false, value: null, error: 'Format pemisah ribuan tidak valid.' };
      }
      normalized = cleaned.replace(sep === '.' ? /\./g : /,/g, '');
    } else {
      // Single dot or comma: if followed by exactly 3 digits -> thousand separator (PRD 10.1)
      const [intPart, fracPart] = cleaned.split(sep);
      if (fracPart.length === 3 && intPart.length > 0) {
        normalized = `${intPart}${fracPart}`;
      } else {
        normalized = `${intPart || '0'}.${fracPart}`;
      }
    }
  }

  if (!/^\d+(\.\d+)?$/.test(normalized)) {
    return { empty: false, valid: false, value: null, error: 'Format nilai Rupiah tidak valid.' };
  }

  const num = Number(normalized);
  if (!Number.isFinite(num)) {
    return { empty: false, valid: false, value: null, error: 'Nilai terlalu besar.' };
  }

  if (normalized.includes('.') && !/\.0+$/.test(normalized)) {
    warning = 'Nilai Rupiah dibulatkan ke bilangan bulat terdekat.';
  }

  const rp = roundHalfUp(num);
  if (rp < 0 || rp > CONFIG.MAX_VAL_RP) {
    return { empty: false, valid: false, value: null, error: 'Nilai di luar batas (0 – 999.999.999).' };
  }

  const result = { empty: false, valid: true, value: rp };
  if (warning) result.warning = warning;
  return result;
}

/**
 * Format integer with dot thousand separator (Indonesian locale).
 */
export function formatIntWithDots(n) {
  const neg = n < 0;
  const absStr = Math.abs(Math.trunc(n)).toString();
  const grouped = absStr.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return neg ? `−${grouped}` : grouped;
}

/**
 * Format centi-units for display (comma decimal, trim trailing zeros, dot thousands).
 * Examples: 14 -> "0,14", 100 -> "1", 50 -> "0,5", 123456 -> "1.234,56"
 */
export function formatQty(centi, { signed = false, trimZeros = true, thousandSep = true } = {}) {
  const neg = centi < 0;
  const abs = Math.abs(Math.round(centi));
  const intPart = Math.floor(abs / CONFIG.QTY_SCALE);
  const fracPart = abs % CONFIG.QTY_SCALE;

  const intStr = thousandSep ? formatIntWithDots(intPart) : String(intPart);
  let fracStr = String(fracPart).padStart(2, '0');
  if (trimZeros) {
    fracStr = fracStr.replace(/0+$/, '');
  }

  const body = fracStr.length > 0 ? `${intStr},${fracStr}` : intStr;
  if (neg) return `−${body}`;
  if (signed && centi > 0) return `+${body}`;
  return body;
}

/**
 * Format Rupiah integer for display (dot thousand separator).
 * Examples: 12600 -> "12.600", -2000 -> "−2.000"
 */
export function formatVal(rp, { signed = false, thousandSep = true } = {}) {
  const neg = rp < 0;
  const abs = Math.abs(Math.round(rp));
  const body = thousandSep ? formatIntWithDots(abs) : String(abs);
  if (neg) return `−${body}`;
  if (signed && rp > 0) return `+${body}`;
  return body;
}

/**
 * Format value for clipboard copy according to user preference.
 * Default (PRD 10.2): no thousand separator, comma decimal ("0,16", "12600").
 */
export function formatCopyQty(centi, { decimalSep = ',' } = {}) {
  const s = formatQty(centi, { thousandSep: false, trimZeros: true }).replace('−', '-');
  return decimalSep === '.' ? s.replace(',', '.') : s;
}

export function formatCopyVal(rp, { thousandSep = false } = {}) {
  return formatVal(rp, { thousandSep }).replace('−', '-');
}
