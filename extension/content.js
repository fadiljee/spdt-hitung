(() => {
  const HOST_ID = 'spdt-ntp-helper-host';

  // If already injected, toggle visibility and re-scan
  if (window.__spdtHelperToggle) {
    window.__spdtHelperToggle();
    return;
  }

  // --- Core Config & Math (synced with js/core/) ---
  const CONFIG = {
    QTY_SCALE: 100,
    VAL_ROUND_STEP: 100,
    ROUNDING_DIFF_RATIO: 0.05,
    COMMA_RATIO_TOLERANCE: 0.15,
    PRICE_RATIO_MAX: 1.25,
  };

  const DAY_LABELS = ['H-1', 'H-2', 'H-3', 'H-4', 'H-5', 'H-6', 'H-7'];
  const QTY_COLS = [5, 7, 9, 11, 13, 15, 17];
  const MONTH_RE = /^(Januari|Februari|Maret|April|Mei|Juni|Juli|Agustus|September|Oktober|November|Desember)\s+\d{4}$/i;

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

  function formatQty(centi, { signed = false, thousandSep = true } = {}) {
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

  function formatVal(rp, { signed = false, thousandSep = true } = {}) {
    const neg = rp < 0;
    const abs = Math.abs(Math.round(rp));
    const body = thousandSep ? formatIntDots(abs) : String(abs);
    if (neg) return `-${body}`;
    if (signed && rp > 0) return `+${body}`;
    return body;
  }

  function parseDecimalToCenti(str) {
    const cleaned = String(str).trim().replace(/[^\d.,-]/g, '');
    if (!cleaned) return 0;
    let normalized = cleaned;
    if (cleaned.includes(',') && cleaned.includes('.')) {
      normalized = cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')
        ? cleaned.replace(/\./g, '').replace(',', '.')
        : cleaned.replace(/,/g, '');
    } else if (cleaned.includes(',')) {
      normalized = cleaned.replace(',', '.');
    } else if (cleaned.includes('.')) {
      const parts = cleaned.split('.');
      if (parts.length > 2) {
        normalized = cleaned.replace(/\./g, '');
      }
    }
    const [intDigits, fracDigits = ''] = normalized.split('.');
    const intVal = Number(intDigits || '0');
    const padded = (fracDigits + '00').slice(0, 2);
    const roundUp = fracDigits.length > 2 && fracDigits[2] >= '5' ? 1 : 0;
    return intVal * 100 + Number(padded) + roundUp;
  }

  function parseRupiah(str) {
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
    return roundHalfUp(Number(normalized) || 0);
  }

  function readInputNumber(el, type) {
    const rawVal = (el.value || '').trim();
    if (rawVal === '') return { empty: true, value: 0 };

    const ariaNow = el.getAttribute('aria-valuenow');
    if (ariaNow !== null && ariaNow.trim() !== '' && !Number.isNaN(Number(ariaNow))) {
      if (type === 'qty') {
        return { empty: false, value: parseDecimalToCenti(ariaNow) };
      }
      return { empty: false, value: roundHalfUp(Number(ariaNow)) };
    }

    return {
      empty: false,
      value: type === 'qty' ? parseDecimalToCenti(rawVal) : parseRupiah(rawVal),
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

  function split7Val(totalRp) {
    const total = Math.max(0, Math.round(totalRp));
    if (total === 0) return [0, 0, 0, 0, 0, 0, 0];
    if (total < 7) {
      const days = [0, 0, 0, 0, 0, 0, 0];
      for (let i = 0; i < total; i += 1) days[i] = 1;
      return days;
    }
    if (total < 700) {
      let base = roundHalfUp(total / 7);
      let last = total - 6 * base;
      while (last <= 0 && base > 1) {
        base -= 1;
        last = total - 6 * base;
      }
      return [base, base, base, base, base, base, last];
    }
    const step = CONFIG.VAL_ROUND_STEP;
    let base = roundHalfUp(total / 7 / step) * step;
    let last = total - 6 * base;
    while (last <= 0 && base >= step) {
      base -= step;
      last = total - 6 * base;
    }
    return [base, base, base, base, base, base, last];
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

  // --- Blok V Analysis (Kode 146 & 147) ---
  function analyzeBlokVRow(row) {
    const sumQty = sum(row.qty);
    const sumVal = sum(row.val);
    const missingTotalQty = row.totalQty === null;
    const missingTotalVal = row.totalVal === null;
    const diff146 = missingTotalQty ? null : sumQty - row.totalQty;
    const diff147 = missingTotalVal ? null : sumVal - row.totalVal;
    const e146 = !missingTotalQty && diff146 !== 0;
    const e147 = !missingTotalVal && diff147 !== 0;

    const canSplit7 = (sumQty === 0 && sumVal === 0) && ((row.totalQty || 0) > 0 || (row.totalVal || 0) > 0);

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
        prices.push({ i, p: row.val[i] / (row.qty[i] / 100) });
      }
    }

    if (posQty.length >= 3) {
      for (const item of posQty) {
        const med = median(posQty.filter((d) => d.i !== item.i).map((d) => d.q));
        if (med <= 0) continue;
        const r = item.q / med;
        if (isNearFactor(r, 10, CONFIG.COMMA_RATIO_TOLERANCE)) {
          commaWarnings.push(`Periksa ${DAY_LABELS[item.i]} (K${QTY_COLS[item.i]}): ${formatQty(item.q)} kemungkinan ${formatQty(Math.round(item.q / 10))}`);
        } else if (isNearFactor(r, 0.1, CONFIG.COMMA_RATIO_TOLERANCE)) {
          commaWarnings.push(`Periksa ${DAY_LABELS[item.i]} (K${QTY_COLS[item.i]}): ${formatQty(item.q)} kemungkinan ${formatQty(Math.round(item.q * 10))}`);
        }
      }
    }

    let priceRatio = 1;
    if (prices.length >= 2) {
      const vals = prices.map((d) => d.p);
      const minP = Math.min(...vals);
      const maxP = Math.max(...vals);
      priceRatio = minP > 0 ? maxP / minP : 1;
      if (priceRatio > 1.05) {
        priceWarnings.push(`Beda harga satuan antarhari: Rp ${formatVal(Math.round(minP))} dan Rp ${formatVal(Math.round(maxP))}`);
      }
    }

    let diagnosis = 'UNKNOWN';
    let recommended = null;

    if (!e146 && !e147) {
      diagnosis = 'VALID';
    } else if (commaWarnings.length > 0) {
      diagnosis = 'COMMA_SUSPECT';
    } else {
      const qty5 = !e146 || (row.totalQty > 0 && Math.abs(diff146) / row.totalQty <= CONFIG.ROUNDING_DIFF_RATIO);
      const val5 = !e147 || (row.totalVal > 0 && Math.abs(diff147) / row.totalVal <= CONFIG.ROUNDING_DIFF_RATIO);
      const qtyUni = !e146 || isUniformSixDays(row.qty.slice(0, 6));
      const valUni = !e147 || isUniformSixDays(row.val.slice(0, 6));

      if (qty5 && val5 && qtyUni && valUni && optAValid) {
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
      diagnosis,
      recommended,
      optA: { applicable: optAValid, qty7, val7 },
      optB: { totalQty: sumQty, totalVal: sumVal },
      commaWarnings,
      priceWarnings,
    };
  }

  // --- PrimeVue DOM Scanners ---
  const INPUT_SELECTOR = 'input.p-inputnumber-input:not(:disabled), input[role="spinbutton"]:not(:disabled)';

  function findBlokVRows() {
    const rows = [];
    const seenContainers = new Set();

    document.querySelectorAll('tr').forEach((tr) => {
      const inputs = Array.from(tr.querySelectorAll(INPUT_SELECTOR));
      if (inputs.length >= 16) {
        seenContainers.add(tr);
        rows.push({ container: tr, inputs: inputs.slice(0, 16) });
      }
    });

    if (rows.length === 0) {
      const allInputs = Array.from(document.querySelectorAll(INPUT_SELECTOR));
      for (const inp of allInputs) {
        let parent = inp.parentElement;
        while (parent && parent !== document.body) {
          const count = parent.querySelectorAll(INPUT_SELECTOR).length;
          if (count >= 16 && count <= 20) {
            if (!seenContainers.has(parent)) {
              seenContainers.add(parent);
              const inputs = Array.from(parent.querySelectorAll(INPUT_SELECTOR)).slice(0, 16);
              rows.push({ container: parent, inputs });
            }
            break;
          }
          if (count > 20) break;
          parent = parent.parentElement;
        }
      }
    }

    return rows.map((r, idx) => {
      const labels = Array.from(
        r.container.querySelectorAll('.p-select-label, .p-dropdown-label, [role="combobox"]'),
      )
        .map((el) => (el.textContent || '').trim())
        .filter(Boolean);

      const commodity = labels[0] || `Baris ${idx + 1}`;
      const unit = labels[1] || '';

      const qty = [];
      const val = [];
      for (let d = 0; d < 7; d += 1) {
        qty.push(readInputNumber(r.inputs[d * 2], 'qty').value);
        val.push(readInputNumber(r.inputs[d * 2 + 1], 'val').value);
      }
      const tQty = readInputNumber(r.inputs[14], 'qty');
      const tVal = readInputNumber(r.inputs[15], 'val');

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
        analysis: analyzeBlokVRow(rowData),
      };
    });
  }

  function findBlokIIIRows() {
    const rows = [];
    let currentCommodity = 'Komoditas';

    const allTrs = Array.from(document.querySelectorAll('tr'));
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

      const afterInputs = Array.from(tr.querySelectorAll(INPUT_SELECTOR)).filter(
        (inp) => Boolean(periodeCell.compareDocumentPosition(inp) & Node.DOCUMENT_POSITION_FOLLOWING),
      );
      if (afterInputs.length < 5) continue;

      const k7Input = afterInputs[0];
      const k8Input = afterInputs[1];
      const k10Input = afterInputs[3];
      const k11Input = afterInputs[4];

      const k7 = readInputNumber(k7Input, 'qty').value;
      const k8 = readInputNumber(k8Input, 'qty').value;
      const k10 = readInputNumber(k10Input, 'qty').value;
      const k11 = readInputNumber(k11Input, 'qty').value;

      const sumUse = k8 + k10 + k11;
      const diff067 = k7 - sumUse;
      const e067 = diff067 !== 0;
      const k8ForK7 = k7 - k10 - k11;

      rows.push({
        kind: 'blok3',
        index: rows.length,
        container: tr,
        commodity: currentCommodity,
        periode: periodeText,
        inputs: { k7: k7Input, k8: k8Input, k10: k10Input, k11: k11Input },
        data: { k7, k8, k10, k11, sumUse, diff067, e067, k8ForK7 },
      });
    }

    return rows;
  }

  // --- PrimeVue Writer ---
  const nativeValueSetter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    'value',
  ).set;

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function setPrimeVueInput(el, numericValue, type) {
    const formatted = type === 'qty'
      ? formatQty(numericValue, { thousandSep: false })
      : formatVal(numericValue, { thousandSep: false });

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
    const verify = readInputNumber(el, type);
    return verify.value === numericValue;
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
    const vDays = split7Val(rowData.totalVal || 0);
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

  function highlightRow(container) {
    container.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const prevOutline = container.style.outline;
    container.style.outline = '2px solid #10b981';
    setTimeout(() => { container.style.outline = prevOutline; }, 1600);
  }

  // Detect whether SPDT NTP page is currently in dark mode
  function detectPageDark() {
    const root = document.documentElement;
    if (root.classList.contains('dark') || root.classList.contains('p-dark') || root.classList.contains('app-dark')) {
      return true;
    }
    const bg = getComputedStyle(document.body).backgroundColor;
    const match = bg && bg.match(/\d+/g);
    if (match && match.length >= 3) {
      const [r, g, b] = match.map(Number);
      const lum = (0.299 * r + 0.587 * g + 0.114 * b);
      return lum < 128;
    }
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  }

  // --- Shadow DOM Panel UI (matches SPDT NTP neutral zinc + emerald palette) ---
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

      button {
        font-family: inherit;
        cursor: pointer;
      }

      button:disabled {
        cursor: not-allowed;
      }

      button:focus-visible {
        outline: 2px solid var(--focus);
        outline-offset: 2px;
      }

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

      .launcher:hover {
        background: var(--surface);
        border-color: var(--accent);
      }

      .launcher[hidden],
      .panel[hidden] {
        display: none;
      }

      .panel {
        width: 400px;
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

      .title {
        margin: 0;
        font-size: 14px;
        font-weight: 700;
        color: var(--text);
      }

      .context {
        margin-top: 2px;
        font-size: 12px;
        color: var(--muted);
      }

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

      .btn-close:hover {
        color: var(--text);
        background: var(--surface);
      }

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

      .btn:hover:not(:disabled) {
        background: var(--surface);
      }

      .btn-primary {
        background: var(--accent);
        border-color: var(--accent);
        color: var(--accent-text);
      }

      .btn-primary:hover:not(:disabled) {
        background: var(--accent-hover);
        border-color: var(--accent-hover);
      }

      .btn-primary:disabled {
        background: var(--surface);
        border-color: var(--border);
        color: var(--muted);
        opacity: 0.7;
      }

      .btn-sm {
        min-height: 30px;
        padding: 4px 10px;
        font-size: 12px;
        font-weight: 500;
      }

      .btn-link {
        background: transparent;
        border: none;
        padding: 4px 6px;
        font-size: 12px;
        font-weight: 600;
        color: var(--muted);
        min-height: 28px;
      }

      .btn-link:hover {
        color: var(--text);
        text-decoration: underline;
      }

      .summary {
        padding: 8px 14px;
        font-size: 12px;
        color: var(--muted);
        border-bottom: 1px solid var(--border-subtle);
        font-variant-numeric: tabular-nums;
      }

      .list {
        overflow-y: auto;
        display: flex;
        flex-direction: column;
      }

      .empty {
        padding: 20px 14px;
        font-size: 12.5px;
        color: var(--muted);
      }

      .empty.ok {
        color: var(--accent);
        font-weight: 600;
      }

      .row {
        padding: 11px 14px;
        border-bottom: 1px solid var(--border-subtle);
        display: flex;
        flex-direction: column;
        gap: 6px;
      }

      .row:last-child {
        border-bottom: none;
      }

      .row-head {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        gap: 8px;
      }

      .row-name {
        font-size: 13px;
        font-weight: 600;
        color: var(--text);
      }

      .row-meta {
        font-size: 12px;
        font-weight: 400;
        color: var(--muted);
      }

      .trace {
        font-family: ui-monospace, "Cascadia Mono", Consolas, monospace;
        font-variant-numeric: tabular-nums;
        font-size: 11.5px;
        color: var(--err);
        background: var(--err-bg);
        padding: 4px 8px;
        border-radius: 4px;
      }

      .trace-info {
        color: var(--muted);
        background: var(--surface);
      }

      .warn {
        font-size: 12px;
        color: var(--warn);
        background: var(--warn-bg);
        padding: 5px 8px;
        border-radius: 4px;
      }

      .actions {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-top: 2px;
      }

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
            <div id="context" class="context">Blok III Produksi dan Blok V Konsumsi</div>
          </div>
          <button id="btnClose" type="button" class="btn-close" aria-label="Tutup panel">Tutup</button>
        </div>

        <div class="toolbar">
          <button id="btnScan" type="button" class="btn">Pindai Halaman</button>
          <button id="btnAutoFix" type="button" class="btn btn-primary" disabled>Perbaiki Semua (0)</button>
        </div>

        <div id="summary" class="summary">Buka tab Blok III atau Blok V lalu tekan Pindai Halaman.</div>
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

  let activeMode = null; // 'blok5' | 'blok3' | null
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
    const blok3 = blok5.length === 0 ? findBlokIIIRows() : [];

    if (blok5.length > 0) {
      activeMode = 'blok5';
      scannedItems = blok5;
      contextEl.textContent = 'Blok V: Konsumsi (Kode 146 dan 147)';
      renderBlokV(blok5);
      return;
    }

    if (blok3.length > 0) {
      activeMode = 'blok3';
      scannedItems = blok3;
      contextEl.textContent = 'Blok III: Produksi (Kode 067)';
      renderBlokIII(blok3);
      return;
    }

    activeMode = null;
    scannedItems = [];
    contextEl.textContent = 'Blok III Produksi dan Blok V Konsumsi';
    summaryEl.textContent = 'Tabel Blok III atau Blok V belum ditemukan di tampilan saat ini.';
    btnAutoFix.disabled = true;
    btnAutoFix.textContent = 'Perbaiki Semua (0)';
    listEl.innerHTML = '<div class="empty">Buka tab Blok III (Produksi) atau Blok V (Konsumsi), lalu tekan Pindai Halaman.</div>';
  }

  function renderBlokIII(items) {
    const errored = items.filter((it) => it.data.e067);
    summaryEl.textContent = `${items.length} baris bulanan dipindai, ${errored.length} error Kode 067.`;
    btnAutoFix.disabled = errored.length === 0;
    btnAutoFix.textContent = `Perbaiki K7 Semua (${errored.length})`;

    if (errored.length === 0) {
      listEl.innerHTML = '<div class="empty ok">Semua baris Blok III yang terlihat sudah valid (0 error Kode 067).</div>';
      return;
    }

    listEl.innerHTML = errored.map((item) => {
      const d = item.data;
      const fixK8Btn = d.k8ForK7 >= 0
        ? `<button type="button" class="btn btn-sm" data-act="b3-k8" data-idx="${item.index}">Ubah K8 jadi ${formatQty(d.k8ForK7)}</button>`
        : '';

      return `
        <div class="row">
          <div class="row-head">
            <div class="row-name">${escapeHtml(item.commodity)} <span class="row-meta">(${escapeHtml(item.periode)})</span></div>
            <button type="button" class="btn-link" data-act="goto" data-idx="${item.index}">Lihat</button>
          </div>
          <div class="trace">Kode 067 | K7: ${formatQty(d.k7)}, K8+K10+K11: ${formatQty(d.sumUse)}, selisih: ${formatQty(d.diff067, { signed: true })}</div>
          <div class="actions">
            <button type="button" class="btn btn-sm btn-primary" data-act="b3-k7" data-idx="${item.index}">Ubah K7 jadi ${formatQty(d.sumUse)}</button>
            ${fixK8Btn}
          </div>
        </div>
      `;
    }).join('');
  }

  function renderBlokV(items) {
    const errored = items.filter((it) => it.analysis.e146 || it.analysis.e147);
    const autoFixable = errored.filter((it) => it.analysis.diagnosis === 'ROUNDING' && it.analysis.optA.applicable);
    const splittable = items.filter((it) => it.analysis.canSplit7);

    summaryEl.textContent = `${items.length} komoditas dipindai, ${errored.length} error, ${autoFixable.length} pembulatan siap diperbaiki.`;
    btnAutoFix.disabled = autoFixable.length === 0;
    btnAutoFix.textContent = `Perbaiki Pembulatan (${autoFixable.length})`;

    if (errored.length === 0 && splittable.length === 0) {
      listEl.innerHTML = '<div class="empty ok">Semua baris Blok V yang terlihat sudah valid (0 error Kode 146 dan 147).</div>';
      return;
    }

    const rowsHtml = [];
    for (const item of errored) {
      const a = item.analysis;
      const errCode = a.e146 && a.e147 ? 'Kode 146 dan 147' : (a.e146 ? 'Kode 146' : 'Kode 147');
      const diffs = [];
      if (a.e146) diffs.push(`146: ${formatQty(a.diff146, { signed: true })}`);
      if (a.e147) diffs.push(`147: ${formatVal(a.diff147, { signed: true })}`);

      const optALabel = [];
      if (a.e146) optALabel.push(`K17: ${formatQty(a.optA.qty7)}`);
      if (a.e147) optALabel.push(`K18: ${formatVal(a.optA.val7)}`);

      const optBLabel = [];
      if (a.e146) optBLabel.push(`K19: ${formatQty(a.optB.totalQty)}`);
      if (a.e147) optBLabel.push(`K20: ${formatVal(a.optB.totalVal)}`);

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

  function closePanel() {
    panel.hidden = true;
    launcher.hidden = false;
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
    }
  });

  listEl.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const item = scannedItems.find((it) => it.index === Number(btn.dataset.idx));
    if (!item) return;

    const act = btn.dataset.act;
    if (act === 'goto') {
      highlightRow(item.container);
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
    }
  });

  window.__spdtHelperToggle = () => {
    if (panel.hidden) openPanel();
    else closePanel();
  };

  renderScan();
})();
