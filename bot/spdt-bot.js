import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { readSamplesFromXlsx, getPendingSamples, updateSampleCleanInXlsx } from './xlsx-reader.js';

// --- CLI Args ---
function parseArgs(argv) {
  const opts = {
    file: 'Data/adinda.xlsx',
    mode: 'dry-run', // 'dry-run' | 'auto-fix'
    cdp: 'http://127.0.0.1:9222',
    limit: 0,
    only: 'all', // 'all' | 'produksi' | 'konsumsi'
    reloadEvery: 8,
    maxPasses: 2,
    konsTimeout: 60000, // 60s patient wait for slow Konsumsi rendering
    provinsi: 'KEPULAUAN BANGKA BELITUNG',
    kabkota: 'BANGKA BARAT',
    kuesioner: '[08] K',
  };
  for (const arg of argv.slice(2)) {
    if (arg.startsWith('--file=')) opts.file = arg.slice(7);
    else if (arg.startsWith('--mode=')) opts.mode = arg.slice(7);
    else if (arg.startsWith('--cdp=')) opts.cdp = arg.slice(6);
    else if (arg.startsWith('--limit=')) opts.limit = Number(arg.slice(8)) || 0;
    else if (arg.startsWith('--only=')) opts.only = arg.slice(7);
    else if (arg.startsWith('--reload-every=')) opts.reloadEvery = Number(arg.slice(15)) || 4;
    else if (arg.startsWith('--timeout=')) opts.konsTimeout = Number(arg.slice(10)) || 60000;
  }
  return opts;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function csvEscape(v) {
  const s = String(v ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function writeCsvReport(filePath, records) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const headers = [
    'RowExcel',
    'Kecamatan',
    'Desa',
    'Dokumen',
    'NamaSampel',
    'OperatorProduksi',
    'OperatorKonsumsi',
    'StatusProduksiAwal',
    'StatusKonsumsiAwal',
    'StatusProduksiAkhir',
    'StatusKonsumsiAkhir',
    'PerbaikanDilakukan',
    'SisaError',
    'Catatan',
  ];
  const lines = [headers.join(',')];
  for (const r of records) {
    lines.push([
      r.rowNumber,
      r.kecamatan,
      r.desa,
      r.dokumen,
      r.namaSampel,
      r.opProd,
      r.opKons,
      r.prodBefore,
      r.konsBefore,
      r.prodAfter,
      r.konsAfter,
      r.fixesApplied,
      r.remainingErrors,
      r.note,
    ].map(csvEscape).join(','));
  }
  fs.writeFileSync(filePath, lines.join('\n') + '\n', 'utf8');
}

// --- Patient Wait Helpers (critical for slow PrimeVue Konsumsi rendering) ---
async function waitUntilNoSpinner(page, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const busy = await page.evaluate(() => {
      const spinners = document.querySelectorAll(
        '.p-progressspinner, .p-datatable-loading-overlay, .pi-spinner, [aria-busy="true"]',
      );
      return Array.from(spinners).some((el) => el.offsetParent !== null);
    });
    if (!busy) return true;
    await sleep(400);
  }
  return false;
}

async function waitForDocumentTabs(page, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ready = await page.evaluate(() => {
      const tabs = Array.from(document.querySelectorAll('[role="tab"], .p-tab, button'));
      return tabs.some((el) => el.offsetParent !== null && /Blok\s*(I-II|III|V)/i.test((el.textContent || '').trim()));
    });
    if (ready) {
      await waitUntilNoSpinner(page, Math.max(5000, deadline - Date.now()));
      await sleep(600);
      return true;
    }
    await sleep(400);
  }
  return false;
}

async function waitForBlokVStable(page, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  let lastCount = -1;
  let stableTicks = 0;

  while (Date.now() < deadline) {
    const state = await page.evaluate(() => {
      const sel = 'input.p-inputnumber-input:not(:disabled), input[role="spinbutton"]:not(:disabled)';
      const spinners = document.querySelectorAll('.p-progressspinner, .pi-spinner, [aria-busy="true"]');
      const busy = Array.from(spinners).some((el) => el.offsetParent !== null);
      let rowCount = 0;
      document.querySelectorAll('tr').forEach((tr) => {
        if (tr.offsetParent !== null && tr.querySelectorAll(sel).length >= 16) {
          rowCount += 1;
        }
      });
      return { busy, rowCount };
    });

    if (!state.busy && state.rowCount > 0) {
      if (state.rowCount === lastCount) {
        stableTicks += 1;
        if (stableTicks >= 3) return state.rowCount; // stable for ~1.5s
      } else {
        lastCount = state.rowCount;
        stableTicks = 0;
      }
    }
    await sleep(500);
  }
  return Math.max(0, lastCount);
}

