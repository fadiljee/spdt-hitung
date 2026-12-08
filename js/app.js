import { DAY_COLUMNS, TOTAL_COLUMNS } from './core/config.js';
import {
  parseQty,
  parseVal,
  formatQty,
  formatVal,
  formatCopyQty,
  formatCopyVal,
} from './core/parse.js';
import { split7Qty, split7Val } from './core/balance.js';
import { analyzeRow } from './core/diagnose.js';

// --- App State ---
const state = {
  mode: 'mode1',
  tabOrder: 'col', // 'col' (K5->K20) | 'row' (Qty row then Val row)
  copyDecimal: ',',
  copyThousandSep: false,
  ambiguousOverrides: new Map(), // cellKey -> 'decimal' | 'thousand'
  lastAnalysis: null,
};

// --- DOM References ---
const tabMode1 = document.getElementById('tab-mode1');
const tabMode2 = document.getElementById('tab-mode2');
const panelMode1 = document.getElementById('panel-mode1');
const panelMode2 = document.getElementById('panel-mode2');
const btnReset = document.getElementById('btnReset');
const commodityInput = document.getElementById('commodityInput');
const mode1Grid = document.getElementById('mode1Grid');
const mode1Results = document.getElementById('mode1Results');
const emptyNote = document.getElementById('emptyNote');
const ambiguityBar = document.getElementById('ambiguityBar');

const genTotalQtyInput = document.getElementById('genTotalQty');
const genTotalValInput = document.getElementById('genTotalVal');
const genTotalQtyErr = document.getElementById('genTotalQtyErr');
const genTotalValErr = document.getElementById('genTotalValErr');
const mode2Results = document.getElementById('mode2Results');

const srAnnouncer = document.getElementById('srAnnouncer');
const copyFallbackToast = document.getElementById('copyFallbackToast');

const qtyInputs = []; // indices 0..6 = H-1..H-7, index 7 = Total (K19)
const valInputs = []; // indices 0..6 = H-1..H-7, index 7 = Total (K20)

// --- Helpers ---
function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function announce(text) {
  srAnnouncer.textContent = '';
  requestAnimationFrame(() => {
    srAnnouncer.textContent = text;
  });
}

let toastTimer;
function showToast(msg) {
  clearTimeout(toastTimer);
  copyFallbackToast.textContent = msg;
  copyFallbackToast.hidden = false;
  toastTimer = setTimeout(() => {
    copyFallbackToast.hidden = true;
  }, 2200);
}

async function copyText(text, triggerBtn) {
  let ok = false;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      ok = false;
    }
  }

  if (!ok) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    document.body.removeChild(ta);
  }

  if (ok) {
    announce(`Tersalin: ${text}`);
    if (triggerBtn) {
      const orig = triggerBtn.dataset.origLabel || triggerBtn.textContent;
      triggerBtn.dataset.origLabel = orig;
      triggerBtn.textContent = 'Tersalin ✓';
      triggerBtn.classList.add('copied');
      clearTimeout(Number(triggerBtn.dataset.copyTimer));
      const t = setTimeout(() => {
        triggerBtn.textContent = orig;
        triggerBtn.classList.remove('copied');
      }, 1500);
      triggerBtn.dataset.copyTimer = String(t);
    }
  } else {
    showToast(`Salin manual (Ctrl+C): ${text}`);
    window.prompt('Salin angka berikut (Ctrl+C lalu Enter):', text);
  }
}

function getCopyQty(centi) {
  return formatCopyQty(centi, { decimalSep: state.copyDecimal });
}

function getCopyVal(rp) {
  return formatCopyVal(rp, { thousandSep: state.copyThousandSep });
}

// --- Build Mode 1 Grid ---
function createInputCell({ type, index, colNum, dayLabel, isH7, isTotal }) {
  const cell = document.createElement('div');
  cell.className = 'grid-cell';
  if (isH7) cell.classList.add('cell-h7');
  if (isTotal) cell.classList.add('cell-total');

  const id = `m1-${type}-${index}`;
  const msgId = `${id}-msg`;
  const kindLabel = type === 'qty' ? 'Jumlah' : 'Nilai Rupiah';

  const label = document.createElement('label');
  label.htmlFor = id;
  label.className = 'visually-hidden';
  label.textContent = `${kindLabel} ${dayLabel}, kolom ${colNum}`;

  const tag = document.createElement('span');
  tag.className = 'cell-col-tag';
  tag.setAttribute('aria-hidden', 'true');
  tag.textContent = `K${colNum}`;

  const input = document.createElement('input');
  input.type = 'text';
  input.id = id;
  input.className = 'num-input';
  input.setAttribute('inputmode', 'decimal');
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('aria-invalid', 'false');
  input.dataset.type = type;
  input.dataset.index = String(index);
  input.dataset.col = String(colNum);
  input.dataset.day = dayLabel;
  input.placeholder = '0';

  const msg = document.createElement('span');
  msg.id = msgId;
  msg.className = 'cell-msg';
  msg.hidden = true;

  cell.append(label, tag, input, msg);
  return { cell, input, msg };
}

