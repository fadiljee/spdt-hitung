(() => {
  const HOST_ID = 'spdt-ntp-helper-host';

  // If already injected, just toggle visibility and re-scan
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
    H7_DEVIATION_WARN: 0.50,
  };

  const DAY_LABELS = ['H-1', 'H-2', 'H-3', 'H-4', 'H-5', 'H-6', 'H-7'];
  const QTY_COLS = [5, 7, 9, 11, 13, 15, 17];
  const VAL_COLS = [6, 8, 10, 12, 14, 16, 18];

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
    return neg ? `−${grouped}` : grouped;
  }

  function formatQty(centi, { signed = false, thousandSep = true } = {}) {
    const neg = centi < 0;
    const abs = Math.abs(Math.round(centi));
    const intPart = Math.floor(abs / 100);
    const fracPart = abs % 100;
    const intStr = thousandSep ? formatIntDots(intPart) : String(intPart);
    const fracStr = String(fracPart).padStart(2, '0').replace(/0+$/, '');
    const body = fracStr ? `${intStr},${fracStr}` : intStr;
    if (neg) return `−${body}`;
    if (signed && centi > 0) return `+${body}`;
    return body;
  }

  function formatVal(rp, { signed = false, thousandSep = true } = {}) {
    const neg = rp < 0;
    const abs = Math.abs(Math.round(rp));
    const body = thousandSep ? formatIntDots(abs) : String(abs);
    if (neg) return `−${body}`;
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

    // PrimeVue InputNumber exposes exact unformatted number in aria-valuenow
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

  function analyzeRow(row) {
    const sumQty = sum(row.qty);
    const sumVal = sum(row.val);
    const missingTotalQty = row.totalQty === null;
    const missingTotalVal = row.totalVal === null;
    const diff146 = missingTotalQty ? null : sumQty - row.totalQty;
    const diff147 = missingTotalVal ? null : sumVal - row.totalVal;
    const e146 = !missingTotalQty && diff146 !== 0;
    const e147 = !missingTotalVal && diff147 !== 0;

    // Special case: Total filled, daily all empty => eligible for Generator Bagi Rata 7 Hari
    const canSplit7 = (sumQty === 0 && sumVal === 0) && ((row.totalQty || 0) > 0 || (row.totalVal || 0) > 0);

    // Option A
    const qty7 = missingTotalQty ? null : row.totalQty - sum(row.qty.slice(0, 6));
    const val7 = missingTotalVal ? null : row.totalVal - sum(row.val.slice(0, 6));
    const optAValid = (e146 || e147) && !(e146 && (missingTotalQty || qty7 < 0)) && !(e147 && (missingTotalVal || val7 < 0));

    // Option C: Comma & Price anomalies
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
          commaWarnings.push(`Cek ${DAY_LABELS[item.i]} (K${QTY_COLS[item.i]}): ${formatQty(item.q)} kemungkinan ${formatQty(Math.round(item.q / 10))}`);
        } else if (isNearFactor(r, 0.1, CONFIG.COMMA_RATIO_TOLERANCE)) {
          commaWarnings.push(`Cek ${DAY_LABELS[item.i]} (K${QTY_COLS[item.i]}): ${formatQty(item.q)} kemungkinan ${formatQty(Math.round(item.q * 10))}`);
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
        priceWarnings.push(`Beda harga satuan: Rp ${formatVal(Math.round(minP))} vs Rp ${formatVal(Math.round(maxP))}/satuan`);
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

  // --- PrimeVue DOM Scanner & Writer ---
  function findBlokVRows() {
    const selector = 'input.p-inputnumber-input:not(:disabled), input[role="spinbutton"]:not(:disabled)';
    const rows = [];
    const seenContainers = new Set();

    // Strategy 1: Standard <tr> rows
    document.querySelectorAll('tr').forEach((tr) => {
      const inputs = Array.from(tr.querySelectorAll(selector));
      if (inputs.length >= 16) {
        seenContainers.add(tr);
        rows.push({ container: tr, inputs: inputs.slice(0, 16) });
      }
    });

    // Strategy 2: Fallback for div/grid-based rows
    if (rows.length === 0) {
      const allInputs = Array.from(document.querySelectorAll(selector));
      for (const inp of allInputs) {
        let parent = inp.parentElement;
        while (parent && parent !== document.body) {
          const count = parent.querySelectorAll(selector).length;
          if (count >= 16 && count <= 20) {
            if (!seenContainers.has(parent)) {
              seenContainers.add(parent);
              const inputs = Array.from(parent.querySelectorAll(selector)).slice(0, 16);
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
      // Extract commodity & unit labels from PrimeVue select/dropdown elements in the row
      const labels = Array.from(
        r.container.querySelectorAll('.p-select-label, .p-dropdown-label, [role="combobox"]'),
      )
        .map((el) => (el.textContent || '').trim())
        .filter(Boolean);

      const commodity = labels[0] || `Baris #${idx + 1}`;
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
        index: idx,
        container: r.container,
        inputs: r.inputs,
        commodity,
        unit,
        rowData,
        analysis: analyzeRow(rowData),
      };
    });
  }

  const nativeValueSetter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    'value',
  ).set;

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function setPrimeVueInput(el, numericValue, type) {
    const formatted = type === 'qty'
      ? formatQty(numericValue, { thousandSep: false }).replace('−', '-')
      : formatVal(numericValue, { thousandSep: false }).replace('−', '-');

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

    // Brief visual highlight on the modified SPDT cell
    const prevOutline = el.style.outline;
    el.style.outline = '3px solid #22c55e';
    setTimeout(() => { el.style.outline = prevOutline; }, 1600);

    await sleep(60);
    const verify = readInputNumber(el, type);
    return verify.value === numericValue;
  }

  async function applyOptionA(item) {
    const { analysis, inputs } = item;
    if (!analysis.optA.applicable) return false;
    let ok = true;
    if (analysis.e146) {
      ok = (await setPrimeVueInput(inputs[12], analysis.optA.qty7, 'qty')) && ok;
    }
    if (analysis.e147) {
      ok = (await setPrimeVueInput(inputs[13], analysis.optA.val7, 'val')) && ok;
    }
    return ok;
  }

  async function applyOptionB(item) {
    const { analysis, inputs } = item;
    let ok = true;
    if (analysis.e146) {
      ok = (await setPrimeVueInput(inputs[14], analysis.optB.totalQty, 'qty')) && ok;
    }
    if (analysis.e147) {
      ok = (await setPrimeVueInput(inputs[15], analysis.optB.totalVal, 'val')) && ok;
    }
    return ok;
  }

  async function applySplit7(item) {
    const { rowData, inputs } = item;
    const qDays = split7Qty(rowData.totalQty || 0);
    const vDays = split7Val(rowData.totalVal || 0);
    for (let d = 0; d < 7; d += 1) {
      if ((rowData.totalQty || 0) > 0) {
        await setPrimeVueInput(inputs[d * 2], qDays[d], 'qty');
      }
      if ((rowData.totalVal || 0) > 0) {
        await setPrimeVueInput(inputs[d * 2 + 1], vDays[d], 'val');
      }
    }
  }

  function highlightRow(container) {
    container.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const prevOutline = container.style.outline;
    container.style.outline = '3px solid #3b82f6';
    setTimeout(() => { container.style.outline = prevOutline; }, 1800);
  }

  // --- Shadow DOM Floating Panel UI ---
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
      :host { all: initial; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #e8edf3; }
      * { box-sizing: border-box; }
      .fab {
        display: inline-flex; align-items: center; gap: 8px;
        background: #1456b8; color: #fff; border: none; border-radius: 999px;
        padding: 10px 16px; font-size: 13px; font-weight: 700; cursor: pointer;
        box-shadow: 0 6px 20px rgba(0,0,0,0.35);
      }
      .fab:hover { background: #1d66d4; }
      .panel {
        width: 410px; max-width: calc(100vw - 24px); max-height: calc(100vh - 80px);
        background: #18202c; border: 1px solid #334155; border-radius: 12px;
        box-shadow: 0 14px 36px rgba(0,0,0,0.5); display: flex; flex-direction: column; overflow: hidden;
      }
      .panel[hidden] { display: none; }
      .hdr {
        display: flex; align-items: center; justify-content: space-between;
        padding: 12px 14px; background: #0f172a; border-bottom: 1px solid #334155;
      }
      .hdr h2 { margin: 0; font-size: 14px; font-weight: 700; color: #f8fafc; }
      .hdr-sub { font-size: 11px; color: #94a3b8; }
      .icon-btn {
        background: transparent; border: 1px solid #334155; color: #cbd5e1;
        border-radius: 6px; padding: 4px 9px; cursor: pointer; font-size: 12px;
      }
      .icon-btn:hover { background: #1e293b; color: #fff; }
      .toolbar {
        display: flex; flex-wrap: wrap; gap: 8px; padding: 10px 14px;
        background: #1e293b; border-bottom: 1px solid #334155;
      }
      .btn {
        border: none; border-radius: 7px; padding: 7px 11px; font-size: 12px;
        font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; gap: 5px;
      }
      .btn-primary { background: #2563eb; color: #fff; }
      .btn-primary:hover { background: #1d4ed8; }
      .btn-ok { background: #16a34a; color: #fff; }
      .btn-ok:hover { background: #15803d; }
      .btn-ok:disabled { background: #334155; color: #64748b; cursor: not-allowed; }
      .btn-h7 { background: #1d4ed8; color: #fff; }
      .btn-total { background: #c2410c; color: #fff; }
      .btn-ghost { background: #0f172a; color: #cbd5e1; border: 1px solid #334155; }
      .summary {
        padding: 8px 14px; font-size: 12px; color: #cbd5e1; background: #131b26;
        border-bottom: 1px solid #263244;
      }
      .body {
        padding: 12px 14px; overflow-y: auto; display: flex; flex-direction: column; gap: 10px;
      }
      .empty { font-size: 12.5px; color: #94a3b8; text-align: center; padding: 18px 8px; }
      .card {
        background: #0f172a; border: 1px solid #334155; border-radius: 8px; padding: 10px 12px;
        display: flex; flex-direction: column; gap: 7px;
      }
      .card.is-comma { border-color: #eab308; }
      .card-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
      .name { font-size: 13px; font-weight: 700; color: #f8fafc; }
      .unit { font-size: 11px; color: #94a3b8; font-weight: 400; }
      .badges { display: flex; flex-wrap: wrap; gap: 6px; font-size: 11px; font-family: ui-monospace, monospace; }
      .b-err { background: #450a0a; color: #fca5a5; border: 1px solid #dc2626; padding: 2px 6px; border-radius: 4px; }
      .b-rec { background: #172554; color: #93c5fd; border: 1px solid #2563eb; padding: 2px 6px; border-radius: 4px; }
      .b-warn { background: #422006; color: #fde047; border: 1px solid #ca8a04; padding: 4px 7px; border-radius: 5px; font-size: 11.5px; }
      .b-split { background: #052e16; color: #86efac; border: 1px solid #16a34a; padding: 2px 6px; border-radius: 4px; }
      .actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 2px; }
      .footer {
        padding: 8px 14px; font-size: 11px; color: #94a3b8; background: #0f172a;
        border-top: 1px solid #334155;
      }
    </style>
    <div id="panel" class="panel">
      <div class="hdr">
        <div>
          <h2>⚡ SPDT Blok V Auto-Balancer</h2>
          <div class="hdr-sub">Deteksi &amp; perbaiki Kode 146 / 147 langsung di halaman</div>
        </div>
        <button id="btnClose" class="icon-btn" title="Tutup">✕</button>
      </div>
      <div class="toolbar">
        <button id="btnScan" class="btn btn-primary">🔍 Scan Blok V</button>
        <button id="btnAutoFix" class="btn btn-ok" disabled>⚡ Auto-Fix Pembulatan (0)</button>
      </div>
      <div id="summary" class="summary">Klik "Scan Blok V" saat berada di tab Blok V.</div>
      <div id="body" class="body"></div>
      <div class="footer">Catatan: Bot tidak menekan Simpan otomatis. Cek kembali lalu klik tombol Simpan di SPDT NTP.</div>
    </div>
    <button id="fab" class="fab" hidden>⚡ SPDT Helper</button>
  `;

  const panel = shadow.getElementById('panel');
  const fab = shadow.getElementById('fab');
  const btnClose = shadow.getElementById('btnClose');
  const btnScan = shadow.getElementById('btnScan');
  const btnAutoFix = shadow.getElementById('btnAutoFix');
  const summaryEl = shadow.getElementById('summary');
  const bodyEl = shadow.getElementById('body');

  let scannedItems = [];

  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function renderScan() {
    scannedItems = findBlokVRows();
    if (scannedItems.length === 0) {
      summaryEl.textContent = 'Tidak ditemukan baris input Blok V (K5–K20) di tampilan saat ini.';
      btnAutoFix.disabled = true;
      btnAutoFix.textContent = '⚡ Auto-Fix Pembulatan (0)';
      bodyEl.innerHTML = '<div class="empty">Pastikan Anda sudah membuka <strong>tab Blok V</strong> pada kuesioner SPDT26-K lalu klik <strong>Scan Blok V</strong>.</div>';
      return;
    }

    const errored = scannedItems.filter((it) => it.analysis.e146 || it.analysis.e147);
    const autoFixable = errored.filter((it) => it.analysis.diagnosis === 'ROUNDING' && it.analysis.optA.applicable);
    const splittable = scannedItems.filter((it) => it.analysis.canSplit7);

    summaryEl.textContent = `${scannedItems.length} komoditas dipindai • ${errored.length} error (146/147) • ${autoFixable.length} siap auto-fix pembulatan`;
    btnAutoFix.disabled = autoFixable.length === 0;
    btnAutoFix.textContent = `⚡ Auto-Fix Pembulatan (${autoFixable.length})`;

    if (errored.length === 0 && splittable.length === 0) {
      bodyEl.innerHTML = '<div class="empty" style="color:#86efac;">✓ Semua baris Blok V yang terlihat sudah <strong>VALID (0 error 146 &amp; 147)</strong>!</div>';
      return;
    }

    const cards = [];

    for (const item of errored) {
      const a = item.analysis;
      const errCode = a.e146 && a.e147 ? '146 & 147' : (a.e146 ? '146' : '147');
      const diffs = [];
      if (a.e146) diffs.push(`146: ${formatQty(a.diff146, { signed: true })}`);
      if (a.e147) diffs.push(`147: ${formatVal(a.diff147, { signed: true })}`);

      const optALabel = [];
      if (a.e146) optALabel.push(`K17→${formatQty(a.optA.qty7)}`);
      if (a.e147) optALabel.push(`K18→${formatVal(a.optA.val7)}`);

      const optBLabel = [];
      if (a.e146) optBLabel.push(`K19→${formatQty(a.optB.totalQty)}`);
      if (a.e147) optBLabel.push(`K20→${formatVal(a.optB.totalVal)}`);

      const warnHtml = [...a.commaWarnings, ...a.priceWarnings]
        .map((w) => `<div class="b-warn">⚠ ${escapeHtml(w)}</div>`)
        .join('');

      cards.push(`
        <div class="card ${a.diagnosis === 'COMMA_SUSPECT' ? 'is-comma' : ''}">
          <div class="card-top">
            <div class="name">${escapeHtml(item.commodity)} <span class="unit">${escapeHtml(item.unit)}</span></div>
            <button class="icon-btn" data-act="goto" data-idx="${item.index}">Lihat</button>
          </div>
          <div class="badges">
            <span class="b-err">ERROR ${errCode} (${diffs.join(' | ')})</span>
            ${a.diagnosis === 'ROUNDING' ? '<span class="b-rec">Pembulatan → Opsi A</span>' : ''}
            ${a.diagnosis === 'PRICE_DIFF' ? '<span class="b-rec">Beda Harga → Opsi B</span>' : ''}
          </div>
          ${warnHtml}
          <div class="actions">
            ${a.optA.applicable ? `<button class="btn btn-h7" data-act="optA" data-idx="${item.index}">Opsi A H-7 (${optALabel.join(', ')})</button>` : ''}
            <button class="btn btn-total" data-act="optB" data-idx="${item.index}">Opsi B Total (${optBLabel.join(', ')})</button>
          </div>
        </div>
      `);
    }

    for (const item of splittable) {
      cards.push(`
        <div class="card">
          <div class="card-top">
            <div class="name">${escapeHtml(item.commodity)} <span class="unit">${escapeHtml(item.unit)}</span></div>
            <button class="icon-btn" data-act="goto" data-idx="${item.index}">Lihat</button>
          </div>
          <div class="badges"><span class="b-split">Harian kosong, Total terisi → Siap Bagi Rata 7 Hari</span></div>
          <div class="actions">
            <button class="btn btn-ok" data-act="split7" data-idx="${item.index}">Bagi Rata ke H-1..H-7</button>
          </div>
        </div>
      `);
    }

    bodyEl.innerHTML = cards.join('');
  }

  btnClose.addEventListener('click', () => {
    panel.hidden = true;
    fab.hidden = false;
  });

  fab.addEventListener('click', () => {
    panel.hidden = false;
    fab.hidden = true;
    renderScan();
  });

  btnScan.addEventListener('click', renderScan);

  btnAutoFix.addEventListener('click', async () => {
    const targets = scannedItems.filter(
      (it) => (it.analysis.e146 || it.analysis.e147) && it.analysis.diagnosis === 'ROUNDING' && it.analysis.optA.applicable,
    );
    if (!targets.length) return;
    btnAutoFix.disabled = true;
    btnAutoFix.textContent = 'Memproses...';
    let fixed = 0;
    for (const item of targets) {
      const ok = await applyOptionA(item);
      if (ok) fixed += 1;
    }
    renderScan();
    summaryEl.textContent = `✓ Selesai! ${fixed}/${targets.length} baris pembulatan diperbaiki (Opsi A). Cek lalu klik Simpan di SPDT.`;
  });

  bodyEl.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const item = scannedItems.find((it) => it.index === Number(btn.dataset.idx));
    if (!item) return;

    const act = btn.dataset.act;
    if (act === 'goto') {
      highlightRow(item.container);
    } else if (act === 'optA') {
      btn.disabled = true;
      await applyOptionA(item);
      renderScan();
    } else if (act === 'optB') {
      btn.disabled = true;
      await applyOptionB(item);
      renderScan();
    } else if (act === 'split7') {
      btn.disabled = true;
      await applySplit7(item);
      renderScan();
    }
  });

  window.__spdtHelperToggle = () => {
    const isHidden = panel.hidden;
    panel.hidden = !isHidden;
    fab.hidden = isHidden;
    if (!panel.hidden) renderScan();
  };

  renderScan();
})();
