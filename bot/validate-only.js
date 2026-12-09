import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { chromium } from 'playwright-core';

const RESULT_SHEET_NAME = 'Hasil Validasi Bot';

function parseArgs(argv) {
  const opts = {
    file: 'Data/NOPAN.xlsx',
    cdp: 'http://127.0.0.1:9222',
    fast: false, // --fast: read status directly from /sample table without opening documents
    limit: 0,
    startRow: 1,
    reloadEvery: 6,
    konsTimeout: 60000,
    provinsi: 'KEPULAUAN BANGKA BELITUNG',
    kabkota: 'BANGKA BARAT',
    kuesioner: '[08] K',
    maxSearchRetries: 6,
  };
  for (const arg of argv.slice(2)) {
    if (arg === '--fast') opts.fast = true;
    else if (arg.startsWith('--file=')) opts.file = arg.slice(7);
    else if (arg.startsWith('--cdp=')) opts.cdp = arg.slice(6);
    else if (arg.startsWith('--limit=')) opts.limit = Number(arg.slice(8)) || 0;
    else if (arg.startsWith('--start=')) opts.startRow = Number(arg.slice(8)) || 1;
    else if (arg.startsWith('--reload-every=')) opts.reloadEvery = Number(arg.slice(15)) || 6;
    else if (arg.startsWith('--timeout=')) opts.konsTimeout = Number(arg.slice(10)) || 60000;
  }
  return opts;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function cellText(val) {
  if (val === null || val === undefined) return '';
  if (typeof val === 'object') {
    if (val.result !== undefined && val.result !== null) return String(val.result).trim();
    if (Array.isArray(val.richText)) return val.richText.map((x) => x.text || '').join('').trim();
    if (val.text !== undefined) return String(val.text).trim();
    return '';
  }
  return String(val).trim();
}

/**
 * Reads samples from either header-based Excel (adinda.xlsx) or headerless Excel (NOPAN.xlsx).
 */
async function readSamplesFlexible(xlsxPath) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(xlsxPath);
  const ws = wb.worksheets[0];

  // Detect if Row 1 is a header row
  const r1Texts = [];
  for (let c = 1; c <= 18; c += 1) {
    r1Texts.push(cellText(ws.getRow(1).getCell(c).value).toUpperCase());
  }
  const hasHeader = r1Texts.some((t) => t.includes('NAMA SAMPEL') || t.includes('KECAMATAN'));

  const samples = [];
  const startRow = hasHeader ? 2 : 1;

  for (let r = startRow; r <= ws.rowCount; r += 1) {
    const row = ws.getRow(r);
    if (hasHeader) {
      const nama = cellText(row.getCell('H').value);
      if (!nama) continue;
      samples.push({
        rowNumber: r,
        kecamatan: cellText(row.getCell('A').value),
        desa: cellText(row.getCell('C').value),
        jenisSampel: cellText(row.getCell('F').value),
        dokumen: cellText(row.getCell('G').value),
        namaSampel: nama,
        pengentri: cellText(row.getCell('M').value),
      });
    } else {
      // Headerless layout (NOPAN.xlsx): A=Kec, C=Desa, D=Jenis, E=Dokumen, F=Nama, J=Pengentri
      const nama = cellText(row.getCell('F').value);
      if (!nama) continue;
      samples.push({
        rowNumber: r,
        kecamatan: cellText(row.getCell('A').value),
        desa: cellText(row.getCell('C').value),
        jenisSampel: cellText(row.getCell('D').value),
        dokumen: cellText(row.getCell('E').value),
        namaSampel: nama,
        pengentri: cellText(row.getCell('J').value),
      });
    }
  }

  // Also check already-checked rows in RESULT_SHEET_NAME for resumability
  const doneRowNumbers = new Set();
  const resSheet = wb.getWorksheet(RESULT_SHEET_NAME);
  if (resSheet) {
    for (let r = 2; r <= resSheet.rowCount; r += 1) {
      const origRow = Number(cellText(resSheet.getRow(r).getCell(2).value));
      const statusAkhir = cellText(resSheet.getRow(r).getCell(12).value).toUpperCase();
      if (origRow > 0 && statusAkhir && statusAkhir !== 'TIDAK DITEMUKAN' && !statusAkhir.startsWith('ERROR BOT')) {
        doneRowNumbers.add(origRow);
      }
    }
  }

  return { samples, doneRowNumbers };
}