function initMode1Grid() {
  // Row 1 (Jumlah): 7 days + Total
  for (let i = 0; i < 7; i += 1) {
    const col = DAY_COLUMNS[i];
    const { cell, input } = createInputCell({
      type: 'qty',
      index: i,
      colNum: col.qtyCol,
      dayLabel: col.label,
      isH7: i === 6,
      isTotal: false,
    });
    mode1Grid.appendChild(cell);
    qtyInputs.push(input);
  }
  {
    const { cell, input } = createInputCell({
      type: 'qty',
      index: 7,
      colNum: TOTAL_COLUMNS.qtyCol,
      dayLabel: 'Total',
      isH7: false,
      isTotal: true,
    });
    mode1Grid.appendChild(cell);
    qtyInputs.push(input);
  }

  // Row 2 label (Nilai Rp)
  const valRowLabel = document.createElement('div');
  valRowLabel.className = 'grid-cell grid-row-label';
  valRowLabel.innerHTML = '<strong>Nilai Rp</strong><span class="row-unit">K6–K20</span>';
  mode1Grid.appendChild(valRowLabel);

  // Row 2 (Nilai): 7 days + Total
  for (let i = 0; i < 7; i += 1) {
    const col = DAY_COLUMNS[i];
    const { cell, input } = createInputCell({
      type: 'val',
      index: i,
      colNum: col.valCol,
      dayLabel: col.label,
      isH7: i === 6,
      isTotal: false,
    });
    mode1Grid.appendChild(cell);
    valInputs.push(input);
  }
  {
    const { cell, input } = createInputCell({
      type: 'val',
      index: 7,
      colNum: TOTAL_COLUMNS.valCol,
      dayLabel: 'Total',
      isH7: false,
      isTotal: true,
    });
    mode1Grid.appendChild(cell);
    valInputs.push(input);
  }

  applyTabOrder();
}

function getOrderedInputs() {
  const ordered = [];
  if (state.tabOrder === 'col') {
    for (let i = 0; i < 8; i += 1) {
      ordered.push(qtyInputs[i], valInputs[i]);
    }
  } else {
    ordered.push(...qtyInputs, ...valInputs);
  }
  return ordered;
}

function applyTabOrder() {
  // Use DOM/keyboard Enter navigation; keep tabindex natural (0) so Shift+Tab works cleanly
  // For col-order Tab, handle Tab key in grid keydown handler so we avoid positive tabindex anti-patterns.
}

function setCellFeedback(input, { error, warning }) {
  const msgEl = document.getElementById(`${input.id}-msg`);
  if (error) {
    input.setAttribute('aria-invalid', 'true');
    input.setAttribute('aria-describedby', msgEl.id);
    msgEl.textContent = error;
    msgEl.className = 'cell-msg is-err';
    msgEl.hidden = false;
  } else if (warning) {
    input.setAttribute('aria-invalid', 'false');
    input.setAttribute('aria-describedby', msgEl.id);
    msgEl.textContent = warning;
    msgEl.className = 'cell-msg is-warn';
    msgEl.hidden = false;
  } else {
    input.setAttribute('aria-invalid', 'false');
    input.removeAttribute('aria-describedby');
    msgEl.textContent = '';
    msgEl.hidden = true;
  }
}

