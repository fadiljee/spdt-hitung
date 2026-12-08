(() => {
  const HOST_ID = 'spdt-ntp-helper-host';

  if (window.__spdtHelperToggle) {
    window.__spdtHelperToggle();
    return;
  }

  // --- Core Config & Integer-Scaled Math (centi-units for both Qty and Val) ---
  const CONFIG = {
    SCALE: 100,
    VAL_ROUND_STEP_CENTI: 10000, // Rp 100 in centi-rupiah
    ROUNDING_DIFF_RATIO: 0.05,
    COMMA_RATIO_TOLERANCE: 0.15,
  };

  const DAY_LABELS = ['H-1', 'H-2', 'H-3', 'H-4', 'H-5', 'H-6', 'H-7'];
  const QTY_COLS = [5, 7, 9, 11, 13, 15, 17];
  const MONTH_RE = /^(Januari|Februari|Maret|April|Mei|Juni|Juli|Agustus|September|Oktober|November|Desember)\s+\d{4}$/i;
  const INPUT_SELECTOR = 'input.p-inputnumber-input:not(:disabled), input[role="spinbutton"]:not(:disabled)';
  const INVALID_SELECTOR = 'input.p-invalid:not(:disabled), input[aria-invalid="true"]:not(:disabled), .p-invalid input:not(:disabled)';

  function sum(arr) {
    return arr.reduce((a, b) => a + b, 0);
  }

  function roundHalfUp(n) {
    return n >= 0 ? Math.floor(n + 0.5) : -Math.floor(-n + 0.5);
  }

  function median(values) {
    if (!values.length) return 0;
    const s = [...values].sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 === 1 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  function formatIntDots(n) {
    const neg = n < 0;
    const grouped = Math.abs(Math.trunc(n)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return neg ? `-${grouped}` : grouped;
  }

  // Formats centi-scaled number (used for Qty and also Val when decimals exist)
  function formatScaled(centi, { signed = false, thousandSep = true } = {}) {
    const neg = centi < 0;
    const abs = Math.abs(Math.round(centi));
    const intPart = Math.floor(abs / 100);
    const fracPart = abs % 100;
    const intStr = thousandSep ? formatIntDots(intPart) : String(intPart);
    const fracStr = String(fracPart).padStart(2, '0').replace(/0+$/, '');
    const body = fracStr ? `${intStr},${fracStr}` : intStr;
    if (neg) return `-${body}`;
    if (signed && centi > 0) return `+${body}`;
    return body;
  }

  function parseDecimalToCenti(str) {
    const cleaned = String(str).trim().replace(/[^\d.,-]/g, '');
    if (!cleaned) return 0;
    const neg = cleaned.startsWith('-');
    const unsigned = neg ? cleaned.slice(1) : cleaned;
    let normalized = unsigned;
    if (unsigned.includes(',') && unsigned.includes('.')) {
      normalized = unsigned.lastIndexOf(',') > unsigned.lastIndexOf('.')
        ? unsigned.replace(/\./g, '').replace(',', '.')
        : unsigned.replace(/,/g, '');
    } else if (unsigned.includes(',')) {
      normalized = unsigned.replace(',', '.');
    } else if (unsigned.includes('.')) {
      const parts = unsigned.split('.');
      if (parts.length > 2) {
        normalized = unsigned.replace(/\./g, '');
      }
    }
    const [intDigits, fracDigits = ''] = normalized.split('.');
    const intVal = Number(intDigits || '0');
    const padded = (fracDigits + '00').slice(0, 2);
    const roundUp = fracDigits.length > 2 && fracDigits[2] >= '5' ? 1 : 0;
    const res = intVal * 100 + Number(padded) + roundUp;
    return neg ? -res : res;
  }

  function parseRupiahToCenti(str) {
    const cleaned = String(str).trim().replace(/[^\d.,-]/g, '');
    if (!cleaned) return 0;
    let normalized = cleaned;
    if (cleaned.includes('.') && !cleaned.includes(',')) {
      const parts = cleaned.split('.');
      if (parts.length > 2 || (parts[1] && parts[1].length === 3)) {
        normalized = cleaned.replace(/\./g, '');
      }
    } else if (cleaned.includes(',') && !cleaned.includes('.')) {
      const parts = cleaned.split(',');
      if (parts.length > 2 || (parts[1] && parts[1].length === 3)) {
        normalized = cleaned.replace(/,/g, '');
      } else {
        normalized = cleaned.replace(',', '.');
      }
    } else if (cleaned.includes('.') && cleaned.includes(',')) {
      normalized = cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')
        ? cleaned.replace(/\./g, '').replace(',', '.')
        : cleaned.replace(/,/g, '');
    }
    return parseDecimalToCenti(normalized);
  }

  function readInputCenti(el, type) {
    const rawVal = (el.value || '').trim();
    const isInvalid = el.classList.contains('p-invalid') || el.getAttribute('aria-invalid') === 'true';
    if (rawVal === '') return { empty: true, value: 0, isInvalid };

    const ariaNow = el.getAttribute('aria-valuenow');
    if (ariaNow !== null && ariaNow.trim() !== '' && ariaNow !== 'null' && !Number.isNaN(Number(ariaNow))) {
      return { empty: false, value: parseDecimalToCenti(ariaNow), isInvalid };
    }

    return {
      empty: false,
      value: type === 'qty' ? parseDecimalToCenti(rawVal) : parseRupiahToCenti(rawVal),
      isInvalid,
    };
  }

  function split7Qty(totalCenti) {
    const total = Math.max(0, Math.round(totalCenti));
    if (total === 0) return [0, 0, 0, 0, 0, 0, 0];
    if (total < 7) {
      const days = [0, 0, 0, 0, 0, 0, 0];
      for (let i = 0; i < total; i += 1) days[i] = 1;
      return days;
    }
    let base = roundHalfUp(total / 7);
    let last = total - 6 * base;
    while (last <= 0 && base > 1) {
      base -= 1;
      last = total - 6 * base;
    }
    return [base, base, base, base, base, base, last];
  }

  function split7ValCenti(totalCenti) {
    const totalRp = Math.max(0, Math.round(totalCenti / 100));
    if (totalRp === 0) return [0, 0, 0, 0, 0, 0, 0];
    if (totalRp < 7) {
      const days = [0, 0, 0, 0, 0, 0, 0];
      for (let i = 0; i < totalRp; i += 1) days[i] = 100;
      return days;
    }
    if (totalRp < 700) {
      let base = roundHalfUp(totalRp / 7);
      let last = totalRp - 6 * base;
      while (last <= 0 && base > 1) {
        base -= 1;
        last = totalRp - 6 * base;
      }
      return [base, base, base, base, base, base, last].map((v) => v * 100);
    }
    const step = 100;
    let base = roundHalfUp(totalRp / 7 / step) * step;
    let last = totalRp - 6 * base;
    while (last <= 0 && base >= step) {
      base -= step;
      last = totalRp - 6 * base;
    }
    return [base, base, base, base, base, base, last].map((v) => v * 100);
  }

  function isUniformSixDays(arr) {
    const first = arr[0];
    if (first <= 0) return false;
    for (let i = 1; i < 6; i += 1) {
      if (arr[i] !== first) return false;
    }
    return true;
  }

  function isNearFactor(ratio, target, tol) {
    return Math.abs(ratio - target) / target <= tol;
  }

  // --- Blok V Analysis (Kode 146 & 147, exact centi-units for both Qty & Val) ---
  function analyzeBlokVRow(row, invalidCols) {
    const sumQty = sum(row.qty);
    const sumVal = sum(row.val);
    const missingTotalQty = row.totalQty === null;
    const missingTotalVal = row.totalVal === null;
    const diff146 = missingTotalQty ? null : sumQty - row.totalQty;
    const diff147 = missingTotalVal ? null : sumVal - row.totalVal;
    const e146 = !missingTotalQty && diff146 !== 0;
    const e147 = !missingTotalVal && diff147 !== 0;

    const canSplit7 = (sumQty === 0 && sumVal === 0) && ((row.totalQty || 0) > 0 || (row.totalVal || 0) > 0);
    const hasDecimalVal = row.val.some((v) => v % 100 !== 0) || ((row.totalVal || 0) % 100 !== 0);

    const qty7 = missingTotalQty ? null : row.totalQty - sum(row.qty.slice(0, 6));
    const val7 = missingTotalVal ? null : row.totalVal - sum(row.val.slice(0, 6));
    const optAValid = (e146 || e147) && !(e146 && (missingTotalQty || qty7 < 0)) && !(e147 && (missingTotalVal || val7 < 0));

    const commaWarnings = [];
    const priceWarnings = [];
    const posQty = [];
    const prices = [];
    for (let i = 0; i < 7; i += 1) {
      if (row.qty[i] > 0) posQty.push({ i, q: row.qty[i] });
      if (row.qty[i] > 0 && row.val[i] > 0) {
        prices.push({ i, p: (row.val[i] / 100) / (row.qty[i] / 100) });
      }
    }

    if (posQty.length >= 3) {
      for (const item of posQty) {
        const med = median(posQty.filter((d) => d.i !== item.i).map((d) => d.q));
        if (med <= 0) continue;
        const r = item.q / med;
        if (isNearFactor(r, 10, CONFIG.COMMA_RATIO_TOLERANCE)) {
          commaWarnings.push(`Periksa ${DAY_LABELS[item.i]} (K${QTY_COLS[item.i]}): ${formatScaled(item.q)} kemungkinan ${formatScaled(Math.round(item.q / 10))}`);
        } else if (isNearFactor(r, 0.1, CONFIG.COMMA_RATIO_TOLERANCE)) {
          commaWarnings.push(`Periksa ${DAY_LABELS[item.i]} (K${QTY_COLS[item.i]}): ${formatScaled(item.q)} kemungkinan ${formatScaled(Math.round(item.q * 10))}`);
        }
      }
    }

    if (hasDecimalVal) {
      priceWarnings.push('Kolom Nilai (Rp) mengandung angka desimal. Periksa kemungkinan salah ketik koma.');
    }

    let priceRatio = 1;
    if (prices.length >= 2) {
      const vals = prices.map((d) => d.p);
      const minP = Math.min(...vals);
      const maxP = Math.max(...vals);
      priceRatio = minP > 0 ? maxP / minP : 1;
      if (priceRatio > 1.05) {
        priceWarnings.push(`Beda harga satuan antarhari: Rp ${formatIntDots(Math.round(minP))} dan Rp ${formatIntDots(Math.round(maxP))}`);
      }
    }

    let diagnosis = 'UNKNOWN';
    let recommended = null;

    if (!e146 && !e147) {
      diagnosis = invalidCols.length > 0 ? 'SPDT_FLAGGED' : 'VALID';
    } else if (commaWarnings.length > 0) {
      diagnosis = 'COMMA_SUSPECT';
    } else {
      const qty5 = !e146 || (row.totalQty > 0 && Math.abs(diff146) / row.totalQty <= CONFIG.ROUNDING_DIFF_RATIO);
      const val5 = !e147 || (row.totalVal > 0 && Math.abs(diff147) / row.totalVal <= CONFIG.ROUNDING_DIFF_RATIO);
      const qtyUni = !e146 || isUniformSixDays(row.qty.slice(0, 6));
      const valUni = !e147 || isUniformSixDays(row.val.slice(0, 6));

      if (qty5 && val5 && qtyUni && valUni && optAValid && !hasDecimalVal) {
        diagnosis = 'ROUNDING';
        recommended = 'A';
      } else if (e147 && !e146 && priceRatio > 1.05) {
        diagnosis = 'PRICE_DIFF';
        recommended = 'B';
      } else if (!optAValid) {
        recommended = 'B';
      }
    }

    return {
      e146,
      e147,
      diff146,
      diff147,
      sumQty,
      sumVal,
      canSplit7,
      invalidCols,
      diagnosis,
      recommended,
      optA: { applicable: optAValid, qty7, val7 },
      optB: { totalQty: sumQty, totalVal: sumVal },
      commaWarnings,
      priceWarnings,
    };
  }

  // --- DOM Scanners ---
  function isVisible(el) {
    return Boolean(el && (el.offsetWidth > 0 || el.offsetHeight > 0 || el.getClientRects().length > 0));
  }

  function getRowLabels(container, fallback) {
    const labels = Array.from(
      container.querySelectorAll('.p-select-label, .p-dropdown-label, [role="combobox"]'),
    )
      .map((el) => (el.textContent || '').trim())
      .filter(Boolean);
    return {
      commodity: labels[0] || fallback,
      unit: labels[1] || '',
    };
  }

  function getActiveTabText() {
    const activeTab = document.querySelector('[role="tab"][aria-selected="true"], .p-tab-active, .p-tablist-tab-list .p-tab[data-p-active="true"]');
    return activeTab ? (activeTab.textContent || '').trim().toUpperCase() : '';
  }

  function findBlokVRows() {
    const rows = [];
    const trs = document.querySelectorAll('tr');

    for (let i = 0; i < trs.length; i += 1) {
      const tr = trs[i];
      const inputs = tr.querySelectorAll(INPUT_SELECTOR);
      if (inputs.length >= 16 && isVisible(tr)) {
        rows.push({ container: tr, inputs: Array.from(inputs).slice(0, 16) });
      }
    }

    // O(N) fallback if rows are div/grid-based instead of <tr>
    if (rows.length === 0) {
      const groupCounts = new Map();
      const allInputs = document.querySelectorAll(INPUT_SELECTOR);
      for (let i = 0; i < allInputs.length; i += 1) {
        const inp = allInputs[i];
        if (!isVisible(inp)) continue;
        // Walk up at most 4 levels to find row wrapper without calling querySelectorAll
        let p = inp.parentElement;
        for (let depth = 0; depth < 4 && p && p !== document.body; depth += 1) {
          let list = groupCounts.get(p);
          if (!list) {
            list = [];
            groupCounts.set(p, list);
          }
          list.push(inp);
          p = p.parentElement;
        }
      }
      const usedInputs = new Set();
      for (const [container, list] of groupCounts.entries()) {
        if (list.length >= 16 && list.length <= 20 && !usedInputs.has(list[0])) {
          const slice = list.slice(0, 16);
          slice.forEach((el) => usedInputs.add(el));
          rows.push({ container, inputs: slice });
        }
      }
    }

    return rows.map((r, idx) => {
      const { commodity, unit } = getRowLabels(r.container, `Baris ${idx + 1}`);
      const qty = [];
      const val = [];
      const invalidCols = [];

      for (let d = 0; d < 7; d += 1) {
        const q = readInputCenti(r.inputs[d * 2], 'qty');
        const v = readInputCenti(r.inputs[d * 2 + 1], 'val');
        qty.push(q.value);
        val.push(v.value);
        if (q.isInvalid) invalidCols.push(`K${5 + d * 2}`);
        if (v.isInvalid) invalidCols.push(`K${6 + d * 2}`);
      }
      const tQty = readInputCenti(r.inputs[14], 'qty');
      const tVal = readInputCenti(r.inputs[15], 'val');
      if (tQty.isInvalid) invalidCols.push('K19');
      if (tVal.isInvalid) invalidCols.push('K20');

      const rowData = {
        qty,
        val,
        totalQty: tQty.empty ? null : tQty.value,
        totalVal: tVal.empty ? null : tVal.value,
      };

      return {
        kind: 'blok5',
        index: idx,
        container: r.container,
        inputs: r.inputs,
        commodity,
        unit,
        rowData,
        analysis: analyzeBlokVRow(rowData, invalidCols),
      };
    });
  }

  function findBlokIIIRows() {
    const rows = [];
    let currentCommodity = 'Komoditas';
    const tabTxt = getActiveTabText();
    const theadText = Array.from(document.querySelectorAll('thead')).map((el) => el.textContent || '').join(' ').toUpperCase();
    const isBlokIIIA = tabTxt.includes('III A') || theadText.includes('SATUAN PRODUKSI');

    const allTrs = Array.from(document.querySelectorAll('tr')).filter(isVisible);
    for (let t = 0; t < allTrs.length; t += 1) {
      const tr = allTrs[t];

      const combo = tr.querySelector('.p-select-label, .p-dropdown-label, [role="combobox"]');
      if (combo && (combo.textContent || '').trim()) {
        currentCommodity = combo.textContent.trim();
      }

      const cells = Array.from(tr.children);
      let periodeCell = null;
      let periodeText = '';
      for (const cell of cells) {
        const txt = (cell.textContent || '').trim();
        if (MONTH_RE.test(txt)) {
          periodeCell = cell;
          periodeText = txt;
          break;
        }
      }
      if (!periodeCell) continue;

      const allRowInputs = Array.from(tr.querySelectorAll(INPUT_SELECTOR));
      const beforeInputs = allRowInputs.filter(
        (inp) => Boolean(periodeCell.compareDocumentPosition(inp) & Node.DOCUMENT_POSITION_PRECEDING),
      );
      const afterInputs = allRowInputs.filter(
        (inp) => Boolean(periodeCell.compareDocumentPosition(inp) & Node.DOCUMENT_POSITION_FOLLOWING),
      );
      if (afterInputs.length < 5) continue;

      // Before Periode Panen on the first monthly row: [K3, K4 (Luas Tanam), K5 (Luas Panen)]
      const hasFirstRowCols = beforeInputs.length >= 3;
      const k4Input = hasFirstRowCols ? beforeInputs[1] : null;
      const k5Input = hasFirstRowCols ? beforeInputs[2] : null;
      const k4 = k4Input ? readInputCenti(k4Input, 'qty') : null;
      const k5 = k5Input ? readInputCenti(k5Input, 'qty') : null;

      // On Blok III A (Hortikultura), the first monthly row has an extra K7 (Satuan Produksi 1-4)
      // right after Periode Panen, shifting [Dipanen, Dijual, Nilai, Dikonsumsi, Lainnya] by +1.
      const hasSatuanProd = isBlokIIIA && hasFirstRowCols && afterInputs.length >= 6;
      const offset = hasSatuanProd ? 1 : 0;

      const satProdInput = hasSatuanProd ? afterInputs[0] : null;
      const satProd = satProdInput ? readInputCenti(satProdInput, 'qty') : null;

      const dipanenInput = afterInputs[offset + 0];
      const dijualInput = afterInputs[offset + 1];
      const konsumsiInput = afterInputs[offset + 3];
      const lainnyaInput = afterInputs[offset + 4];
      const statusLahanInput = hasFirstRowCols && afterInputs[offset + 5] ? afterInputs[offset + 5] : null;

      const dipanen = readInputCenti(dipanenInput, 'qty');
      const dijual = readInputCenti(dijualInput, 'qty');
      const konsumsi = readInputCenti(konsumsiInput, 'qty');
      const lainnya = readInputCenti(lainnyaInput, 'qty');
      const statusLahan = statusLahanInput ? readInputCenti(statusLahanInput, 'qty') : null;

      const dipanenCol = isBlokIIIA ? 'K8' : 'K7';
      const dijualCol = isBlokIIIA ? 'K9' : 'K8';
      const sumColsLabel = isBlokIIIA ? 'K9+K11+K12' : 'K8+K10+K11';
      const statusCol = isBlokIIIA ? 'K13' : 'K12';

      const sumUse = dijual.value + konsumsi.value + lainnya.value;
      const diffProd = dipanen.value - sumUse;
      const eProd = diffProd !== 0;
      const dijualForDipanen = dipanen.value - konsumsi.value - lainnya.value;

      // Kode 046 (Blok III A Satuan Produksi B3AK7 must be integer 1..4)
      const satVal = satProd ? satProd.value / 100 : null;
      const e046 = Boolean(
        satProd && (satProd.isInvalid || (!satProd.empty && (!Number.isInteger(satVal) || satVal < 1 || satVal > 4))),
      );

      // Kode 065 (Luas Tanam B3K4 kosong/0) & Kode 066 (Luas Panen B3K5 kosong/0 atau > B3K4)
      const e065 = Boolean(k4 && (k4.isInvalid || (k4.value <= 0 && (dipanen.value > 0 || sumUse > 0))));
      const e066 = Boolean(k5 && (k5.isInvalid || (k5.value <= 0 && (dipanen.value > 0 || sumUse > 0)) || (k4 && k4.value > 0 && k5.value > k4.value)));

      // Kode 062 (Status Lahan K13/K12 flagged invalid -> needs Pajak/PBB in Blok IV)
      const e062 = Boolean(statusLahan && statusLahan.isInvalid);

      const knownSet = new Set([k4Input, k5Input, satProdInput, dipanenInput, dijualInput, konsumsiInput, lainnyaInput, statusLahanInput].filter(Boolean));
      const otherInvalid = Array.from(tr.querySelectorAll(INVALID_SELECTOR)).filter((el) => !knownSet.has(el));

      const invalidCols = [];
      if (k4 && k4.isInvalid) invalidCols.push('K4');
      if (k5 && k5.isInvalid) invalidCols.push('K5');
      if (satProd && satProd.isInvalid) invalidCols.push('K7');
      if (dipanen.isInvalid) invalidCols.push(dipanenCol);
      if (dijual.isInvalid) invalidCols.push(dijualCol);
      if (konsumsi.isInvalid) invalidCols.push(isBlokIIIA ? 'K11' : 'K10');
      if (lainnya.isInvalid) invalidCols.push(isBlokIIIA ? 'K12' : 'K11');
      if (statusLahan && statusLahan.isInvalid) invalidCols.push(statusCol);
      if (otherInvalid.length > 0) invalidCols.push(`${otherInvalid.length} kolom lain`);

      rows.push({
        kind: 'blok3',
        isBlokIIIA,
        index: rows.length,
        container: tr,
        commodity: currentCommodity,
        periode: periodeText,
        inputs: {
          k4: k4Input,
          k5: k5Input,
          satProd: satProdInput,
          k7: dipanenInput,
          k8: dijualInput,
          k10: konsumsiInput,
          k11: lainnyaInput,
          statusLahan: statusLahanInput,
          firstInvalid: tr.querySelector(INVALID_SELECTOR),
        },
        data: {
          k4: k4 ? k4.value : null,
          k5: k5 ? k5.value : null,
          satProd: satProd ? satProd.value : null,
          k7: dipanen.value,
          k8: dijual.value,
          k10: konsumsi.value,
          k11: lainnya.value,
          sumUse,
          diff067: diffProd,
          dipanenCol,
          dijualCol,
          sumColsLabel,
          statusCol,
          e046,
          e062,
          e065,
          e066,
          e067: eProd,
          k8ForK7: dijualForDipanen,
          invalidCols,
          hasError: e046 || e062 || e065 || e066 || eProd || invalidCols.length > 0,
        },
      });
    }

    return rows;
  }

  /**
   * Scan Blok VI Konsumsi Non-Makanan (Sebulan K5/K6, Setahun K7, Kode Tempat Belanja K8).
   */
  function findBlokVIRows() {
    const tabTxt = getActiveTabText();
    const theadText = Array.from(document.querySelectorAll('thead')).map((el) => el.textContent || '').join(' ').toUpperCase();
    if (!tabTxt.includes('BLOK VI') && !(theadText.includes('SEBULAN') && theadText.includes('SETAHUN'))) {
      return [];
    }

    const rows = [];
    document.querySelectorAll('tr').forEach((tr) => {
      if (!isVisible(tr)) return;
      const inputs = Array.from(tr.querySelectorAll(INPUT_SELECTOR));
      if (inputs.length < 3 || inputs.length > 5) return;
      // Must have commodity dropdown to distinguish from subtotal rows
      const { commodity, unit } = getRowLabels(tr, '');
      if (!commodity) return;

      const k5 = readInputCenti(inputs[0], 'qty');
      const k6 = readInputCenti(inputs[1], 'val');
      const k7 = readInputCenti(inputs[2], 'val');
      const k8 = inputs[3] ? readInputCenti(inputs[3], 'qty') : { empty: true, value: 0, isInvalid: false };

      const issues = [];
      const invalidInputs = [];
      if (k5.isInvalid) { invalidInputs.push({ col: 'K5', el: inputs[0], empty: k5.empty }); }
      if (k6.isInvalid) { invalidInputs.push({ col: 'K6', el: inputs[1], empty: k6.empty }); }
      if (k7.isInvalid) { invalidInputs.push({ col: 'K7', el: inputs[2], empty: k7.empty }); }
      if (k8.isInvalid && inputs[3]) { invalidInputs.push({ col: 'K8', el: inputs[3], empty: k8.empty }); }

      const k7LessThanK6 = k6.value > 0 && k7.value < k6.value;
      const qtyValMismatch = (k5.value > 0 && k6.value === 0) || (k6.value > 0 && k5.value === 0);

      if (k7LessThanK6) {
        issues.push(`Nilai Setahun (K7: ${formatScaled(k7.value)}) lebih kecil dari Sebulan (K6: ${formatScaled(k6.value)}).`);
      }
      if (qtyValMismatch) {
        issues.push('Jumlah Sebulan (K5) dan Nilai Sebulan (K6) tidak konsisten.');
      }
      if (invalidInputs.length > 0 && issues.length === 0) {
        const cols = invalidInputs.map((x) => (x.empty ? `${x.col} kosong` : x.col)).join(', ');
        issues.push(`Ditandai invalid oleh SPDT pada ${cols}.`);
      }

      rows.push({
        kind: 'blok6',
        index: rows.length,
        container: tr,
        commodity,
        unit,
        inputs: { k5: inputs[0], k6: inputs[1], k7: inputs[2], k8: inputs[3] || null },
        data: {
          k5: k5.value,
          k6: k6.value,
          k7: k7.value,
          k8: k8.value,
          k7LessThanK6,
          qtyValMismatch,
          invalidInputs,
          issues,
          hasError: k7LessThanK6 || qtyValMismatch || invalidInputs.length > 0,
        },
      });
    });

    return rows;
  }

  /**
   * Generic fallback scanner for Blok IV or any other tab:
   * locates every input flagged with .p-invalid or aria-invalid="true".
   */
  function findGenericInvalidInputs() {
    const seen = new Set();
    const items = [];
    document.querySelectorAll(INVALID_SELECTOR).forEach((el) => {
      if (!isVisible(el) || seen.has(el)) return;
      seen.add(el);
      const tr = el.closest('tr');
      let label = 'Input invalid';
      if (tr) {
        const combo = tr.querySelector('.p-select-label, .p-dropdown-label, [role="combobox"]');
        if (combo && (combo.textContent || '').trim()) {
          label = combo.textContent.trim();
        } else {
          const firstCell = tr.querySelector('td');
          const txt = firstCell ? (firstCell.textContent || '').trim().slice(0, 60) : '';
          if (txt) label = txt;
        }
      }
      const val = (el.value || '').trim();
      items.push({
        kind: 'generic',
        index: items.length,
        container: tr || el,
        input: el,
        label,
        valueText: val === '' ? '(kosong)' : val,
      });
    });
    return items;
  }

  // --- PrimeVue Writer ---
  const nativeValueSetter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    'value',
  ).set;

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function setPrimeVueInput(el, centiValue, type) {
    const formatted = formatScaled(centiValue, { thousandSep: false });

    el.focus();
    nativeValueSetter.call(el, formatted);
    el.dispatchEvent(new InputEvent('input', {
      bubbles: true,
      cancelable: true,
      inputType: 'insertText',
      data: formatted,
    }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.blur();

    const prevOutline = el.style.outline;
    el.style.outline = '2px solid #10b981';
    setTimeout(() => { el.style.outline = prevOutline; }, 1400);

    await sleep(60);
    const verify = readInputCenti(el, type);
    return verify.value === centiValue;
  }

  async function applyBlokVOptA(item) {
    const { analysis, inputs } = item;
    if (!analysis.optA.applicable) return false;
    let ok = true;
    if (analysis.e146) ok = (await setPrimeVueInput(inputs[12], analysis.optA.qty7, 'qty')) && ok;
    if (analysis.e147) ok = (await setPrimeVueInput(inputs[13], analysis.optA.val7, 'val')) && ok;
    return ok;
  }

  async function applyBlokVOptB(item) {
    const { analysis, inputs } = item;
    let ok = true;
    if (analysis.e146) ok = (await setPrimeVueInput(inputs[14], analysis.optB.totalQty, 'qty')) && ok;
    if (analysis.e147) ok = (await setPrimeVueInput(inputs[15], analysis.optB.totalVal, 'val')) && ok;
    return ok;
  }

  async function applyBlokVSplit7(item) {
    const { rowData, inputs } = item;
    const qDays = split7Qty(rowData.totalQty || 0);
    const vDays = split7ValCenti(rowData.totalVal || 0);
    for (let d = 0; d < 7; d += 1) {
      if ((rowData.totalQty || 0) > 0) await setPrimeVueInput(inputs[d * 2], qDays[d], 'qty');
      if ((rowData.totalVal || 0) > 0) await setPrimeVueInput(inputs[d * 2 + 1], vDays[d], 'val');
    }
  }

  async function applyBlok3FixK7(item) {
    return setPrimeVueInput(item.inputs.k7, item.data.sumUse, 'qty');
  }

  async function applyBlok3FixK8(item) {
    if (item.data.k8ForK7 < 0) return false;
    return setPrimeVueInput(item.inputs.k8, item.data.k8ForK7, 'qty');
  }

  async function applyBlok6FixK7(item, multiplier) {
    return setPrimeVueInput(item.inputs.k7, item.data.k6 * multiplier, 'val');
  }

  function highlightElement(el, focusInput = null) {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const prevOutline = el.style.outline;
    el.style.outline = '2px solid #10b981';
    setTimeout(() => { el.style.outline = prevOutline; }, 1600);
    if (focusInput) {
      setTimeout(() => focusInput.focus(), 200);
    }
  }

  function detectPageDark() {
    const root = document.documentElement;
    if (root.classList.contains('dark') || root.classList.contains('p-dark') || root.classList.contains('app-dark')) {
      return true;
    }
    const bg = getComputedStyle(document.body).backgroundColor;
    const match = bg && bg.match(/\d+/g);
    if (match && match.length >= 3) {
      const [r, g, b] = match.map(Number);
      return (0.299 * r + 0.587 * g + 0.114 * b) < 128;
    }
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  }

  // --- Shadow DOM Panel UI ---
  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.position = 'fixed';
  host.style.bottom = '16px';
  host.style.right = '16px';
  host.style.zIndex = '2147483647';
  document.body.appendChild(host);

  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `
    <style>
      :host {
        all: initial;
        font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
        font-size: 13px;
        line-height: 1.4;
      }

      .root {
        --bg: #ffffff;
        --surface: #f8fafc;
        --text: #18181b;
        --muted: #52525b;
        --border: #d4d4d8;
        --border-subtle: #e4e4e7;
        --accent: #059669;
        --accent-hover: #047857;
        --accent-text: #ffffff;
        --err: #b91c1c;
        --err-bg: #fef2f2;
        --warn: #92400e;
        --warn-bg: #fffbeb;
        --focus: #059669;
        color: var(--text);
      }

      .root.dark {
        --bg: #18181b;
        --surface: #202024;
        --text: #f4f4f5;
        --muted: #a1a1aa;
        --border: #3f3f46;
        --border-subtle: #2e2e33;
        --accent: #10b981;
        --accent-hover: #059669;
        --accent-text: #052e16;
        --err: #fca5a5;
        --err-bg: #2f1515;
        --warn: #fcd34d;
        --warn-bg: #2b210c;
        --focus: #10b981;
      }

      * { box-sizing: border-box; }
      button { font-family: inherit; cursor: pointer; }
      button:disabled { cursor: not-allowed; }
      button:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }

      .launcher {
        background: var(--bg);
        color: var(--text);
        border: 1px solid var(--border);
        border-radius: 6px;
        padding: 9px 14px;
        font-size: 13px;
        font-weight: 600;
        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.16);
      }

      .launcher:hover { background: var(--surface); border-color: var(--accent); }
      .launcher[hidden], .panel[hidden] { display: none; }

      .panel {
        width: 410px;
        max-width: calc(100vw - 24px);
        max-height: calc(100vh - 64px);
        background: var(--bg);
        border: 1px solid var(--border);
        border-radius: 8px;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.22);
        display: flex;
        flex-direction: column;
        overflow: hidden;
      }

      .header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 12px 14px;
        border-bottom: 1px solid var(--border-subtle);
      }

      .title { margin: 0; font-size: 14px; font-weight: 700; color: var(--text); }
      .context { margin-top: 2px; font-size: 12px; color: var(--muted); }

      .btn-close {
        background: transparent;
        color: var(--muted);
        border: 1px solid var(--border);
        border-radius: 5px;
        padding: 4px 10px;
        font-size: 12px;
        font-weight: 500;
        min-height: 30px;
      }
      .btn-close:hover { color: var(--text); background: var(--surface); }

      .toolbar {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 10px 14px;
        background: var(--surface);
        border-bottom: 1px solid var(--border-subtle);
      }

      .btn {
        border-radius: 5px;
        padding: 6px 12px;
        font-size: 12px;
        font-weight: 600;
        min-height: 34px;
        border: 1px solid var(--border);
        background: var(--bg);
        color: var(--text);
      }
      .btn:hover:not(:disabled) { background: var(--surface); }

      .btn-primary {
        background: var(--accent);
        border-color: var(--accent);
        color: var(--accent-text);
      }
      .btn-primary:hover:not(:disabled) { background: var(--accent-hover); border-color: var(--accent-hover); }
      .btn-primary:disabled { background: var(--surface); border-color: var(--border); color: var(--muted); opacity: 0.7; }

      .btn-sm { min-height: 30px; padding: 4px 10px; font-size: 12px; font-weight: 500; }

      .btn-link {
        background: transparent;
        border: none;
        padding: 4px 6px;
        font-size: 12px;
        font-weight: 600;
        color: var(--muted);
        min-height: 28px;
      }
      .btn-link:hover { color: var(--text); text-decoration: underline; }

      .summary {
        padding: 8px 14px;
        font-size: 12px;
        color: var(--muted);
        border-bottom: 1px solid var(--border-subtle);
        font-variant-numeric: tabular-nums;
      }

      .list { overflow-y: auto; display: flex; flex-direction: column; }
      .empty { padding: 20px 14px; font-size: 12.5px; color: var(--muted); }
      .empty.ok { color: var(--accent); font-weight: 600; }

      .row {
        padding: 11px 14px;
        border-bottom: 1px solid var(--border-subtle);
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .row:last-child { border-bottom: none; }

      .row-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
      .row-name { font-size: 13px; font-weight: 600; color: var(--text); }
      .row-meta { font-size: 12px; font-weight: 400; color: var(--muted); }

      .trace {
        font-family: ui-monospace, "Cascadia Mono", Consolas, monospace;
        font-variant-numeric: tabular-nums;
        font-size: 11.5px;
        color: var(--err);
        background: var(--err-bg);
        padding: 4px 8px;
        border-radius: 4px;
      }
      .trace-info { color: var(--muted); background: var(--surface); }

      .warn {
        font-size: 12px;
        color: var(--warn);
        background: var(--warn-bg);
        padding: 5px 8px;
        border-radius: 4px;
      }

      .actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 2px; }

      .footer {
        padding: 8px 14px;
        font-size: 11.5px;
        color: var(--muted);
        background: var(--surface);
        border-top: 1px solid var(--border-subtle);
      }
    </style>

    <div id="root" class="root">
      <div id="panel" class="panel" role="dialog" aria-label="SPDT Validator">
        <div class="header">
          <div>
            <h2 class="title">SPDT Validator</h2>
            <div id="context" class="context">Blok III, IV, V, dan VI</div>
          </div>
          <button id="btnClose" type="button" class="btn-close" aria-label="Tutup panel">Tutup</button>
        </div>

        <div class="toolbar">
          <button id="btnScan" type="button" class="btn">Pindai Halaman</button>
          <button id="btnAutoFix" type="button" class="btn btn-primary" disabled>Perbaiki Semua (0)</button>
        </div>

        <div id="summary" class="summary">Tekan Pindai Halaman pada tab Blok III, IV, V, atau VI.</div>
        <div id="list" class="list"></div>
        <div class="footer">Perubahan tidak disimpan otomatis. Periksa hasil lalu tekan Simpan di SPDT NTP.</div>
      </div>

      <button id="launcher" type="button" class="launcher" hidden>SPDT Validator</button>
    </div>
  `;

  const rootEl = shadow.getElementById('root');
  const panel = shadow.getElementById('panel');
  const launcher = shadow.getElementById('launcher');
  const contextEl = shadow.getElementById('context');
  const btnClose = shadow.getElementById('btnClose');
  const btnScan = shadow.getElementById('btnScan');
  const btnAutoFix = shadow.getElementById('btnAutoFix');
  const summaryEl = shadow.getElementById('summary');
  const listEl = shadow.getElementById('list');

  let activeMode = null; // 'blok5' | 'blok3' | 'blok6' | 'generic' | null
  let scannedItems = [];

  function syncTheme() {
    rootEl.classList.toggle('dark', detectPageDark());
  }

  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function renderScan() {
    syncTheme();

    const blok5 = findBlokVRows();
    if (blok5.length > 0) {
      activeMode = 'blok5';
      scannedItems = blok5;
      contextEl.textContent = 'Blok V: Konsumsi Makanan (Kode 146 dan 147)';
      renderBlokV(blok5);
      return;
    }

    const blok3 = findBlokIIIRows();
    if (blok3.length > 0) {
      activeMode = 'blok3';
      scannedItems = blok3;
      const isIIIA = blok3[0]?.isBlokIIIA;
      contextEl.textContent = isIIIA
        ? 'Blok III A: Hortikultura (Kode 046, 062, 065, 066, 067)'
        : 'Blok III: Produksi (Kode 065, 066, 067)';
      renderBlokIII(blok3);
      return;
    }

    const blok6 = findBlokVIRows();
    if (blok6.length > 0) {
      activeMode = 'blok6';
      scannedItems = blok6;
      contextEl.textContent = 'Blok VI: Konsumsi Non-Makanan';
      renderBlokVI(blok6);
      return;
    }

    const generic = findGenericInvalidInputs();
    if (generic.length > 0) {
      activeMode = 'generic';
      scannedItems = generic;
      contextEl.textContent = 'Deteksi Input Invalid (Halaman Aktif)';
      renderGeneric(generic);
      return;
    }

    activeMode = null;
    scannedItems = [];
    contextEl.textContent = 'Blok III, IV, V, dan VI';
    summaryEl.textContent = 'Tidak ada tabel Blok III/V/VI maupun input invalid yang terdeteksi.';
    btnAutoFix.disabled = true;
    btnAutoFix.textContent = 'Perbaiki Semua (0)';
    listEl.innerHTML = '<div class="empty">Buka tab yang ingin diperiksa lalu tekan Pindai Halaman.</div>';
  }

  function renderBlokIII(items) {
    const isIIIA = items[0]?.isBlokIIIA;
    const dipanenCol = isIIIA ? 'K8' : 'K7';
    const errored = items.filter((it) => it.data.hasError);
    const fixable067 = items.filter((it) => it.data.e067);
    summaryEl.textContent = `${items.length} baris bulanan dipindai, ${errored.length} bermasalah.`;
    btnAutoFix.disabled = fixable067.length === 0;
    btnAutoFix.textContent = `Perbaiki ${dipanenCol} Semua (${fixable067.length})`;

    if (errored.length === 0) {
      listEl.innerHTML = `<div class="empty ok">Semua baris ${isIIIA ? 'Blok III A' : 'Blok III'} yang terlihat sudah valid.</div>`;
      return;
    }

    listEl.innerHTML = errored.map((item) => {
      const d = item.data;
      const traces = [];
      const actions = [];

      if (d.e046) {
        traces.push(`<div class="trace">Kode 046 | Satuan Produksi (B3AK7: ${formatScaled(d.satProd)}) harus kode 1-4 (1: Kg, 2: Tangkai, 3: Pohon, 4: Rumpun).</div>`);
        if (item.inputs.satProd) {
          actions.push(`<button type="button" class="btn btn-sm btn-primary" data-act="b3-sat" data-val="100" data-idx="${item.index}">Set 1 (Kg)</button>`);
          actions.push(`<button type="button" class="btn btn-sm" data-act="b3-sat" data-val="200" data-idx="${item.index}">Set 2 (Tangkai)</button>`);
          actions.push(`<button type="button" class="btn btn-sm" data-act="b3-sat" data-val="300" data-idx="${item.index}">Set 3 (Pohon)</button>`);
          actions.push(`<button type="button" class="btn btn-sm" data-act="b3-sat" data-val="400" data-idx="${item.index}">Set 4 (Rumpun)</button>`);
        }
      }

      if (d.e065) {
        traces.push(`<div class="trace">Kode 065 | Luas Tanam (K4) kosong atau 0. Wajib diisi sesuai kuesioner.</div>`);
        if (item.inputs.k4) {
          actions.push(`<button type="button" class="btn btn-sm" data-act="b3-focus-k4" data-idx="${item.index}">Isi K4 Luas Tanam</button>`);
        }
      }

      if (d.e066) {
        const overK4 = d.k4 !== null && d.k4 > 0 && d.k5 !== null && d.k5 > d.k4;
        const msg = overK4
          ? `Kode 066 | Luas Panen (K5: ${formatScaled(d.k5)}) melebihi Luas Tanam (K4: ${formatScaled(d.k4)}).`
          : 'Kode 066 | Luas Panen (K5) kosong atau 0. Wajib diisi sesuai kuesioner.';
        traces.push(`<div class="trace">${msg}</div>`);
        if (overK4) {
          actions.push(`<button type="button" class="btn btn-sm btn-primary" data-act="b3-k5-eq-k4" data-idx="${item.index}">Samakan K5 jadi ${formatScaled(d.k4)}</button>`);
        } else if (item.inputs.k5) {
          actions.push(`<button type="button" class="btn btn-sm" data-act="b3-focus-k5" data-idx="${item.index}">Isi K5 Luas Panen</button>`);
        }
      }

      if (d.e067) {
        traces.push(`<div class="trace">Kode 067 | ${d.dipanenCol}: ${formatScaled(d.k7)}, ${d.sumColsLabel}: ${formatScaled(d.sumUse)}, selisih: ${formatScaled(d.diff067, { signed: true })}</div>`);
        actions.push(`<button type="button" class="btn btn-sm btn-primary" data-act="b3-k7" data-idx="${item.index}">Ubah ${d.dipanenCol} jadi ${formatScaled(d.sumUse)}</button>`);
        if (d.k8ForK7 >= 0) {
          actions.push(`<button type="button" class="btn btn-sm" data-act="b3-k8" data-idx="${item.index}">Ubah ${d.dijualCol} jadi ${formatScaled(d.k8ForK7)}</button>`);
        }
      }

      if (d.e062) {
        traces.push(`<div class="warn">Kode 062 | Status Lahan (${d.statusCol}) milik sendiri, namun belum ada pengeluaran Pajak/PBB (kode 3207003 atau 3207004) di tab Blok IV.</div>`);
        if (item.inputs.statusLahan) {
          actions.push(`<button type="button" class="btn btn-sm" data-act="b3-focus-status" data-idx="${item.index}">Lihat ${d.statusCol}</button>`);
        }
      }

      if (traces.length === 0 && d.invalidCols.length > 0) {
        traces.push(`<div class="trace trace-info">Ditandai merah oleh SPDT (${d.invalidCols.join(', ')}). Tekan Simpan untuk validasi ulang atau periksa kolom terkait.</div>`);
      }

      return `
        <div class="row">
          <div class="row-head">
            <div class="row-name">${escapeHtml(item.commodity)} <span class="row-meta">(${escapeHtml(item.periode)})</span></div>
            <button type="button" class="btn-link" data-act="goto-b3" data-idx="${item.index}">Lihat</button>
          </div>
          ${traces.join('')}
          ${actions.length ? `<div class="actions">${actions.join('')}</div>` : ''}
        </div>
      `;
    }).join('');
  }

  function renderBlokV(items) {
    const errored = items.filter((it) => it.analysis.e146 || it.analysis.e147 || it.analysis.invalidCols.length > 0);
    const autoFixable = errored.filter((it) => it.analysis.diagnosis === 'ROUNDING' && it.analysis.optA.applicable);
    const splittable = items.filter((it) => it.analysis.canSplit7);

    summaryEl.textContent = `${items.length} komoditas dipindai, ${errored.length} bermasalah, ${autoFixable.length} pembulatan siap diperbaiki.`;
    btnAutoFix.disabled = autoFixable.length === 0;
    btnAutoFix.textContent = `Perbaiki Pembulatan (${autoFixable.length})`;

    if (errored.length === 0 && splittable.length === 0) {
      listEl.innerHTML = '<div class="empty ok">Semua baris Blok V yang terlihat sudah valid (0 error Kode 146 dan 147).</div>';
      return;
    }

    const rowsHtml = [];
    for (const item of errored) {
      const a = item.analysis;

      // Math is balanced, but SPDT still has red border (e.g., needs Simpan or other rule)
      if (!a.e146 && !a.e147 && a.invalidCols.length > 0) {
        rowsHtml.push(`
          <div class="row">
            <div class="row-head">
              <div class="row-name">${escapeHtml(item.commodity)} ${item.unit ? `<span class="row-meta">(${escapeHtml(item.unit)})</span>` : ''}</div>
              <button type="button" class="btn-link" data-act="goto" data-idx="${item.index}">Lihat</button>
            </div>
            <div class="trace trace-info">Penjumlahan sudah cocok (selisih 0), kolom merah SPDT: ${a.invalidCols.join(', ')}. Tekan Simpan untuk validasi ulang atau periksa isian lainnya.</div>
          </div>
        `);
        continue;
      }

      const errCode = a.e146 && a.e147 ? 'Kode 146 dan 147' : (a.e146 ? 'Kode 146' : 'Kode 147');
      const diffs = [];
      if (a.e146) diffs.push(`146: ${formatScaled(a.diff146, { signed: true })}`);
      if (a.e147) diffs.push(`147: ${formatScaled(a.diff147, { signed: true })}`);

      const optALabel = [];
      if (a.e146) optALabel.push(`K17: ${formatScaled(a.optA.qty7)}`);
      if (a.e147) optALabel.push(`K18: ${formatScaled(a.optA.val7)}`);

      const optBLabel = [];
      if (a.e146) optBLabel.push(`K19: ${formatScaled(a.optB.totalQty)}`);
      if (a.e147) optBLabel.push(`K20: ${formatScaled(a.optB.totalVal)}`);

      const warnHtml = [...a.commaWarnings, ...a.priceWarnings]
        .map((w) => `<div class="warn">${escapeHtml(w)}</div>`)
        .join('');

      const optAClass = a.recommended === 'A' ? 'btn btn-sm btn-primary' : 'btn btn-sm';
      const optBClass = a.recommended === 'B' ? 'btn btn-sm btn-primary' : 'btn btn-sm';

      rowsHtml.push(`
        <div class="row">
          <div class="row-head">
            <div class="row-name">${escapeHtml(item.commodity)} ${item.unit ? `<span class="row-meta">(${escapeHtml(item.unit)})</span>` : ''}</div>
            <button type="button" class="btn-link" data-act="goto" data-idx="${item.index}">Lihat</button>
          </div>
          <div class="trace">${errCode} | selisih ${diffs.join(', ')}</div>
          ${warnHtml}
          <div class="actions">
            ${a.optA.applicable ? `<button type="button" class="${optAClass}" data-act="optA" data-idx="${item.index}">Ubah H-7 (${optALabel.join(', ')})</button>` : ''}
            <button type="button" class="${optBClass}" data-act="optB" data-idx="${item.index}">Ubah Total (${optBLabel.join(', ')})</button>
          </div>
        </div>
      `);
    }

    for (const item of splittable) {
      rowsHtml.push(`
        <div class="row">
          <div class="row-head">
            <div class="row-name">${escapeHtml(item.commodity)} ${item.unit ? `<span class="row-meta">(${escapeHtml(item.unit)})</span>` : ''}</div>
            <button type="button" class="btn-link" data-act="goto" data-idx="${item.index}">Lihat</button>
          </div>
          <div class="trace trace-info">Harian kosong, Total terisi. Siap dibagi rata ke 7 hari.</div>
          <div class="actions">
            <button type="button" class="btn btn-sm btn-primary" data-act="split7" data-idx="${item.index}">Bagi Rata H-1 sampai H-7</button>
          </div>
        </div>
      `);
    }

    listEl.innerHTML = rowsHtml.join('');
  }

  function renderBlokVI(items) {
    const errored = items.filter((it) => it.data.hasError);
    const fixable = errored.filter((it) => it.data.k7LessThanK6);
    summaryEl.textContent = `${items.length} komoditas Blok VI dipindai, ${errored.length} bermasalah.`;
    btnAutoFix.disabled = fixable.length === 0;
    btnAutoFix.textContent = `Samakan K7 Semua (${fixable.length})`;

    if (errored.length === 0) {
      listEl.innerHTML = '<div class="empty ok">Semua baris Blok VI yang terlihat tidak memiliki error.</div>';
      return;
    }

    listEl.innerHTML = errored.map((item) => {
      const d = item.data;
      const issueHtml = d.issues.map((msg) => `<div class="trace">${escapeHtml(msg)}</div>`).join('');
      const actions = [];
      if (d.k7LessThanK6) {
        actions.push(`<button type="button" class="btn btn-sm btn-primary" data-act="b6-k7-1x" data-idx="${item.index}">Ubah K7 jadi ${formatScaled(d.k6)} (sama K6)</button>`);
        actions.push(`<button type="button" class="btn btn-sm" data-act="b6-k7-12x" data-idx="${item.index}">Ubah K7 jadi ${formatScaled(d.k6 * 12)} (12x K6)</button>`);
      }

      return `
        <div class="row">
          <div class="row-head">
            <div class="row-name">${escapeHtml(item.commodity)} ${item.unit ? `<span class="row-meta">(${escapeHtml(item.unit)})</span>` : ''}</div>
            <button type="button" class="btn-link" data-act="goto-b6" data-idx="${item.index}">Lihat</button>
          </div>
          ${issueHtml}
          ${actions.length ? `<div class="actions">${actions.join('')}</div>` : ''}
        </div>
      `;
    }).join('');
  }

  function renderGeneric(items) {
    summaryEl.textContent = `Ditemukan ${items.length} kotak input yang ditandai merah oleh SPDT.`;
    btnAutoFix.disabled = true;
    btnAutoFix.textContent = 'Perbaiki Semua (0)';

    listEl.innerHTML = items.map((item) => `
      <div class="row">
        <div class="row-head">
          <div class="row-name">${escapeHtml(item.label)}</div>
          <button type="button" class="btn-link" data-act="goto-gen" data-idx="${item.index}">Fokus</button>
        </div>
        <div class="trace">Nilai saat ini: ${escapeHtml(item.valueText)}</div>
      </div>
    `).join('');
  }

  function closePanel() {
    panel.hidden = true;
    launcher.hidden = false;
    scannedItems = []; // Release DOM references when panel is closed
    listEl.innerHTML = '';
    launcher.focus();
  }

  function openPanel() {
    panel.hidden = false;
    launcher.hidden = true;
    renderScan();
  }

  btnClose.addEventListener('click', closePanel);
  launcher.addEventListener('click', openPanel);
  btnScan.addEventListener('click', renderScan);

  panel.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closePanel();
    }
  });

  btnAutoFix.addEventListener('click', async () => {
    if (activeMode === 'blok5') {
      const targets = scannedItems.filter(
        (it) => (it.analysis.e146 || it.analysis.e147) && it.analysis.diagnosis === 'ROUNDING' && it.analysis.optA.applicable,
      );
      if (!targets.length) return;
      btnAutoFix.disabled = true;
      btnAutoFix.textContent = 'Memproses...';
      let fixed = 0;
      for (const item of targets) {
        if (await applyBlokVOptA(item)) fixed += 1;
      }
      renderScan();
      summaryEl.textContent = `Selesai: ${fixed} dari ${targets.length} baris pembulatan diperbaiki (H-7). Periksa lalu tekan Simpan.`;
    } else if (activeMode === 'blok3') {
      const targets = scannedItems.filter((it) => it.data.e067);
      if (!targets.length) return;
      btnAutoFix.disabled = true;
      btnAutoFix.textContent = 'Memproses...';
      let fixed = 0;
      for (const item of targets) {
        if (await applyBlok3FixK7(item)) fixed += 1;
      }
      renderScan();
      summaryEl.textContent = `Selesai: ${fixed} dari ${targets.length} baris Blok III diperbaiki (K7). Periksa lalu tekan Simpan.`;
    } else if (activeMode === 'blok6') {
      const targets = scannedItems.filter((it) => it.data.k7LessThanK6);
      if (!targets.length) return;
      btnAutoFix.disabled = true;
      btnAutoFix.textContent = 'Memproses...';
      let fixed = 0;
      for (const item of targets) {
        if (await applyBlok6FixK7(item, 1)) fixed += 1;
      }
      renderScan();
      summaryEl.textContent = `Selesai: ${fixed} dari ${targets.length} baris Blok VI disamakan (K7 = K6). Periksa lalu tekan Simpan.`;
    }
  });

  listEl.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const item = scannedItems.find((it) => it.index === Number(btn.dataset.idx));
    if (!item) return;

    const act = btn.dataset.act;
    if (act === 'goto') {
      highlightElement(item.container);
    } else if (act === 'goto-b3') {
      highlightElement(item.container, item.inputs.firstInvalid || item.inputs.k7);
    } else if (act === 'b3-focus-k4') {
      highlightElement(item.container, item.inputs.k4);
    } else if (act === 'b3-focus-k5') {
      highlightElement(item.container, item.inputs.k5);
    } else if (act === 'b3-k5-eq-k4') {
      btn.disabled = true;
      await setPrimeVueInput(item.inputs.k5, item.data.k4, 'qty');
      renderScan();
    } else if (act === 'b3-sat') {
      btn.disabled = true;
      await setPrimeVueInput(item.inputs.satProd, Number(btn.dataset.val), 'qty');
      renderScan();
    } else if (act === 'b3-focus-status') {
      highlightElement(item.container, item.inputs.statusLahan);
    } else if (act === 'goto-b6') {
      const targetInput = item.data.invalidInputs[0]?.el || item.inputs.k7;
      highlightElement(item.container, targetInput);
    } else if (act === 'goto-gen') {
      highlightElement(item.container, item.input);
    } else if (act === 'optA') {
      btn.disabled = true;
      await applyBlokVOptA(item);
      renderScan();
    } else if (act === 'optB') {
      btn.disabled = true;
      await applyBlokVOptB(item);
      renderScan();
    } else if (act === 'split7') {
      btn.disabled = true;
      await applyBlokVSplit7(item);
      renderScan();
    } else if (act === 'b3-k7') {
      btn.disabled = true;
      await applyBlok3FixK7(item);
      renderScan();
    } else if (act === 'b3-k8') {
      btn.disabled = true;
      await applyBlok3FixK8(item);
      renderScan();
    } else if (act === 'b6-k7-1x') {
      btn.disabled = true;
      await applyBlok6FixK7(item, 1);
      renderScan();
    } else if (act === 'b6-k7-12x') {
      btn.disabled = true;
      await applyBlok6FixK7(item, 12);
      renderScan();
    }
  });

  window.__spdtHelperToggle = () => {
    if (panel.hidden) openPanel();
    else closePanel();
  };

  renderScan();
})();