async function waitForBlokIIIStable(page, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  let lastCount = -1;
  let stableTicks = 0;

  while (Date.now() < deadline) {
    const state = await page.evaluate(() => {
      const monthRe = /^(Januari|Februari|Maret|April|Mei|Juni|Juli|Agustus|September|Oktober|November|Desember)\s+\d{4}$/i;
      const spinners = document.querySelectorAll('.p-progressspinner, .pi-spinner, [aria-busy="true"]');
      const busy = Array.from(spinners).some((el) => el.offsetParent !== null);
      let rowCount = 0;
      document.querySelectorAll('tr').forEach((tr) => {
        if (tr.offsetParent === null) return;
        for (const cell of tr.children) {
          if (monthRe.test((cell.textContent || '').trim())) {
            rowCount += 1;
            break;
          }
        }
      });
      return { busy, rowCount };
    });

    if (!state.busy && state.rowCount > 0) {
      if (state.rowCount === lastCount) {
        stableTicks += 1;
        if (stableTicks >= 2) return state.rowCount;
      } else {
        lastCount = state.rowCount;
        stableTicks = 0;
      }
    }
    await sleep(400);
  }
  return Math.max(0, lastCount);
}

// --- In-Page Fixers ---
async function scanAndFixBlokV(page, applyFix) {
  return page.evaluate(async (shouldFix) => {
    const INPUT_SELECTOR = 'input.p-inputnumber-input:not(:disabled), input[role="spinbutton"]:not(:disabled)';
    const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    const sleepIn = (ms) => new Promise((r) => setTimeout(r, ms));
    const sum = (a) => a.reduce((x, y) => x + y, 0);
    const median = (vals) => {
      const s = [...vals].sort((a, b) => a - b);
      const m = Math.floor(s.length / 2);
      return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
    };

    function parseDecCenti(str) {
      const cleaned = String(str).trim().replace(/[^\d.,-]/g, '');
      if (!cleaned) return 0;
      let norm = cleaned;
      if (cleaned.includes(',') && cleaned.includes('.')) {
        norm = cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')
          ? cleaned.replace(/\./g, '').replace(',', '.')
          : cleaned.replace(/,/g, '');
      } else if (cleaned.includes(',')) {
        norm = cleaned.replace(',', '.');
      }
      const [intD, fracD = ''] = norm.split('.');
      const pad = (fracD + '00').slice(0, 2);
      const up = fracD.length > 2 && fracD[2] >= '5' ? 1 : 0;
      return Number(intD || '0') * 100 + Number(pad) + up;
    }

    function formatCenti(c) {
      const abs = Math.abs(Math.round(c));
      const i = Math.floor(abs / 100);
      const f = String(abs % 100).padStart(2, '0').replace(/0+$/, '');
      return `${c < 0 ? '-' : ''}${f ? `${i},${f}` : i}`;
    }

    function readCenti(el) {
      const raw = (el.value || '').trim();
      if (raw === '') return { empty: true, value: 0 };
      const aria = el.getAttribute('aria-valuenow');
      if (aria && aria !== 'null' && !Number.isNaN(Number(aria))) {
        return { empty: false, value: parseDecCenti(aria) };
      }
      return { empty: false, value: parseDecCenti(raw) };
    }

    async function setVal(el, centi) {
      const formatted = formatCenti(centi);
      el.focus();
      nativeSetter.call(el, formatted);
      el.dispatchEvent(new InputEvent('input', { bubbles: true, cancelable: true, inputType: 'insertText', data: formatted }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.blur();
      await sleepIn(70);
    }

    const trs = Array.from(document.querySelectorAll('tr')).filter((tr) => tr.offsetParent !== null);
    let scanned = 0;
    let fixedCount = 0;
    const skipped = [];

    for (const tr of trs) {
      const inputs = Array.from(tr.querySelectorAll(INPUT_SELECTOR));
      if (inputs.length < 16) continue;
      scanned += 1;

      const labelEl = tr.querySelector('.p-select-label, .p-dropdown-label, [role="combobox"]');
      const name = labelEl ? labelEl.textContent.trim() : `Baris ${scanned}`;

      const qty = [];
      const val = [];
      for (let d = 0; d < 7; d += 1) {
        qty.push(readCenti(inputs[d * 2]).value);
        val.push(readCenti(inputs[d * 2 + 1]).value);
      }
      const tQty = readCenti(inputs[14]);
      const tVal = readCenti(inputs[15]);
      if (tQty.empty && tVal.empty) continue;

      const diff146 = tQty.empty ? 0 : sum(qty) - tQty.value;
      const diff147 = tVal.empty ? 0 : sum(val) - tVal.value;
      const e146 = !tQty.empty && diff146 !== 0;
      const e147 = !tVal.empty && diff147 !== 0;
      if (!e146 && !e147) continue;

      const hasDecimalVal = val.some((v) => v % 100 !== 0) || (!tVal.empty && tVal.value % 100 !== 0);
      const posQty = qty.filter((q) => q > 0);
      let commaSuspect = false;
      if (posQty.length >= 3) {
        for (let i = 0; i < 7; i += 1) {
          if (qty[i] <= 0) continue;
          const others = qty.filter((q, idx) => idx !== i && q > 0);
          const med = median(others);
          if (med <= 0) continue;
          const r = qty[i] / med;
          if (Math.abs(r - 10) / 10 <= 0.15 || Math.abs(r - 0.1) / 0.1 <= 0.15) {
            commaSuspect = true;
            break;
          }
        }
      }

      const uniform6 = (arr) => arr[0] > 0 && arr.slice(0, 6).every((x) => x === arr[0]);
      const qty5 = !e146 || (tQty.value > 0 && Math.abs(diff146) / tQty.value <= 0.05);
      const val5 = !e147 || (tVal.value > 0 && Math.abs(diff147) / tVal.value <= 0.05);
      const qty7 = tQty.empty ? 0 : tQty.value - sum(qty.slice(0, 6));
      const val7 = tVal.empty ? 0 : tVal.value - sum(val.slice(0, 6));
      const optAOk = (!e146 || qty7 >= 0) && (!e147 || val7 >= 0);

      const isSafeRounding = !commaSuspect && !hasDecimalVal && qty5 && val5
        && (!e146 || uniform6(qty)) && (!e147 || uniform6(val)) && optAOk;

      if (isSafeRounding) {
        if (shouldFix) {
          if (e146) await setVal(inputs[12], qty7);
          if (e147) await setVal(inputs[13], val7);
        }
        fixedCount += 1;
      } else {
        const reason = commaSuspect ? 'indikasi salah koma' : (hasDecimalVal ? 'nilai Rp desimal' : 'bukan pembulatan seragam');
        skipped.push(`${name} (${reason})`);
      }
    }

    return { scanned, fixedCount, skipped };
  }, applyFix);
}

async function scanAndFixBlokIII(page, applyFix) {
  return page.evaluate(async (shouldFix) => {
    const INPUT_SELECTOR = 'input.p-inputnumber-input:not(:disabled), input[role="spinbutton"]:not(:disabled)';
    const MONTH_RE = /^(Januari|Februari|Maret|April|Mei|Juni|Juli|Agustus|September|Oktober|November|Desember)\s+\d{4}$/i;
    const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    const sleepIn = (ms) => new Promise((r) => setTimeout(r, ms));

    function parseDecCenti(str) {
      const cleaned = String(str).trim().replace(/[^\d.,-]/g, '');
      if (!cleaned) return 0;
      let norm = cleaned;
      if (cleaned.includes(',') && cleaned.includes('.')) {
        norm = cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')
          ? cleaned.replace(/\./g, '').replace(',', '.')
          : cleaned.replace(/,/g, '');
      } else if (cleaned.includes(',')) {
        norm = cleaned.replace(',', '.');
      }
      const [intD, fracD = ''] = norm.split('.');
      const pad = (fracD + '00').slice(0, 2);
      const up = fracD.length > 2 && fracD[2] >= '5' ? 1 : 0;
      return Number(intD || '0') * 100 + Number(pad) + up;
    }

    function formatCenti(c) {
      const abs = Math.abs(Math.round(c));
      const i = Math.floor(abs / 100);
      const f = String(abs % 100).padStart(2, '0').replace(/0+$/, '');
      return `${c < 0 ? '-' : ''}${f ? `${i},${f}` : i}`;
    }

    function readCenti(el) {
      const raw = (el.value || '').trim();
      if (raw === '') return 0;
      const aria = el.getAttribute('aria-valuenow');
      if (aria && aria !== 'null' && !Number.isNaN(Number(aria))) return parseDecCenti(aria);
      return parseDecCenti(raw);
    }

    async function setVal(el, centi) {
      const formatted = formatCenti(centi);
      el.focus();
      nativeSetter.call(el, formatted);
      el.dispatchEvent(new InputEvent('input', { bubbles: true, cancelable: true, inputType: 'insertText', data: formatted }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.blur();
      await sleepIn(70);
    }

    const theadText = Array.from(document.querySelectorAll('thead')).map((e) => e.textContent || '').join(' ').toUpperCase();
    const isIIIA = theadText.includes('SATUAN PRODUKSI');

    const trs = Array.from(document.querySelectorAll('tr')).filter((tr) => tr.offsetParent !== null);
    let scanned = 0;
    let fixedCount = 0;

    for (const tr of trs) {
      let periodeCell = null;
      for (const cell of tr.children) {
        if (MONTH_RE.test((cell.textContent || '').trim())) {
          periodeCell = cell;
          break;
        }
      }
      if (!periodeCell) continue;

      const allInp = Array.from(tr.querySelectorAll(INPUT_SELECTOR));
      const before = allInp.filter((inp) => Boolean(periodeCell.compareDocumentPosition(inp) & Node.DOCUMENT_POSITION_PRECEDING));
      const after = allInp.filter((inp) => Boolean(periodeCell.compareDocumentPosition(inp) & Node.DOCUMENT_POSITION_FOLLOWING));
      if (after.length < 5) continue;

      scanned += 1;
      const offset = (isIIIA && before.length >= 3 && after.length >= 6) ? 1 : 0;
      const dipanenEl = after[offset + 0];
      const dipanen = readCenti(dipanenEl);
      const dijual = readCenti(after[offset + 1]);
      const konsumsi = readCenti(after[offset + 3]);
      const lainnya = readCenti(after[offset + 4]);
      const sumUse = dijual + konsumsi + lainnya;

      if (dipanen !== sumUse) {
        if (shouldFix) {
          await setVal(dipanenEl, sumUse);
        }
        fixedCount += 1;
      }
    }

    return { scanned, fixedCount };
  }, applyFix);
}

async function readErrorCountAndCodes(page) {
  return page.evaluate(() => {
    const badge = document.querySelector('.p-badge-danger, .p-overlaybadge .p-badge, button .p-badge');
    const count = badge ? Number((badge.textContent || '').trim()) : null;
    const invalidCount = document.querySelectorAll('input.p-invalid, input[aria-invalid="true"]').length;
    return {
      badgeCount: Number.isFinite(count) ? count : null,
      invalidInputs: invalidCount,
    };
  });
}

async function clickTabByText(page, regex) {
  const clicked = await page.evaluate((pattern) => {
    const re = new RegExp(pattern, 'i');
    const tabs = Array.from(document.querySelectorAll('[role="tab"], .p-tab, button'));
    const match = tabs.find((el) => el.offsetParent !== null && re.test((el.textContent || '').trim()));
    if (match) {
      match.click();
      return true;
    }
    return false;
  }, regex.source);
  if (clicked) await sleep(600);
  return clicked;
}

async function clickSaveWithValidation(page, timeoutMs = 45000) {
  const clicked = await page.evaluate(() => {
    const noValBtn = Array.from(document.querySelectorAll('button')).find((b) =>
      /simpan tanpa validasi/i.test((b.textContent || '').trim()),
    );
    if (noValBtn && noValBtn.previousElementSibling && noValBtn.previousElementSibling.tagName === 'BUTTON') {
      noValBtn.previousElementSibling.click();
      return true;
    }
    const saveIconBtn = Array.from(document.querySelectorAll('button')).find((b) => {
      const cls = b.innerHTML || '';
      const txt = (b.textContent || '').trim();
      return !/tanpa validasi/i.test(txt) && (cls.includes('pi-save') || /simpan/i.test(txt));
    });
    if (saveIconBtn) {
      saveIconBtn.click();
      return true;
    }
    return false;
  });
  if (!clicked) return false;

  // Wait patiently for save + server validation to finish
  await sleep(1200);
  await waitUntilNoSpinner(page, timeoutMs);
  await sleep(1200);
  return true;
}

async function closeAnyOpenOverlay(page) {
  const hasOverlay = await page.locator('.p-select-overlay:visible, .p-dropdown-panel:visible').count();
  if (hasOverlay > 0) {
    await page.keyboard.press('Escape');
    await sleep(250);
  }
}

async function selectPrimeVueOption(page, triggerLocator, optionText) {
  if (await triggerLocator.count() === 0) return false;
  const trigger = triggerLocator.first();
  const curText = ((await trigger.textContent()) || '').trim().toUpperCase();
  if (curText.includes(optionText.toUpperCase())) {
    return true; // Already selected, do not open dropdown!
  }

  await closeAnyOpenOverlay(page);
  await trigger.click();
  await sleep(400);

  const option = page.locator('.p-select-overlay:visible [role="option"], .p-dropdown-panel:visible [role="option"]')
    .filter({ hasText: optionText })
    .first();

  try {
    await option.waitFor({ state: 'visible', timeout: 5000 });
    await option.click();
    await sleep(700);
    await waitUntilNoSpinner(page, 15000);
    await closeAnyOpenOverlay(page);
    return true;
  } catch {
    await closeAnyOpenOverlay(page);
    return false;
  }
}

async function selectPrimeVueDropdownByLabel(page, labelText, optionMatch) {
  // Fast path for exact known SPDT IDs
  if (labelText === 'Jenis Kuesioner') {
    const byId = page.locator('#sample-index-kuesioner-select');
    if (await byId.count() > 0) {
      return selectPrimeVueOption(page, byId, optionMatch);
    }
  }

  // Locate trigger by label text and tag it temporarily
  const tagName = `spdt-dd-${labelText.replace(/[^a-z]/gi, '').toLowerCase()}`;
  const found = await page.evaluate(({ lbl, tag }) => {
    const labels = Array.from(document.querySelectorAll('label, span, div, p')).filter((el) => {
      if (el.children.length > 0 || el.offsetParent === null) return false;
      return (el.textContent || '').trim().toUpperCase() === lbl.toUpperCase();
    });
    for (const labelEl of labels) {
      let box = labelEl.parentElement;
      for (let d = 0; d < 3 && box; d += 1) {
        const trigger = box.querySelector('.p-select, .p-dropdown, [role="combobox"]');
        if (trigger) {
          trigger.setAttribute('data-spdt-dd', tag);
          return true;
        }
        box = box.parentElement;
      }
    }
    return false;
  }, { lbl: labelText, tag: tagName });

  if (!found) return false;
  return selectPrimeVueOption(page, page.locator(`[data-spdt-dd="${tagName}"]`), optionMatch);
}

async function ensureFiltersSelected(page, opts) {
  await closeAnyOpenOverlay(page);
  const c1 = await selectPrimeVueDropdownByLabel(page, 'Provinsi', opts.provinsi);
  const c2 = await selectPrimeVueDropdownByLabel(page, 'Kabupaten/Kota', opts.kabkota);
  const c3 = await selectPrimeVueDropdownByLabel(page, 'Jenis Kuesioner', opts.kuesioner);
  await closeAnyOpenOverlay(page);
  if (c1 || c2 || c3) {
    await waitUntilNoSpinner(page, 20000);
    await sleep(1000);
  }
}

async function goToEntriData(page, sampleUrl, opts) {
  const onSamplePage = /\/sample(\?|$|#)/i.test(page.url());
  if (!onSamplePage) {
    // Give heavy Konsumsi page a short breather to finish teardown before navigating
    await sleep(1200);
    try {
      await page.goto(sampleUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    } catch {
      await sleep(2000);
      await page.goto(sampleUrl, { waitUntil: 'commit', timeout: 60000 });
    }
  }
  await page.locator('#sample-index-search').waitFor({ state: 'visible', timeout: 60000 });
  await waitUntilNoSpinner(page, 25000);
  await sleep(800);
  await ensureFiltersSelected(page, opts);
}

async function searchAndFindSampleRow(page, sample) {
  await closeAnyOpenOverlay(page);

  const byId = page.locator('#sample-index-search');
  const searchInput = (await byId.count() > 0)
    ? byId.first()
    : page.locator('input[type="text"]').last();

  await searchInput.waitFor({ state: 'visible', timeout: 15000 });
  await searchInput.click();
  await searchInput.fill('');
  await sleep(250);

  // Listen for the backend XHR/fetch triggered by searching
  const searchRespPromise = page.waitForResponse(
    (res) => {
      const type = res.request().resourceType();
      return (type === 'xhr' || type === 'fetch') && res.status() < 500;
    },
    { timeout: 15000 },
  ).catch(() => null);

  await searchInput.fill(sample.namaSampel);
  await searchInput.press('Enter');

  // Also click search icon if present inside the same container
  await page.evaluate(() => {
    const inp = document.querySelector('#sample-index-search');
    const icon = inp?.parentElement?.querySelector('.pi-search, svg, button');
    if (icon && typeof icon.click === 'function') icon.click();
  });

  // Wait for the server response first, then give Vue time to render tbody
  await searchRespPromise;
  await waitUntilNoSpinner(page, 15000);
  await sleep(1000);

  // Poll up to 10s for target name; do not accept EMPTY until at least 3s have elapsed
  const startedAt = Date.now();
  const deadline = startedAt + 10000;
  const targetUpper = sample.namaSampel.toUpperCase();
  while (Date.now() < deadline) {
    const state = await page.evaluate((nameUpper) => {
      const spinners = document.querySelectorAll('.p-progressspinner, .p-datatable-loading-overlay, .pi-spinner, [aria-busy="true"]');
      const busy = Array.from(spinners).some((el) => el.offsetParent !== null);
      if (busy) return 'BUSY';
      const rows = Array.from(document.querySelectorAll('tbody tr')).filter((tr) => tr.offsetParent !== null);
      const joined = rows.map((r) => (r.textContent || '').toUpperCase()).join('\n');
      if (joined.includes(nameUpper)) return 'FOUND';
      const bodyTxt = (document.body.textContent || '').toUpperCase();
      if (bodyTxt.includes('MENAMPILKAN 0') || joined.includes('TIDAK ADA DATA') || joined.includes('NO DATA')) {
        return 'EMPTY';
      }
      return 'WAIT';
    }, targetUpper);

    if (state === 'FOUND') break;
    if (state === 'EMPTY' && Date.now() - startedAt >= 3000) break;
    await sleep(500);
  }
  await sleep(300);

  return page.evaluate((target) => {
    // Map column indices dynamically from <thead> so empty status cells never shift indices
    const headers = Array.from(document.querySelectorAll('thead th')).map((th) =>
      (th.textContent || '').replace(/\s+/g, ' ').trim().toUpperCase(),
    );
    const idxNama = headers.findIndex((h) => h.includes('NAMA KRT'));
    const idxKues = headers.findIndex((h) => h.includes('JENIS KUESIONER'));
    const idxStatProd = headers.findIndex((h) => h.includes('STATUS PRODUKSI'));
    const idxOpProd = headers.findIndex((h) => h.includes('OPERATOR ENTRI PRODUKSI'));
    const idxStatKons = headers.findIndex((h) => h.includes('STATUS KONSUMSI'));
    const idxOpKons = headers.findIndex((h) => h.includes('OPERATOR ENTRI KONSUMSI'));

    const rows = Array.from(document.querySelectorAll('tbody tr')).filter((tr) => tr.offsetParent !== null);
    const allNameMatches = [];
    const targetName = target.namaSampel.toUpperCase();
    const targetDok = (target.dokumen || '').toUpperCase();
    const targetOp = (target.pengentri || '').trim().toUpperCase();

    for (let i = 0; i < rows.length; i += 1) {
      const cells = Array.from(rows[i].children);
      if (cells.length < 10) continue;

      const cellTxt = (idx) => (idx >= 0 && cells[idx] ? (cells[idx].textContent || '').replace(/\s+/g, ' ').trim() : '');
      const nama = cellTxt(idxNama >= 0 ? idxNama : 4).toUpperCase();
      const kues = cellTxt(idxKues >= 0 ? idxKues : 7).toUpperCase();
      const prodStatus = cellTxt(idxStatProd >= 0 ? idxStatProd : 8).toUpperCase() || 'KOSONG';
      const opProd = cellTxt(idxOpProd >= 0 ? idxOpProd : 9);
      const konsStatus = cellTxt(idxStatKons >= 0 ? idxStatKons : 10).toUpperCase() || 'KOSONG';
      const opKons = cellTxt(idxOpKons >= 0 ? idxOpKons : 11);

      if (!nama.includes(targetName)) continue;

      const dokMatch = !targetDok || !kues || kues === targetDok;
      const opMatch = Boolean(
        targetOp && (opProd.toUpperCase().includes(targetOp) || opKons.toUpperCase().includes(targetOp)),
      );

      allNameMatches.push({
        rowIndex: i,
        nama,
        kues,
        prodStatus,
        opProd,
        konsStatus,
        opKons,
        dokMatch,
        opMatch,
      });
    }

    if (allNameMatches.length <= 1) return allNameMatches;

    // Narrow down by dokumen + operator if multiple rows share the same name
    const byBoth = allNameMatches.filter((m) => m.dokMatch && m.opMatch);
    if (byBoth.length === 1) return byBoth;

    const byDok = allNameMatches.filter((m) => m.dokMatch);
    if (byDok.length === 1) return byDok;

    const byOp = allNameMatches.filter((m) => m.opMatch);
    if (byOp.length === 1) return byOp;

    return byDok.length > 0 ? byDok : allNameMatches;
  }, sample);
}

// --- Main Runner ---
async function main() {
  const opts = parseArgs(process.argv);
  const allSamples = readSamplesFromXlsx(opts.file);
  let pending = getPendingSamples(allSamples);

  if (opts.limit > 0) {
    pending = pending.slice(0, opts.limit);
  }

  console.log(`File: ${opts.file}`);
  console.log(`Mode: ${opts.mode} | Total sampel: ${allSamples.length} | Belum Clean: ${pending.length}`);

  if (pending.length === 0) {
    console.log('Semua sampel di Excel sudah berstatus Clean.');
    return;
  }

  let browser;
  try {
    browser = await chromium.connectOverCDP(opts.cdp);
  } catch (err) {
    console.error(`\nGagal terhubung ke browser pada ${opts.cdp}.`);
    console.error('Jalankan Google Chrome dulu dengan perintah:');
    console.error('  google-chrome-stable --remote-debugging-port=9222 --user-data-dir=/tmp/chrome-spdt\n');
    console.error('Lalu login SPDT NTP dan buka halaman Entri Data (/sample), kemudian jalankan bot lagi.');
    process.exit(1);
  }

  const contexts = browser.contexts();
  const pages = contexts.flatMap((c) => c.pages());
  const page = pages.find((p) => /spdt-ntp/i.test(p.url())) || pages[0];
  if (!page) {
    console.error('Tidak ditemukan tab browser yang aktif.');
    process.exit(1);
  }

  console.log(`Terhubung ke tab: ${page.url()}`);
  const listUrl = new URL('/sample', page.url()).href;
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const reportPath = `bot/output/hasil-validasi-${timestamp}.csv`;
  const latestPath = 'bot/output/latest.csv';
  const records = [];

  for (let i = 0; i < pending.length; i += 1) {
    const sample = pending[i];
    console.log(`\n[${i + 1}/${pending.length}] ${sample.namaSampel} (${sample.dokumen}, Kec ${sample.kecamatan})`);

    const rec = {
      ...sample,
      opProd: '-',
      opKons: '-',
      prodBefore: '-',
      konsBefore: '-',
      prodAfter: '-',
      konsAfter: '-',
      fixesApplied: '',
      remainingErrors: '',
      note: '',
    };

    try {
      await goToEntriData(page, listUrl, opts);
      if (i > 0 && i % opts.reloadEvery === 0) {
        console.log('  [RAM] Refresh halaman Entri Data...');
        await page.reload({ waitUntil: 'domcontentloaded' });
        await waitUntilNoSpinner(page, 20000);
        await sleep(1000);
        await ensureFiltersSelected(page, opts);
      }

      let matches = await searchAndFindSampleRow(page, sample);
      if (matches.length === 0) {
        await sleep(1500);
        matches = await searchAndFindSampleRow(page, sample);
      }
      if (matches.length === 0) {
        rec.note = 'Tidak ditemukan di daftar Entri Data';
        console.log(`  -> ${rec.note}`);
        records.push(rec);
        writeCsvReport(reportPath, records);
        writeCsvReport(latestPath, records);
        continue;
      }
      if (matches.length > 1) {
        rec.note = `Ditemukan ${matches.length} baris dengan nama & dokumen sama (cek manual)`;
        console.log(`  -> ${rec.note}`);
        records.push(rec);
        writeCsvReport(reportPath, records);
        writeCsvReport(latestPath, records);
        continue;
      }

      const m = matches[0];
      rec.opProd = m.opProd;
      rec.opKons = m.opKons;
      rec.prodBefore = m.prodStatus;
      rec.konsBefore = m.konsStatus;
      rec.prodAfter = m.prodStatus;
      rec.konsAfter = m.konsStatus;
      console.log(`  Status tabel -> Produksi: ${m.prodStatus} (${m.opProd}), Konsumsi: ${m.konsStatus} (${m.opKons})`);

      const fixLogs = [];
      const remLogs = [];

      // 1. ALWAYS open Produksi (do not trust outer status), validate & fix if errors appear
      if (opts.only === 'all' || opts.only === 'produksi') {
        console.log('  [Produksi] Membuka dokumen...');
        await page.locator('tbody tr').nth(m.rowIndex).locator('button').nth(0).click();
        await waitForDocumentTabs(page, 45000);

        if (opts.mode === 'auto-fix') {
          console.log('  [Produksi] Menekan Simpan (validasi)...');
          await clickSaveWithValidation(page, 45000);
        }

        let errInfo = await readErrorCountAndCodes(page);
        console.log(`  [Produksi] Error setelah cek: ${errInfo.badgeCount ?? '?'} (invalid input: ${errInfo.invalidInputs})`);

        if (errInfo.badgeCount === 0) {
          rec.prodAfter = 'CLEAN';
          console.log('  [Produksi] 0 error -> lanjut.');
        } else {
          const openedTab = (await clickTabByText(page, /^Blok III(\s*A)?$/))
            || (await clickTabByText(page, /Blok III/));
          if (openedTab) {
            const rowsLoaded = await waitForBlokIIIStable(page, 30000);
            console.log(`  [Produksi] Blok III termuat (${rowsLoaded} baris bulanan).`);
            for (let pass = 1; pass <= opts.maxPasses; pass += 1) {
              const res = await scanAndFixBlokIII(page, opts.mode === 'auto-fix');
              if (res.fixedCount > 0) {
                fixLogs.push(`Prod Blok III: ${res.fixedCount} baris K7/K8`);
                console.log(`  [Produksi Pass ${pass}] ${res.fixedCount} baris diperbaiki.`);
                if (opts.mode === 'auto-fix') {
                  await clickSaveWithValidation(page, 45000);
                  errInfo = await readErrorCountAndCodes(page);
                  if (errInfo.badgeCount === 0) break;
                } else {
                  break;
                }
              } else {
                break;
              }
            }
          }
          errInfo = await readErrorCountAndCodes(page);
          if (errInfo.badgeCount === 0) {
            rec.prodAfter = 'CLEAN';
          } else {
            rec.prodAfter = 'ERROR';
            remLogs.push(`Prod sisa ${errInfo.badgeCount ?? '?'} error`);
          }
        }
        await goToEntriData(page, listUrl, opts);
      }

      // 2. ALWAYS open Konsumsi (do not trust outer status), validate & fix if errors appear
      if (opts.only === 'all' || opts.only === 'konsumsi') {
        await goToEntriData(page, listUrl, opts);
        let reMatches = await searchAndFindSampleRow(page, sample);
        if (reMatches.length === 0) {
          console.log('  [Konsumsi] Baris belum muncul, mencoba cari ulang...');
          await sleep(1500);
          reMatches = await searchAndFindSampleRow(page, sample);
        }

        if (reMatches.length !== 1) {
          const msg = `Konsumsi dilewati (${reMatches.length} baris cocok saat cari ulang)`;
          console.log(`  [Konsumsi] ${msg}`);
          remLogs.push(msg);
        } else {
          console.log('  [Konsumsi] Membuka dokumen (menunggu render PrimeVue)...');
          await page.locator('tbody tr').nth(reMatches[0].rowIndex).locator('button').nth(1).click();
          await waitForDocumentTabs(page, opts.konsTimeout);

          if (opts.mode === 'auto-fix') {
            console.log('  [Konsumsi] Menekan Simpan (validasi)...');
            await clickSaveWithValidation(page, opts.konsTimeout);
          }

          let errInfo = await readErrorCountAndCodes(page);
          console.log(`  [Konsumsi] Error setelah cek: ${errInfo.badgeCount ?? '?'} (invalid input: ${errInfo.invalidInputs})`);

          if (errInfo.badgeCount === 0) {
            rec.konsAfter = 'CLEAN';
            console.log('  [Konsumsi] 0 error -> lanjut.');
          } else {
            const openedV = await clickTabByText(page, /^Blok V$/);
            if (openedV) {
              const rowsLoaded = await waitForBlokVStable(page, opts.konsTimeout);
              console.log(`  [Konsumsi] Blok V selesai render (${rowsLoaded} baris komoditas).`);
              for (let pass = 1; pass <= opts.maxPasses; pass += 1) {
                const res = await scanAndFixBlokV(page, opts.mode === 'auto-fix');
                if (res.fixedCount > 0) {
                  fixLogs.push(`Kons Blok V: ${res.fixedCount} baris pembulatan H-7`);
                  console.log(`  [Konsumsi Pass ${pass}] ${res.fixedCount} baris pembulatan diperbaiki.`);
                  if (opts.mode === 'auto-fix') {
                    await clickSaveWithValidation(page, opts.konsTimeout);
                    errInfo = await readErrorCountAndCodes(page);
                    if (errInfo.badgeCount === 0) break;
                  } else {
                    break;
                  }
                } else {
                  if (res.skipped.length > 0) {
                    remLogs.push(`Blok V skip: ${res.skipped.join('; ')}`);
                  }
                  break;
                }
              }
            }
            errInfo = await readErrorCountAndCodes(page);
            if (errInfo.badgeCount === 0) {
              rec.konsAfter = 'CLEAN';
            } else {
              rec.konsAfter = 'ERROR';
              remLogs.push(`Kons sisa ${errInfo.badgeCount ?? '?'} error`);
            }
          }
        }
      }

      rec.fixesApplied = fixLogs.join(' | ');
      rec.remainingErrors = remLogs.join(' | ');
      rec.note = opts.mode === 'dry-run' ? 'Dry-run (belum disimpan)' : 'Selesai diproses';
      if (rec.fixesApplied) console.log(`  Perbaikan: ${rec.fixesApplied}`);
      if (rec.remainingErrors) console.log(`  Sisa/Skip: ${rec.remainingErrors}`);

      // Update Excel directly when verified Clean in auto-fix mode
      if (opts.mode === 'auto-fix') {
        const prodClean = rec.prodAfter === 'CLEAN';
        const konsClean = rec.konsAfter === 'CLEAN';
        if (prodClean || konsClean) {
          await updateSampleCleanInXlsx(opts.file, sample.rowNumber, { prodClean, konsClean });
          console.log(`  [Excel] Baris ${sample.rowNumber} diperbarui (K=${konsClean ? 'Clean' : '-'}, Sub=${prodClean ? 'Clean' : '-'})`);
        }
      }
    } catch (err) {
      rec.note = `Error bot: ${err.message}`;
      console.error(`  -> ${rec.note}`);
    }

    records.push(rec);
    writeCsvReport(reportPath, records);
    writeCsvReport(latestPath, records);
  }

  console.log(`\nSelesai! Laporan tersimpan di:\n  - ${reportPath}\n  - ${latestPath}`);
  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