// --- Mode 1 Calculation & Render ---
function recalculateMode1() {
  const qtyParsed = qtyInputs.map((inp) => {
    const key = inp.id;
    const override = state.ambiguousOverrides.get(key) || null;
    const res = parseQty(inp.value, { resolveAmbiguous: override });
    setCellFeedback(inp, { error: res.error, warning: res.warning });
    return { inp, res };
  });

  const valParsed = valInputs.map((inp) => {
    const res = parseVal(inp.value);
    setCellFeedback(inp, { error: res.error, warning: res.warning });
    return { inp, res };
  });

  // Clear previous suspect highlights
  for (const inp of [...qtyInputs, ...valInputs]) {
    inp.classList.remove('cell-suspect');
  }

  // Ambiguity check (PRD 10.1)
  const firstAmbiguous = qtyParsed.find((p) => p.res.ambiguous);
  if (firstAmbiguous) {
    const { inp, res } = firstAmbiguous;
    const amb = res.ambiguous;
    ambiguityBar.hidden = false;
    ambiguityBar.innerHTML = `
      <span>
        Konfirmasi <strong>${escapeHtml(inp.dataset.day)} (K${escapeHtml(inp.dataset.col)})</strong>:
        angka <code>${escapeHtml(amb.raw)}</code> dimaksudkan sebagai
        <strong>${formatQty(amb.decimalCenti)}</strong> atau <strong>${formatQty(amb.thousandCenti)}</strong>?
      </span>
      <span class="ambiguity-actions">
        <button type="button" class="btn btn-sm btn-secondary" data-amb-id="${inp.id}" data-amb-mode="decimal">${formatQty(amb.decimalCenti)} (Desimal)</button>
        <button type="button" class="btn btn-sm btn-secondary" data-amb-id="${inp.id}" data-amb-mode="thousand">${formatQty(amb.thousandCenti)} (Ribuan)</button>
      </span>
    `;
  } else {
    ambiguityBar.hidden = true;
    ambiguityBar.innerHTML = '';
  }

  const allInputs = [...qtyParsed, ...valParsed];
  const emptyCount = allInputs.filter((p) => p.res.empty).length;
  const invalidItems = allInputs.filter((p) => !p.res.valid);

  // All empty state (PRD 9.6)
  if (emptyCount === allInputs.length) {
    emptyNote.textContent = '';
    state.lastAnalysis = null;
    renderMode1Empty();
    return;
  }

  emptyNote.textContent = emptyCount > 0 ? `${emptyCount} sel kosong dianggap 0.` : '';

  if (invalidItems.length > 0) {
    state.lastAnalysis = null;
    mode1Results.innerHTML = `
      <div class="status-banner is-err">
        <div class="status-head">● Perbaiki format angka terlebih dahulu</div>
        <div class="diagnosis-line">Terdapat ${invalidItems.length} sel dengan format tidak valid (ditandai merah).</div>
      </div>
    `;
    return;
  }

  const row = {
    qty: qtyParsed.slice(0, 7).map((p) => p.res.value),
    val: valParsed.slice(0, 7).map((p) => p.res.value),
    totalQty: qtyParsed[7].res.empty ? null : qtyParsed[7].res.value,
    totalVal: valParsed[7].res.empty ? null : valParsed[7].res.value,
  };

  const analysis = analyzeRow(row);
  state.lastAnalysis = { row, analysis };

  // Highlight suspect cells from Option C (PRD FR-1.9)
  for (const dayIdx of analysis.anomalies.flaggedDays) {
    qtyInputs[dayIdx].classList.add('cell-suspect');
    valInputs[dayIdx].classList.add('cell-suspect');
  }

  renderMode1Results(row, analysis);
}

function renderMode1Empty() {
  mode1Results.innerHTML = `
    <div class="empty-guide">
      <p>Masukkan angka rincian 7 hari <strong>(K5–K18)</strong> dan kolom Total <strong>(K19–K20)</strong> dari baris Blok V yang error. Hasil validasi dan angka pengganti akan muncul otomatis di sini.</p>
      <div class="sample-row">
        <span>Coba contoh cepat:</span>
        <button type="button" class="btn btn-sm btn-secondary" data-sample="tc1">Bawang Merah (146)</button>
        <button type="button" class="btn btn-sm btn-secondary" data-sample="tc2">Beras (147)</button>
        <button type="button" class="btn btn-sm btn-secondary" data-sample="tc3">Daging Ayam (Beda Harga)</button>
        <button type="button" class="btn btn-sm btn-secondary" data-sample="tc5">Salah Koma</button>
      </div>
    </div>
  `;
}