/**
 * Appends or updates a row in the new sheet "Hasil Validasi Bot" inside the same .xlsx file.
 * Creates a one-time .backup.xlsx before the first write.
 */
async function upsertResultToNewSheet(xlsxPath, record) {
  const backupPath = xlsxPath.replace(/\.xlsx$/i, '.backup.xlsx');
  if (!fs.existsSync(backupPath)) {
    fs.copyFileSync(xlsxPath, backupPath);
  }

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(xlsxPath);

  let ws = wb.getWorksheet(RESULT_SHEET_NAME);
  if (!ws) {
    ws = wb.addWorksheet(RESULT_SHEET_NAME);
    ws.addRow([
      'No',
      'Baris Asal',
      'Kecamatan',
      'Desa',
      'Dokumen',
      'Nama Sampel',
      'Pengentri',
      'Status Produksi',
      'Detail Error Produksi',
      'Status Konsumsi',
      'Detail Error Konsumsi',
      'Kesimpulan',
      'Waktu Cek',
    ]);
    ws.getRow(1).font = { bold: true };
  }

  // Find existing row for this origRow (Baris Asal) so re-runs overwrite cleanly
  let targetRowNum = -1;
  for (let r = 2; r <= ws.rowCount; r += 1) {
    const existingOrig = Number(cellText(ws.getRow(r).getCell(2).value));
    if (existingOrig === record.rowNumber) {
      targetRowNum = r;
      break;
    }
  }

  const values = [
    targetRowNum > 0 ? targetRowNum - 1 : ws.rowCount,
    record.rowNumber,
    record.kecamatan,
    record.desa,
    record.dokumen,
    record.namaSampel,
    record.pengentri,
    record.prodStatus,
    record.prodErrorDetail,
    record.konsStatus,
    record.konsErrorDetail,
    record.kesimpulan,
    record.checkedAt,
  ];

  if (targetRowNum > 0) {
    const row = ws.getRow(targetRowNum);
    values.forEach((v, idx) => { row.getCell(idx + 1).value = v; });
    row.commit();
  } else {
    ws.addRow(values);
  }

  await wb.xlsx.writeFile(xlsxPath);
}

// --- Browser Helpers (Validate-Only: NEVER modifies any field!) ---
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
  if (curText.includes(optionText.toUpperCase())) return false; // already selected

  await closeAnyOpenOverlay(page);
  await trigger.click();
  await sleep(400);

  const option = page.locator('.p-select-overlay:visible [role="option"], .p-dropdown-panel:visible [role="option"]')
    .filter({ hasText: optionText })
    .first();

  try {
    await option.waitFor({ state: 'visible', timeout: 5000 });
    await option.click();
    await sleep(800);
    await waitUntilNoSpinner(page, 15000);
    await closeAnyOpenOverlay(page);
    return true;
  } catch {
    await closeAnyOpenOverlay(page);
    return false;
  }
}