function renderMode1Results(row, analysis) {
  const { status, diagnosis, diagnosisText, recommended, options, warnings } = analysis;
  const parts = [];

  // 1. Status Badge
  if (status.isValid) {
    parts.push(`
      <div class="status-banner is-ok">
        <div class="status-head">
          <span>✓ VALID — 0 Error</span>
          <span class="status-diffs">K19: ${formatQty(status.sumQty)} &bull; K20: Rp ${formatVal(status.sumVal)}</span>
        </div>
        <div class="diagnosis-line">Tidak ada yang perlu diubah.</div>
      </div>
    `);
  } else if (status.missingTotalQty && status.missingTotalVal) {
    parts.push(`
      <div class="status-banner is-incomplete">
        <div class="status-head">⚠ Kolom Total (K19 &amp; K20) belum diisi</div>
        <div class="status-trace">Σ Harian Jumlah: ${formatQty(status.sumQty)} &bull; Σ Harian Nilai: Rp ${formatVal(status.sumVal)}</div>
        <div class="diagnosis-line">Isi K19/K20 untuk membandingkan dengan total kuesioner, atau gunakan Opsi B untuk menyalin hasil penjumlahan.</div>
      </div>
    `);
  } else {
    let errorLabel = 'BELUM LENGKAP';
    if (status.e146 && status.e147) errorLabel = 'ERROR KODE 146 & 147';
    else if (status.e146) errorLabel = 'ERROR KODE 146';
    else if (status.e147) errorLabel = 'ERROR KODE 147';

    const diffBits = [];
    if (status.e146) diffBits.push(`Selisih 146: ${formatQty(status.diff146, { signed: true })}`);
    if (status.e147) diffBits.push(`Selisih 147: ${formatVal(status.diff147, { signed: true })}`);

    const traceBits = [];
    if (!status.missingTotalQty) {
      traceBits.push(`Jumlah: Σ harian ${formatQty(status.sumQty)} vs K19 ${formatQty(row.totalQty)}`);
    }
    if (!status.missingTotalVal) {
      traceBits.push(`Nilai: Σ harian Rp ${formatVal(status.sumVal)} vs K20 Rp ${formatVal(row.totalVal)}`);
    }

    const bannerClass = status.e146 || status.e147 ? 'is-err' : 'is-incomplete';
    parts.push(`
      <div class="status-banner ${bannerClass}">
        <div class="status-head">
          <span>● ${errorLabel}</span>
          <span class="status-diffs">${diffBits.join(' &nbsp;|&nbsp; ')}</span>
        </div>
        <div class="status-trace">${traceBits.join(' &nbsp;&bull;&nbsp; ')}</div>
        <div class="diagnosis-line"><strong>Diagnosis:</strong> ${escapeHtml(diagnosisText)}</div>
      </div>
    `);
  }

  // 2. Option C Warnings (ALWAYS shown BEFORE Option A/B when present, PRD 7.5)
  if (warnings.length > 0) {
    const title = diagnosis === 'COMMA_SUSPECT'
      ? '⚠ OPSI C — Terindikasi Salah Koma (Periksa Sebelum Mengubah Angka)'
      : '⚠ OPSI C — Peringatan Anomali Data';
    parts.push(`
      <div class="anomaly-box">
        <p class="anomaly-title">${title}</p>
        <ul class="anomaly-list">
          ${warnings.map((w) => `<li>${escapeHtml(w.message)}</li>`).join('')}
        </ul>
      </div>
    `);
  }

  // 3. Option A & Option B cards (hidden when valid)
  if (!status.isValid) {
    const optA = options.A;
    const optB = options.B;

    // Build Option A HTML
    let optABody = '';
    if (!optA.applicable) {
      const reasonsHtml = optA.reasons.length
        ? optA.reasons.map((r) => `<p class="option-note">${escapeHtml(r)}</p>`).join('')
        : '<p class="option-note">Tidak ada perubahan yang diperlukan pada H-7.</p>';
      optABody = `
        <div class="option-card card-h7 is-disabled">
          <div class="option-header">
            <h2 class="option-title">Opsi A — Pertahankan Total Mingguan</h2>
            <span class="badge-invalid">Tidak berlaku</span>
          </div>
          ${reasonsHtml}
          <p class="option-note">Gunakan <strong>Opsi B</strong> untuk menyesuaikan Total, atau periksa salah ketik/koma pada rincian harian.</p>
        </div>
      `;
    } else {
      const fixLines = [];
      if (optA.changesQty) {
        const copyVal = getCopyQty(optA.qty7);
        fixLines.push(`
          <div class="fix-line">
            <span class="fix-desc">Ubah <strong>Jumlah H-7 (K17)</strong> → <span class="fix-val">${formatQty(optA.qty7)}</span></span>
            <button type="button" class="btn btn-sm btn-copy" data-copy="${escapeHtml(copyVal)}">Salin</button>
          </div>
        `);
      }
      if (optA.changesVal) {
        const copyVal = getCopyVal(optA.val7);
        fixLines.push(`
          <div class="fix-line">
            <span class="fix-desc">Ubah <strong>Nilai H-7 (K18)</strong> → <span class="fix-val">${formatVal(optA.val7)}</span></span>
            <button type="button" class="btn btn-sm btn-copy" data-copy="${escapeHtml(copyVal)}">Salin</button>
          </div>
        `);
      }

      const keepNotes = [];
      if (optA.changesQty && !status.missingTotalQty) keepNotes.push(`Total K19 tetap ${formatQty(row.totalQty)}`);
      if (optA.changesVal && !status.missingTotalVal) keepNotes.push(`Total K20 tetap Rp ${formatVal(row.totalVal)}`);

      const warnHtml = optA.warnings.map((w) => `<p class="option-warn">⚠ ${escapeHtml(w)}</p>`).join('');

      optABody = `
        <div class="option-card card-h7 ${recommended === 'A' ? 'is-recommended' : ''}">
          <div class="option-header">
            <h2 class="option-title">Opsi A — Pertahankan Total Mingguan</h2>
            ${recommended === 'A' ? '<span class="badge-rec">Disarankan</span>' : ''}
          </div>
          <div class="target-box target-h7">
            <div class="target-label">UBAH DI KOLOM H-7 (K17 / K18)</div>
            ${fixLines.join('')}
          </div>
          <p class="option-note">${keepNotes.join(' &bull; ')}</p>
          ${warnHtml}
          <div class="option-actions">
            <button type="button" class="btn btn-sm btn-h7" data-apply="A">Terapkan ke form</button>
          </div>
        </div>
      `;
    }

    // Build Option B HTML
    const bLines = [];
    if (optB.changesQty) {
      const copyVal = getCopyQty(optB.totalQty);
      bLines.push(`
        <div class="fix-line">
          <span class="fix-desc">Ubah <strong>Total Jumlah (K19)</strong> → <span class="fix-val">${formatQty(optB.totalQty)}</span></span>
          <button type="button" class="btn btn-sm btn-copy" data-copy="${escapeHtml(copyVal)}">Salin</button>
        </div>
      `);
    }
    if (optB.changesVal) {
      const copyVal = getCopyVal(optB.totalVal);
      bLines.push(`
        <div class="fix-line">
          <span class="fix-desc">Ubah <strong>Total Nilai (K20)</strong> → <span class="fix-val">${formatVal(optB.totalVal)}</span></span>
          <button type="button" class="btn btn-sm btn-copy" data-copy="${escapeHtml(copyVal)}">Salin</button>
        </div>
      `);
    }

    const optBBody = `
      <div class="option-card card-total ${recommended === 'B' ? 'is-recommended' : ''}">
        <div class="option-header">
          <h2 class="option-title">Opsi B — Pertahankan Rincian Harian</h2>
          ${recommended === 'B' ? '<span class="badge-rec">Disarankan</span>' : ''}
        </div>
        <div class="target-box target-total">
          <div class="target-label">UBAH DI KOLOM TOTAL (K19 / K20)</div>
          ${bLines.join('')}
        </div>
        <p class="option-note">Seluruh rincian harian (K5–K18) tetap seperti yang diinput.</p>
        <div class="option-actions">
          <button type="button" class="btn btn-sm btn-total" data-apply="B">Terapkan ke form</button>
        </div>
      </div>
    `;

    parts.push(`<div class="options-grid">${optABody}${optBBody}</div>`);
  }

  // 4. Full row copy bar (K5->K20 tab-separated)
  parts.push(`
    <div class="row-copy-bar">
      <span>Salin seluruh baris saat ini (urutan K5→K20, dipisah Tab untuk tempel ke tabel/spreadsheet)</span>
      <button type="button" class="btn btn-sm btn-copy" data-copy-row="mode1">Salin Baris Lengkap</button>
    </div>
  `);

  mode1Results.innerHTML = parts.join('');
}

function buildRowTabString(qty7, val7, totalQty, totalVal) {
  const cols = [];
  for (let i = 0; i < 7; i += 1) {
    cols.push(getCopyQty(qty7[i]), getCopyVal(val7[i]));
  }
  cols.push(
    totalQty === null ? '' : getCopyQty(totalQty),
    totalVal === null ? '' : getCopyVal(totalVal),
  );
  return cols.join('\t');
}

function applyOptionToForm(which) {
  if (!state.lastAnalysis) return;
  const { analysis } = state.lastAnalysis;

  if (which === 'A' && analysis.options.A.applicable) {
    if (analysis.options.A.changesQty) {
      qtyInputs[6].value = formatQty(analysis.options.A.qty7, { thousandSep: false });
    }
    if (analysis.options.A.changesVal) {
      valInputs[6].value = formatVal(analysis.options.A.val7);
    }
    announce('Opsi A diterapkan ke kolom H-7.');
  } else if (which === 'B') {
    if (analysis.options.B.changesQty) {
      qtyInputs[7].value = formatQty(analysis.options.B.totalQty, { thousandSep: false });
    }
    if (analysis.options.B.changesVal) {
      valInputs[7].value = formatVal(analysis.options.B.totalVal);
    }
    announce('Opsi B diterapkan ke kolom Total.');
  }
  recalculateMode1();
}