async function selectPrimeVueDropdownByLabel(page, labelText, optionMatch) {
  if (labelText === 'Jenis Kuesioner') {
    const byId = page.locator('#sample-index-kuesioner-select');
    if (await byId.count() > 0) {
      return selectPrimeVueOption(page, byId, optionMatch);
    }
  }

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

async function ensureFiltersSelected(page, opts, kecamatanCode = null) {
  await closeAnyOpenOverlay(page);
  const c1 = await selectPrimeVueDropdownByLabel(page, 'Provinsi', opts.provinsi);
  const c2 = await selectPrimeVueDropdownByLabel(page, 'Kabupaten/Kota', opts.kabkota);
  const c3 = kecamatanCode
    ? await selectPrimeVueDropdownByLabel(page, 'Kecamatan', `[${kecamatanCode}]`)
    : await selectPrimeVueDropdownByLabel(page, 'Kecamatan', 'PILIH KECAMATAN');
  const c4 = await selectPrimeVueDropdownByLabel(page, 'Jenis Kuesioner', opts.kuesioner);
  await closeAnyOpenOverlay(page);
  if (c1 || c2 || c3 || c4) {
    await waitUntilNoSpinner(page, 20000);
    await sleep(1000);
  }
}

async function goToSamplePage(page, sampleUrl, opts, { forceReload = false, kecamatanCode = null } = {}) {
  const onSamplePage = /spdt-ntp\.apps\.bps\.go\.id\/sample(\?|$|#)/i.test(page.url());
  if (!onSamplePage || forceReload) {
    await sleep(800);
    try {
      await page.goto(sampleUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    } catch {
      await sleep(2000);
      await page.goto(sampleUrl, { waitUntil: 'commit', timeout: 60000 });
    }
    await sleep(1000);
  }
  if (/\/login|sso\.bps\.go\.id/i.test(page.url())) {
    throw new Error('BELUM_LOGIN: Sesi SPDT NTP berada di halaman Login. Silakan login manual di Chrome dulu.');
  }
  await page.locator('#sample-index-search').waitFor({ state: 'visible', timeout: 60000 });
  await waitUntilNoSpinner(page, 25000);
  await sleep(700);
  await ensureFiltersSelected(page, opts, kecamatanCode);
}

async function waitForDocumentTabs(page, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ready = await page.evaluate(() => {
      const tabs = Array.from(document.querySelectorAll('[role="tab"], .p-tab, button'));
      return tabs.some((el) => el.offsetParent !== null && /Blok\s*(I-II|III|V)/i.test((el.textContent || '').trim()));
    });
    if (ready) {
      await waitUntilNoSpinner(page, Math.max(5000, deadline - Date.now()));
      await sleep(1000);
      return true;
    }
    await sleep(400);
  }
  return false;
}

async function clickSaveWithValidation(page, timeoutMs = 60000) {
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

  // Wait for server validation response & spinner settle
  await sleep(1500);
  await waitUntilNoSpinner(page, timeoutMs);
  await sleep(1200);
  return true;
}

async function readErrorSummary(page) {
  const counts = await page.evaluate(() => {
    const badge = document.querySelector('.p-badge-danger, .p-overlaybadge .p-badge, button .p-badge');
    const count = badge ? Number((badge.textContent || '').trim()) : null;
    const invalidCount = document.querySelectorAll('input.p-invalid, input[aria-invalid="true"]').length;
    return {
      badgeCount: Number.isFinite(count) ? count : null,
      invalidInputs: invalidCount,
    };
  });

  if (counts.badgeCount === 0 && counts.invalidInputs === 0) {
    return { clean: true, badgeCount: 0, invalidInputs: 0, details: '' };
  }

  // Open Daftar Error popup to read exact codes & messages
  const alreadyOpen = await page.evaluate(() =>
    Array.from(document.querySelectorAll('div, span, h2, h3')).some(
      (el) => el.offsetParent !== null && /Daftar Error/i.test((el.textContent || '').trim()),
    ),
  );

  if (!alreadyOpen) {
    await page.evaluate(() => {
      const badge = document.querySelector('.p-badge-danger, .p-overlaybadge .p-badge, button .p-badge');
      const btn = badge ? badge.closest('button') : null;
      if (btn) btn.click();
    });
    await sleep(700);
  }

  const rows = await page.evaluate(() => {
    const dialogs = Array.from(document.querySelectorAll('.p-dialog, .p-popover, [role="dialog"], div'))
      .filter((el) => el.offsetParent !== null && /Daftar Error/i.test(el.textContent || ''));
    const dlg = dialogs[dialogs.length - 1];
    if (!dlg) return [];
    const out = [];
    dlg.querySelectorAll('tbody tr').forEach((tr) => {
      const tds = Array.from(tr.children).map((td) => (td.textContent || '').replace(/\s+/g, ' ').trim());
      if (tds.length >= 4) {
        out.push(`[${tds[0]}] ${tds[3]}`);
      }
    });
    return out;
  });

  // Deduplicate error descriptions with counts (e.g. "[146] Periksa kembali... (x5)")
  const freq = new Map();
  for (const r of rows) freq.set(r, (freq.get(r) || 0) + 1);
  const details = Array.from(freq.entries())
    .map(([msg, n]) => (n > 1 ? `${msg} (x${n})` : msg))
    .join('; ');

  // Close popup
  await page.evaluate(() => {
    const dialogs = Array.from(document.querySelectorAll('.p-dialog, .p-popover, [role="dialog"], div'))
      .filter((el) => el.offsetParent !== null && /Daftar Error/i.test(el.textContent || ''));
    const dlg = dialogs[dialogs.length - 1];
    const closeBtn = dlg?.querySelector('button[aria-label="Close"], .p-dialog-close-button, button:has(.pi-times)');
    if (closeBtn) closeBtn.click();
  });

  return {
    clean: counts.badgeCount === 0 && counts.invalidInputs === 0,
    badgeCount: counts.badgeCount,
    invalidInputs: counts.invalidInputs,
    details,
  };
}

/**
 * Relentlessly searches for a sample row in /sample, retrying with Kecamatan filter,
 * pagination check, and reload until found (up to maxSearchRetries attempts).
 */
async function findSampleRowRelentlessly(page, sampleUrl, sample, opts) {
  const firstOpWord = (sample.pengentri || '').trim().split(/\s+/)[0]?.toUpperCase() || '';

  const extractMatchingRow = () => page.evaluate(({ target, opToken }) => {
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
    const targetName = target.namaSampel.toUpperCase().trim();
    const targetDok = (target.dokumen || '').toUpperCase().trim();

    const candidates = [];
    for (let i = 0; i < rows.length; i += 1) {
      const cells = Array.from(rows[i].children);
      if (cells.length < 10) continue;
      const txt = (idx) => (idx >= 0 && cells[idx] ? (cells[idx].textContent || '').replace(/\s+/g, ' ').trim() : '');
      const nama = txt(idxNama >= 0 ? idxNama : 4).toUpperCase();
      const kues = txt(idxKues >= 0 ? idxKues : 7).toUpperCase();
      const prodStatus = txt(idxStatProd >= 0 ? idxStatProd : 8).toUpperCase() || 'KOSONG';
      const opProd = txt(idxOpProd >= 0 ? idxOpProd : 9).toUpperCase();
      const konsStatus = txt(idxStatKons >= 0 ? idxStatKons : 10).toUpperCase() || 'KOSONG';
      const opKons = txt(idxOpKons >= 0 ? idxOpKons : 11).toUpperCase();

      if (!nama.includes(targetName)) continue;
      const exactName = nama === targetName;
      const dokMatch = !targetDok || !kues || kues === targetDok;
      const opMatch = Boolean(opToken && (opProd.includes(opToken) || opKons.includes(opToken)));

      // Score best match: exact name + operator + dokumen
      const score = (exactName ? 10 : 0) + (opMatch ? 5 : 0) + (dokMatch ? 3 : 0);
      candidates.push({ rowIndex: i, nama, kues, prodStatus, opProd, konsStatus, opKons, score, exactName, opMatch, dokMatch });
    }

    if (candidates.length === 0) return null;
    candidates.sort((a, b) => b.score - a.score);
    return candidates[0];
  }, { target: sample, opToken: firstOpWord });

  for (let attempt = 1; attempt <= opts.maxSearchRetries; attempt += 1) {
    // On attempt >= 3, narrow by Kecamatan code (handles short names like ALI/REJO/SERI!)
    const useKec = attempt >= 3 ? sample.kecamatan : null;
    const forceReload = attempt === 4;

    await goToSamplePage(page, sampleUrl, opts, { forceReload, kecamatanCode: useKec });
    await closeAnyOpenOverlay(page);

    const searchInput = page.locator('#sample-index-search').first();
    await searchInput.waitFor({ state: 'visible', timeout: 20000 });
    await searchInput.click();
    await searchInput.fill('');
    await sleep(250);

    const respPromise = page.waitForResponse(
      (res) => {
        const t = res.request().resourceType();
        return (t === 'xhr' || t === 'fetch') && res.status() < 500;
      },
      { timeout: 15000 },
    ).catch(() => null);

    await searchInput.fill(sample.namaSampel);
    await searchInput.press('Enter');
    await page.evaluate(() => {
      const inp = document.querySelector('#sample-index-search');
      const icon = inp?.parentElement?.querySelector('.pi-search, svg, button');
      if (icon && typeof icon.click === 'function') icon.click();
    });

    await respPromise;
    await waitUntilNoSpinner(page, 15000);
    await sleep(1200);

    // Poll up to 8s for row appearance
    const pollEnd = Date.now() + 8000;
    while (Date.now() < pollEnd) {
      const found = await extractMatchingRow();
      if (found) return found;
      await sleep(600);
    }

    // Check next page if paginated (for short names like ALI)
    const nextBtn = page.locator('button.p-paginator-next:not(:disabled)').first();
    if ((await nextBtn.count()) > 0) {
      for (let p = 0; p < 3; p += 1) {
        if ((await nextBtn.isDisabled())) break;
        await nextBtn.click();
        await sleep(1200);
        await waitUntilNoSpinner(page, 10000);
        const found = await extractMatchingRow();
        if (found) return found;
      }
    }

    console.log(`  [Cari percobaan ${attempt}/${opts.maxSearchRetries}] Belum ketemu, ulangi${useKec ? ` (Kec ${useKec})` : ''}...`);
    await sleep(1200);
  }

  return null;
}

// --- Main Validate-Only Runner ---
async function main() {
  const opts = parseArgs(process.argv);
  const { samples, doneRowNumbers } = await readSamplesFlexible(opts.file);

  let queue = samples.filter((s) => s.rowNumber >= opts.startRow && !doneRowNumbers.has(s.rowNumber));
  if (opts.limit > 0) {
    queue = queue.slice(0, opts.limit);
  }

  console.log(`File: ${opts.file}`);
  console.log(`Mode: ${opts.fast ? 'CEK STATUS CEPAT (tanpa buka dokumen / tanpa Simpan)' : 'VALIDATE-ONLY (hanya Simpan validasi, tidak mengubah angka)'}`);
  console.log(`Total sampel: ${samples.length} | Sudah dicek di sheet "${RESULT_SHEET_NAME}": ${doneRowNumbers.size} | Antrean sekarang: ${queue.length}`);

  if (queue.length === 0) {
    console.log('Semua sampel sudah selesai dicek.');
    return;
  }

  let browser;
  try {
    browser = await chromium.connectOverCDP(opts.cdp);
  } catch {
    console.error(`\nGagal terhubung ke Chrome pada ${opts.cdp}.`);
    console.error('Jalankan Chrome dulu:');
    console.error('  google-chrome-stable --remote-debugging-port=9222 --user-data-dir="$HOME/.chrome-spdt"');
    process.exit(1);
  }

  const pages = browser.contexts().flatMap((c) => c.pages());
  const page = pages.find((p) => /spdt-ntp/i.test(p.url())) || pages[0];
  if (!page) {
    console.error('Tidak ditemukan tab SPDT NTP yang aktif.');
    process.exit(1);
  }

  const sampleUrl = /spdt-ntp/i.test(page.url())
    ? new URL('/sample', page.url()).href
    : 'https://spdt-ntp.apps.bps.go.id/sample';
  console.log(`Terhubung ke tab: ${page.url()} -> target ${sampleUrl}`);

  for (let i = 0; i < queue.length; i += 1) {
    const sample = queue[i];
    console.log(`\n[${i + 1}/${queue.length}] Row ${sample.rowNumber}: ${sample.namaSampel} (${sample.dokumen}, Kec ${sample.kecamatan})`);

    const rec = {
      ...sample,
      prodStatus: '-',
      prodErrorDetail: '',
      konsStatus: '-',
      konsErrorDetail: '',
      kesimpulan: '',
      checkedAt: new Date().toLocaleString('id-ID'),
    };

    try {
      if (!opts.fast && i > 0 && i % opts.reloadEvery === 0) {
        console.log('  [RAM] Refresh halaman /sample...');
        await goToSamplePage(page, sampleUrl, opts, { forceReload: true });
      }

      // 1. Find sample row on /sample
      const matchProd = await findSampleRowRelentlessly(page, sampleUrl, sample, opts);
      if (!matchProd) {
        rec.prodStatus = 'TIDAK DITEMUKAN';
        rec.konsStatus = 'TIDAK DITEMUKAN';
        rec.kesimpulan = 'TIDAK DITEMUKAN';
        console.log('  -> Tetap tidak ditemukan setelah semua percobaan.');
        await upsertResultToNewSheet(opts.file, rec);
        continue;
      }

      if (opts.fast) {
        // Fast mode: read statuses directly from /sample table without opening heavy documents
        rec.prodStatus = matchProd.prodStatus;
        rec.prodErrorDetail = matchProd.opProd ? `Op: ${matchProd.opProd}` : '';
        rec.konsStatus = matchProd.konsStatus;
        rec.konsErrorDetail = matchProd.opKons ? `Op: ${matchProd.opKons}` : '';
        rec.kesimpulan = (rec.prodStatus === 'CLEAN' && rec.konsStatus === 'CLEAN')
          ? 'CLEAN'
          : (rec.prodStatus === 'ERROR' || rec.konsStatus === 'ERROR' ? 'ADA ERROR' : 'BELUM CLEAN');
        await upsertResultToNewSheet(opts.file, rec);
        console.log(`  [Cepat] Prod: ${rec.prodStatus} | Kons: ${rec.konsStatus} -> ${rec.kesimpulan}`);
        continue;
      }

      console.log(`  Ditemukan: ${matchProd.nama} (${matchProd.kues}) | Op: ${matchProd.opProd || matchProd.opKons}`);
      console.log('  [Produksi] Membuka & Simpan validasi...');
      await page.locator('tbody tr').nth(matchProd.rowIndex).locator('button').nth(0).click();
      await waitForDocumentTabs(page, 45000);
      await clickSaveWithValidation(page, 45000);
      const prodRes = await readErrorSummary(page);
      rec.prodStatus = prodRes.clean ? 'CLEAN' : `ERROR (${prodRes.badgeCount ?? prodRes.invalidInputs})`;
      rec.prodErrorDetail = prodRes.details;
      console.log(`  [Produksi] Hasil: ${rec.prodStatus}${prodRes.details ? ` -> ${prodRes.details}` : ''}`);

      // 2. Return to /sample, find again & validate KONSUMSI
      const matchKons = await findSampleRowRelentlessly(page, sampleUrl, sample, opts);
      if (!matchKons) {
        rec.konsStatus = 'TIDAK DITEMUKAN';
      } else {
        console.log('  [Konsumsi] Membuka (tunggu render PrimeVue) & Simpan validasi...');
        await page.locator('tbody tr').nth(matchKons.rowIndex).locator('button').nth(1).click();
        await waitForDocumentTabs(page, opts.konsTimeout);
        await clickSaveWithValidation(page, opts.konsTimeout);
        const konsRes = await readErrorSummary(page);
        rec.konsStatus = konsRes.clean ? 'CLEAN' : `ERROR (${konsRes.badgeCount ?? konsRes.invalidInputs})`;
        rec.konsErrorDetail = konsRes.details;
        console.log(`  [Konsumsi] Hasil: ${rec.konsStatus}${konsRes.details ? ` -> ${konsRes.details}` : ''}`);
      }

      rec.kesimpulan = (rec.prodStatus === 'CLEAN' && rec.konsStatus === 'CLEAN') ? 'CLEAN' : 'ADA ERROR';
      await upsertResultToNewSheet(opts.file, rec);
      console.log(`  [Excel] Ditulis ke sheet "${RESULT_SHEET_NAME}" -> ${rec.kesimpulan}`);
    } catch (err) {
      if (String(err.message).includes('BELUM_LOGIN')) {
        console.error(`\n[STOP] ${err.message}`);
        break;
      }
      rec.kesimpulan = `ERROR BOT: ${err.message.slice(0, 120)}`;
      console.error(`  -> ${rec.kesimpulan}`);
      await upsertResultToNewSheet(opts.file, rec);
    }
  }

  console.log(`\nSelesai! Lihat hasil di sheet "${RESULT_SHEET_NAME}" pada file ${opts.file}`);
  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