function loadSample(key) {
  resetMode1(false);
  const samples = {
    tc1: {
      name: 'Bawang Merah',
      qty: ['0,14', '0,14', '0,14', '0,14', '0,14', '0,14', '0,14', '1'],
      val: ['5.000', '5.000', '5.000', '5.000', '5.000', '5.000', '5.000', '35.000'],
    },
    tc2: {
      name: 'Beras',
      qty: ['1', '1', '1', '1', '1', '1', '1', '7'],
      val: ['12.600', '12.600', '12.600', '12.600', '12.600', '12.600', '12.600', '88.000'],
    },
    tc3: {
      name: 'Daging Ayam',
      qty: ['0,3', '', '0,3', '', '', '', '0,4', '1'],
      val: ['12.000', '', '12.000', '', '', '', '14.000', '40.000'],
    },
    tc5: {
      name: 'Minyak Goreng',
      qty: ['0,5', '5', '0,5', '0,5', '0,5', '0,5', '0,5', '3,5'],
      val: ['5.000', '5.000', '5.000', '5.000', '5.000', '5.000', '5.000', '35.000'],
    },
  };
  const s = samples[key];
  if (!s) return;
  commodityInput.value = s.name;
  s.qty.forEach((v, i) => { qtyInputs[i].value = v; });
  s.val.forEach((v, i) => { valInputs[i].value = v; });
  recalculateMode1();
}

// --- Mode 2: Auto-Generator ---
let lastGenData = null;

function recalculateMode2() {
  const qRes = parseQty(genTotalQtyInput.value);
  const vRes = parseVal(genTotalValInput.value);

  genTotalQtyInput.setAttribute('aria-invalid', qRes.valid ? 'false' : 'true');
  genTotalQtyErr.textContent = qRes.error || qRes.warning || '';
  genTotalQtyErr.hidden = !(qRes.error || qRes.warning);

  genTotalValInput.setAttribute('aria-invalid', vRes.valid ? 'false' : 'true');
  genTotalValErr.textContent = vRes.error || vRes.warning || '';
  genTotalValErr.hidden = !(vRes.error || vRes.warning);

  if (qRes.empty && vRes.empty) {
    lastGenData = null;
    mode2Results.innerHTML = `
      <div class="empty-guide">
        <p>Masukkan <strong>Total Jumlah (K19)</strong> dan/atau <strong>Total Nilai Rp (K20)</strong> untuk membagi rata ke 7 hari dengan penyeimbang otomatis di <strong>H-7</strong>.</p>
        <div class="sample-row">
          <span>Contoh cepat:</span>
          <button type="button" class="btn btn-sm btn-secondary" data-gen-sample="tc4">Gula Pasir (0,25 / 4.200)</button>
          <button type="button" class="btn btn-sm btn-secondary" data-gen-sample="tc8">Total Sangat Kecil (0,05)</button>
        </div>
      </div>
    `;
    return;
  }

  if (!qRes.valid || !vRes.valid) {
    lastGenData = null;
    mode2Results.innerHTML = '';
    return;
  }

  const qSplit = split7Qty(qRes.value);
  const vSplit = split7Val(vRes.value);
  lastGenData = { qSplit, vSplit };

  const notes = [...qSplit.notes, ...vSplit.notes];
  const notesHtml = notes.length > 0
    ? `<div class="anomaly-box"><p class="anomaly-title">Catatan Pembagian</p><ul class="anomaly-list">${notes.map((n) => `<li>${escapeHtml(n)}</li>`).join('')}</ul></div>`
    : '';

  const qtyCells = qSplit.days.map((d, i) => {
    const cls = i === 6 ? ' class="col-h7"' : '';
    const copyVal = getCopyQty(d);
    return `<td${cls}><button type="button" class="gen-val-btn" data-copy="${escapeHtml(copyVal)}" title="Klik untuk salin K${DAY_COLUMNS[i].qtyCol}">${formatQty(d)}</button></td>`;
  }).join('');

  const valCells = vSplit.days.map((d, i) => {
    const cls = i === 6 ? ' class="col-h7"' : '';
    const copyVal = getCopyVal(d);
    return `<td${cls}><button type="button" class="gen-val-btn" data-copy="${escapeHtml(copyVal)}" title="Klik untuk salin K${DAY_COLUMNS[i].valCol}">${formatVal(d)}</button></td>`;
  }).join('');

  mode2Results.innerHTML = `
    ${notesHtml}
    <div class="gen-table-wrap">
      <table class="gen-table">
        <thead>
          <tr>
            <th>Rincian</th>
            <th>H-1<br><span class="col-num">(5)/(6)</span></th>
            <th>H-2<br><span class="col-num">(7)/(8)</span></th>
            <th>H-3<br><span class="col-num">(9)/(10)</span></th>
            <th>H-4<br><span class="col-num">(11)/(12)</span></th>
            <th>H-5<br><span class="col-num">(13)/(14)</span></th>
            <th>H-6<br><span class="col-num">(15)/(16)</span></th>
            <th class="col-h7">H-7 (Penyeimbang)<br><span class="col-num">(17)/(18)</span></th>
            <th class="col-total">Total Cek<br><span class="col-num">(19)/(20)</span></th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Jumlah</td>
            ${qtyCells}
            <td class="col-total">${formatQty(qSplit.total)} ✓</td>
          </tr>
          <tr>
            <td>Nilai Rp</td>
            ${valCells}
            <td class="col-total">${formatVal(vSplit.total)} ✓</td>
          </tr>
        </tbody>
      </table>
    </div>
    <p class="option-note">Klik angka mana saja pada tabel untuk menyalin satu sel, atau gunakan tombol di bawah untuk menyalin seluruh baris (urutan K5→K20).</p>
    <div class="gen-actions">
      <button type="button" class="btn btn-h7" data-copy-row="mode2">Salin Baris Lengkap (K5→K20)</button>
      <button type="button" class="btn btn-secondary" data-send-mode1="true">Buka di Mode 1</button>
    </div>
  `;
}

// --- Mode Switching & Reset ---
function switchMode(mode) {
  state.mode = mode;
  const isM1 = mode === 'mode1';
  tabMode1.setAttribute('aria-selected', String(isM1));
  tabMode1.tabIndex = isM1 ? 0 : -1;
  tabMode2.setAttribute('aria-selected', String(!isM1));
  tabMode2.tabIndex = isM1 ? -1 : 0;
  panelMode1.hidden = !isM1;
  panelMode2.hidden = isM1;
}

function resetMode1(focusFirst = true) {
  commodityInput.value = '';
  state.ambiguousOverrides.clear();
  for (const inp of [...qtyInputs, ...valInputs]) {
    inp.value = '';
    inp.classList.remove('cell-suspect');
    setCellFeedback(inp, {});
  }
  recalculateMode1();
  if (focusFirst) qtyInputs[0].focus();
}

function resetMode2(focusFirst = true) {
  genTotalQtyInput.value = '';
  genTotalValInput.value = '';
  recalculateMode2();
  if (focusFirst) genTotalQtyInput.focus();
}

// --- Event Listeners ---
function bindEvents() {
  tabMode1.addEventListener('click', () => switchMode('mode1'));
  tabMode2.addEventListener('click', () => switchMode('mode2'));

  // Arrow keys between tabs (WAI-ARIA Tabs pattern)
  document.querySelector('.mode-tabs').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      if (state.mode === 'mode1') {
        switchMode('mode2');
        tabMode2.focus();
      } else {
        switchMode('mode1');
        tabMode1.focus();
      }
    }
  });

  btnReset.addEventListener('click', () => {
    if (state.mode === 'mode1') resetMode1(true);
    else resetMode2(true);
    announce('Form dikosongkan.');
  });

  // Settings listeners
  document.querySelectorAll('input[name="tabOrder"]').forEach((radio) => {
    radio.addEventListener('change', (e) => {
      state.tabOrder = e.target.value;
    });
  });

  document.querySelectorAll('input[name="copyDecimal"]').forEach((radio) => {
    radio.addEventListener('change', (e) => {
      state.copyDecimal = e.target.value;
      if (state.mode === 'mode1') recalculateMode1();
      else recalculateMode2();
    });
  });

  document.getElementById('copyThousandSep').addEventListener('change', (e) => {
    state.copyThousandSep = e.target.checked;
    if (state.mode === 'mode1') recalculateMode1();
    else recalculateMode2();
  });

  // Mode 1 live input & auto thousand separator on blur for Nilai Rp (PRD FR-3.2)
  mode1Grid.addEventListener('input', (e) => {
    if (!e.target.matches('.num-input')) return;
    state.ambiguousOverrides.delete(e.target.id);
    recalculateMode1();
  });

  mode1Grid.addEventListener('blur', (e) => {
    if (!e.target.matches('.num-input')) return;
    if (e.target.dataset.type === 'val' && e.target.value.trim() !== '') {
      const parsed = parseVal(e.target.value);
      if (parsed.valid && !parsed.empty) {
        e.target.value = formatVal(parsed.value);
      }
    }
  }, true);

  // Keyboard navigation in Mode 1 grid (PRD 9.7)
  mode1Grid.addEventListener('keydown', (e) => {
    if (!e.target.matches('.num-input')) return;

    if (e.key === 'Escape') {
      e.preventDefault();
      e.target.value = '';
      state.ambiguousOverrides.delete(e.target.id);
      recalculateMode1();
      return;
    }

    if (e.key === 'Enter' || e.key === 'Tab') {
      const ordered = getOrderedInputs();
      const idx = ordered.indexOf(e.target);
      if (idx === -1) return;

      const step = e.shiftKey ? -1 : 1;
      const nextIdx = idx + step;
      if (nextIdx >= 0 && nextIdx < ordered.length) {
        e.preventDefault();
        ordered[nextIdx].focus();
        ordered[nextIdx].select();
      }
    }
  });

  // Global shortcut Ctrl+Shift+C to copy primary replacement value (PRD 9.7)
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'c') {
      if (state.mode !== 'mode1' || !state.lastAnalysis) return;
      const { analysis } = state.lastAnalysis;
      let primary = null;
      if (analysis.recommended === 'A' && analysis.options.A.applicable) {
        primary = analysis.options.A.changesQty
          ? getCopyQty(analysis.options.A.qty7)
          : getCopyVal(analysis.options.A.val7);
      } else if (analysis.recommended === 'B') {
        primary = analysis.options.B.changesQty
          ? getCopyQty(analysis.options.B.totalQty)
          : getCopyVal(analysis.options.B.totalVal);
      }
      if (primary !== null) {
        e.preventDefault();
        copyText(primary);
        showToast(`Solusi utama tersalin: ${primary}`);
      }
    }
  });

  // Ambiguity resolution buttons
  ambiguityBar.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-amb-id]');
    if (!btn) return;
    state.ambiguousOverrides.set(btn.dataset.ambId, btn.dataset.ambMode);
    recalculateMode1();
  });

  // Mode 1 Results delegated actions
  mode1Results.addEventListener('click', (e) => {
    const copyBtn = e.target.closest('button[data-copy]');
    if (copyBtn) {
      copyText(copyBtn.dataset.copy, copyBtn);
      return;
    }

    const rowCopyBtn = e.target.closest('button[data-copy-row="mode1"]');
    if (rowCopyBtn && state.lastAnalysis) {
      const { row } = state.lastAnalysis;
      const text = buildRowTabString(row.qty, row.val, row.totalQty, row.totalVal);
      copyText(text, rowCopyBtn);
      return;
    }

    const applyBtn = e.target.closest('button[data-apply]');
    if (applyBtn) {
      applyOptionToForm(applyBtn.dataset.apply);
      return;
    }

    const sampleBtn = e.target.closest('button[data-sample]');
    if (sampleBtn) {
      loadSample(sampleBtn.dataset.sample);
    }
  });

  // Mode 2 Inputs
  genTotalQtyInput.addEventListener('input', recalculateMode2);
  genTotalValInput.addEventListener('input', recalculateMode2);

  genTotalValInput.addEventListener('blur', () => {
    const parsed = parseVal(genTotalValInput.value);
    if (parsed.valid && !parsed.empty) {
      genTotalValInput.value = formatVal(parsed.value);
    }
  });

  genTotalQtyInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      genTotalValInput.focus();
      genTotalValInput.select();
    } else if (e.key === 'Escape') {
      genTotalQtyInput.value = '';
      recalculateMode2();
    }
  });

  genTotalValInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      genTotalValInput.value = '';
      recalculateMode2();
    }
  });

  // Mode 2 Results delegated actions
  mode2Results.addEventListener('click', (e) => {
    const copyBtn = e.target.closest('button[data-copy]');
    if (copyBtn) {
      copyText(copyBtn.dataset.copy, copyBtn);
      return;
    }

    const rowCopyBtn = e.target.closest('button[data-copy-row="mode2"]');
    if (rowCopyBtn && lastGenData) {
      const { qSplit, vSplit } = lastGenData;
      const text = buildRowTabString(qSplit.days, vSplit.days, qSplit.total, vSplit.total);
      copyText(text, rowCopyBtn);
      return;
    }

    const sendBtn = e.target.closest('button[data-send-mode1]');
    if (sendBtn && lastGenData) {
      const { qSplit, vSplit } = lastGenData;
      resetMode1(false);
      for (let i = 0; i < 7; i += 1) {
        qtyInputs[i].value = formatQty(qSplit.days[i], { thousandSep: false });
        valInputs[i].value = formatVal(vSplit.days[i]);
      }
      qtyInputs[7].value = formatQty(qSplit.total, { thousandSep: false });
      valInputs[7].value = formatVal(vSplit.total);
      switchMode('mode1');
      recalculateMode1();
      return;
    }

    const genSampleBtn = e.target.closest('button[data-gen-sample]');
    if (genSampleBtn) {
      if (genSampleBtn.dataset.genSample === 'tc4') {
        genTotalQtyInput.value = '0,25';
        genTotalValInput.value = '4.200';
      } else if (genSampleBtn.dataset.genSample === 'tc8') {
        genTotalQtyInput.value = '0,05';
        genTotalValInput.value = '';
      }
      recalculateMode2();
    }
  });
}

// --- Bootstrap ---
initMode1Grid();
bindEvents();
recalculateMode1();
recalculateMode2();
