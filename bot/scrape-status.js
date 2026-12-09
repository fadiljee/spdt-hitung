import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { chromium } from 'playwright-core';

const RESULT_SHEET_NAME = 'Hasil Status Scrape';
const DEFAULT_CACHE = 'bot/output/samples-cache.json';

function parseArgs(argv) {
  const opts = {
    file: 'Data/helen.xlsx',
    cdp: 'http://127.0.0.1:9222',
    cache: DEFAULT_CACHE,
    useCache: false,
    provinsi: 'KEPULAUAN BANGKA BELITUNG',
    kabkota: 'BANGKA BARAT',
    kuesioner: '[08] K',
  };
  for (const arg of argv.slice(2)) {
    if (arg === '--use-cache') opts.useCache = true;
    else if (arg.startsWith('--file=')) opts.file = arg.slice(7);
    else if (arg.startsWith('--cdp=')) opts.cdp = arg.slice(6);
    else if (arg.startsWith('--cache=')) opts.cache = arg.slice(8);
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

function normalizeName(s) {
  return String(s || '').toUpperCase().replace(/\s+/g, ' ').trim();
}

/**
 * Dynamically reads samples from any SPDT tracking Excel (helen.xlsx, adinda.xlsx, NOPAN.xlsx).
 */
async function readExcelSamples(xlsxPath) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(xlsxPath);
  const ws = wb.worksheets[0];

  const headerMap = {};
  for (let c = 1; c <= 22; c += 1) {
    const t = cellText(ws.getRow(1).getCell(c).value).toUpperCase().replace(/\s+/g, ' ');
    if (t && !headerMap[t]) headerMap[t] = c;
  }

  const colNama = headerMap['NAMA SAMPEL'] || headerMap['NAMA KRT'] || null;
  const hasHeader = Boolean(colNama);
  const samples = [];

  if (hasHeader) {
    const colKec = headerMap['KECAMATAN'] || 1;
    const colDesa = headerMap['DESA/KELURAHAN'] || headerMap['DESA'] || 3;
    const colDok = headerMap['DOKUMEN'] || headerMap['JENIS KUESIONER'] || 7;
    const colOp = headerMap['PENGENTRI'] || headerMap['OPERATOR'] || 12;

    for (let r = 2; r <= ws.rowCount; r += 1) {
      const row = ws.getRow(r);
      const nama = cellText(row.getCell(colNama).value);
      if (!nama) continue;
      samples.push({
        rowNumber: r,
        kecamatan: cellText(row.getCell(colKec).value),
        desa: cellText(row.getCell(colDesa).value),
        dokumen: cellText(row.getCell(colDok).value),
        namaSampel: nama,
        pengentri: cellText(row.getCell(colOp).value),
      });
    }
  } else {
    // Headerless layout (e.g. NOPAN.xlsx): A=Kec, C=Desa, E=Dokumen, F=Nama, J=Pengentri
    for (let r = 1; r <= ws.rowCount; r += 1) {
      const row = ws.getRow(r);
      const nama = cellText(row.getCell('F').value);
      if (!nama) continue;
      samples.push({
        rowNumber: r,
        kecamatan: cellText(row.getCell('A').value),
        desa: cellText(row.getCell('C').value),
        dokumen: cellText(row.getCell('E').value),
        namaSampel: nama,
        pengentri: cellText(row.getCell('J').value),
      });
    }
  }

  return samples;
}

// --- Browser Scraping Helpers ---
async function waitUntilNoSpinner(page, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const busy = await page.evaluate(() => {
      const spinners = document.querySelectorAll(
        '.p-datatable-mask, .p-overlay-mask, .p-progressspinner, .p-datatable-loading-overlay, .pi-spinner, [aria-busy="true"]',
      );
      return Array.from(spinners).some((el) => el.offsetParent !== null);
    });
    if (!busy) return true;
    await sleep(250);
  }
  return false;
}

async function closeAnyOpenOverlay(page) {
  const hasOverlay = await page.locator('.p-select-overlay:visible, .p-dropdown-panel:visible').count();
  if (hasOverlay > 0) {
    await page.keyboard.press('Escape');
    await sleep(200);
  }
}

async function selectPrimeVueOption(page, triggerLocator, optionText) {
  if (await triggerLocator.count() === 0) return false;
  const trigger = triggerLocator.first();
  const curText = ((await trigger.textContent()) || '').trim().toUpperCase();
  if (curText.includes(optionText.toUpperCase())) return false;

  await closeAnyOpenOverlay(page);
  await trigger.click();
  await sleep(350);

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

async function selectByLabel(page, labelText, optionMatch) {
  if (labelText === 'Jenis Kuesioner') {
    const byId = page.locator('#sample-index-kuesioner-select');
    if (await byId.count() > 0) return selectPrimeVueOption(page, byId, optionMatch);
  }
  const tagName = `scrape-dd-${labelText.replace(/[^a-z]/gi, '').toLowerCase()}`;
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
          trigger.setAttribute('data-scrape-dd', tag);
          return true;
        }
        box = box.parentElement;
      }
    }
    return false;
  }, { lbl: labelText, tag: tagName });
  if (!found) return false;
  return selectPrimeVueOption(page, page.locator(`[data-scrape-dd="${tagName}"]`), optionMatch);
}

async function readCurrentPageRows(page) {
  return page.evaluate(() => {
    const headers = Array.from(document.querySelectorAll('thead th')).map((th) =>
      (th.textContent || '').replace(/\s+/g, ' ').trim().toUpperCase(),
    );
    const idxNo = headers.findIndex((h) => h === 'NO');
    const idxNurt = headers.findIndex((h) => h.includes('NURT'));
    const idxNama = headers.findIndex((h) => h.includes('NAMA KRT'));
    const idxAlamat = headers.findIndex((h) => h.includes('ALAMAT'));
    const idxKues = headers.findIndex((h) => h.includes('JENIS KUESIONER'));
    const idxStatProd = headers.findIndex((h) => h.includes('STATUS PRODUKSI'));
    const idxOpProd = headers.findIndex((h) => h.includes('OPERATOR ENTRI PRODUKSI'));
    const idxStatKons = headers.findIndex((h) => h.includes('STATUS KONSUMSI'));
    const idxOpKons = headers.findIndex((h) => h.includes('OPERATOR ENTRI KONSUMSI'));

    const rows = Array.from(document.querySelectorAll('tbody tr')).filter((tr) => tr.offsetParent !== null);
    const out = [];
    for (const tr of rows) {
      const cells = Array.from(tr.children);
      if (cells.length < 10) continue;
      const txt = (idx) => (idx >= 0 && cells[idx] ? (cells[idx].textContent || '').replace(/\s+/g, ' ').trim() : '');
      const nama = txt(idxNama >= 0 ? idxNama : 4);
      if (!nama) continue;
      out.push({
        no: txt(idxNo >= 0 ? idxNo : 0),
        nurt: txt(idxNurt >= 0 ? idxNurt : 3),
        nama,
        alamat: txt(idxAlamat >= 0 ? idxAlamat : 5),
        kuesioner: txt(idxKues >= 0 ? idxKues : 7).toUpperCase(),
        prodStatus: txt(idxStatProd >= 0 ? idxStatProd : 8).toUpperCase() || 'KOSONG',
        opProd: txt(idxOpProd >= 0 ? idxOpProd : 9),
        konsStatus: txt(idxStatKons >= 0 ? idxStatKons : 10).toUpperCase() || 'KOSONG',
        opKons: txt(idxOpKons >= 0 ? idxOpKons : 11),
      });
    }
    return out;
  });
}

async function scrapeAllSamplePages(opts) {
  let browser;
  try {
    browser = await chromium.connectOverCDP(opts.cdp);
  } catch {
    console.error(`\nGagal terhubung ke Chrome pada ${opts.cdp}.`);
    console.error('Jalankan Chrome dulu:');
    console.error('  google-chrome-stable --remote-debugging-port=9222 --user-data-dir="$HOME/.chrome-spdt" --disable-extensions');
    console.error('Lalu login SPDT NTP sampai masuk /sample, kemudian jalankan lagi.');
    process.exit(1);
  }

  const pages = browser.contexts().flatMap((c) => c.pages());
  const page = pages.find((p) => /spdt-ntp/i.test(p.url())) || pages[0];
  if (!page) {
    console.error('Tidak ditemukan tab Chrome yang aktif.');
    process.exit(1);
  }

  const sampleUrl = /spdt-ntp/i.test(page.url())
    ? new URL('/sample', page.url()).href
    : 'https://spdt-ntp.apps.bps.go.id/sample';

  if (!/spdt-ntp\.apps\.bps\.go\.id\/sample(\?|$|#)/i.test(page.url())) {
    await page.goto(sampleUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await sleep(1000);
  }

  if (/\/login|sso\.bps\.go\.id/i.test(page.url())) {
    console.error('\n[STOP] Sesi SPDT NTP sedang di halaman Login. Silakan login manual di Chrome dulu.');
    await browser.close();
    process.exit(1);
  }

  await page.locator('#sample-index-search').waitFor({ state: 'visible', timeout: 30000 });
  await waitUntilNoSpinner(page, 20000);

  // Set filters & clear search box so ALL Bangka Barat samples are listed
  await selectByLabel(page, 'Provinsi', opts.provinsi);
  await selectByLabel(page, 'Kabupaten/Kota', opts.kabkota);
  await selectByLabel(page, 'Kecamatan', 'PILIH KECAMATAN');
  await selectByLabel(page, 'Desa/Kelurahan', 'PILIH DESA');
  await selectByLabel(page, 'Jenis Kuesioner', opts.kuesioner);
  await selectByLabel(page, 'Status Dokumen', 'PILIH STATUS');

  const searchInput = page.locator('#sample-index-search').first();
  const curSearch = (await searchInput.inputValue()).trim();
  if (curSearch !== '') {
    await searchInput.click();
    await searchInput.fill('');
    await searchInput.press('Enter');
    await sleep(1200);
    await waitUntilNoSpinner(page, 20000);
  }

  await waitUntilNoSpinner(page, 20000);
  await sleep(400);

  // Go to first page only if not already on page 1
  const firstBtn = page.locator('button.p-paginator-first').first();
  if ((await firstBtn.count()) > 0 && (await firstBtn.isEnabled())) {
    try {
      await firstBtn.click({ timeout: 4000 });
      await sleep(500);
      await waitUntilNoSpinner(page, 15000);
    } catch {
      // Already became disabled (on page 1)
    }
  }

  const scraped = [];
  const seenKeys = new Set();
  let pageNum = 1;

  while (true) {
    await waitUntilNoSpinner(page, 15000);
    const rows = await readCurrentPageRows(page);
    let added = 0;
    for (const r of rows) {
      const key = `${r.no}|${normalizeName(r.nama)}|${r.kuesioner}|${r.nurt}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        scraped.push(r);
        added += 1;
      }
    }
    process.stdout.write(`\rScraping halaman ${pageNum}... total terkumpul: ${scraped.length} baris   `);

    const nextBtn = page.locator('button.p-paginator-next').first();
    if ((await nextBtn.count()) === 0 || (await nextBtn.isDisabled())) {
      break;
    }

    const firstKeyBefore = rows[0] ? `${rows[0].no}|${rows[0].nama}` : '';
    await nextBtn.click();
    await sleep(450);
    await waitUntilNoSpinner(page, 15000);

    // Wait briefly until first row changes
    const changeDeadline = Date.now() + 8000;
    while (Date.now() < changeDeadline) {
      const checkRows = await readCurrentPageRows(page);
      const firstKeyAfter = checkRows[0] ? `${checkRows[0].no}|${checkRows[0].nama}` : '';
      if (firstKeyAfter && firstKeyAfter !== firstKeyBefore) break;
      await sleep(250);
    }

    pageNum += 1;
    if (added === 0 && pageNum > 200) break;
  }

  console.log(`\nSelesai scrape ${pageNum} halaman -> ${scraped.length} sampel.`);
  fs.mkdirSync(path.dirname(opts.cache), { recursive: true });
  fs.writeFileSync(opts.cache, JSON.stringify({ scrapedAt: new Date().toISOString(), count: scraped.length, rows: scraped }, null, 2), 'utf8');

  await browser.close();
  return scraped;
}

function matchSample(excelSample, scrapedRows) {
  const targetName = normalizeName(excelSample.namaSampel);
  const targetDok = normalizeName(excelSample.dokumen);
  const opFirst = normalizeName(excelSample.pengentri).split(' ')[0] || '';

  const candidates = [];
  for (const r of scrapedRows) {
    const rName = normalizeName(r.nama);
    if (rName !== targetName && !rName.includes(targetName) && !targetName.includes(rName)) continue;

    const exactName = rName === targetName;
    const dokMatch = !targetDok || !r.kuesioner || r.kuesioner === targetDok;
    const opMatch = Boolean(
      opFirst && (normalizeName(r.opProd).includes(opFirst) || normalizeName(r.opKons).includes(opFirst)),
    );

    const score = (exactName ? 20 : 0) + (opMatch ? 10 : 0) + (dokMatch ? 5 : 0);
    candidates.push({ row: r, score });
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0].row;
}

async function writeResultsSheet(xlsxPath, matchedRecords) {
  const backupPath = xlsxPath.replace(/\.xlsx$/i, '.backup.xlsx');
  if (!fs.existsSync(backupPath)) {
    fs.copyFileSync(xlsxPath, backupPath);
  }

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(xlsxPath);

  const existing = wb.getWorksheet(RESULT_SHEET_NAME);
  if (existing) wb.removeWorksheet(existing.id);

  const ws = wb.addWorksheet(RESULT_SHEET_NAME);
  ws.addRow([
    'No',
    'Baris Asal',
    'Kecamatan',
    'Desa',
    'Dokumen',
    'Nama Sampel',
    'Pengentri Excel',
    'Status Produksi',
    'Operator Produksi',
    'Status Konsumsi',
    'Operator Konsumsi',
    'Kesimpulan',
    'Waktu Scrape',
  ]);
  ws.getRow(1).font = { bold: true };

  matchedRecords.forEach((r, idx) => {
    ws.addRow([
      idx + 1,
      r.rowNumber,
      r.kecamatan,
      r.desa,
      r.dokumen,
      r.namaSampel,
      r.pengentri,
      r.prodStatus,
      r.opProd,
      r.konsStatus,
      r.opKons,
      r.kesimpulan,
      r.scrapedAt,
    ]);
  });

  await wb.xlsx.writeFile(xlsxPath);
}

async function main() {
  const opts = parseArgs(process.argv);
  const excelSamples = await readExcelSamples(opts.file);
  console.log(`File Excel: ${opts.file} (${excelSamples.length} sampel)`);

  let scrapedRows;
  if (opts.useCache && fs.existsSync(opts.cache)) {
    const cached = JSON.parse(fs.readFileSync(opts.cache, 'utf8'));
    scrapedRows = cached.rows || [];
    console.log(`Memakai cache scrape (${scrapedRows.length} sampel dari ${cached.scrapedAt})`);
  } else {
    scrapedRows = await scrapeAllSamplePages(opts);
  }

  const now = new Date().toLocaleString('id-ID');
  const results = [];
  let cleanCount = 0;
  let errorCount = 0;
  let otherCount = 0;
  let notFoundCount = 0;
  const errorList = [];

  for (const s of excelSamples) {
    const hit = matchSample(s, scrapedRows);
    if (!hit) {
      notFoundCount += 1;
      results.push({
        ...s,
        prodStatus: 'TIDAK DITEMUKAN',
        opProd: '',
        konsStatus: 'TIDAK DITEMUKAN',
        opKons: '',
        kesimpulan: 'TIDAK DITEMUKAN',
        scrapedAt: now,
      });
      continue;
    }

    let kesimpulan = 'BELUM CLEAN';
    if (hit.prodStatus === 'CLEAN' && hit.konsStatus === 'CLEAN') {
      kesimpulan = 'CLEAN';
      cleanCount += 1;
    } else if (hit.prodStatus === 'ERROR' || hit.konsStatus === 'ERROR') {
      kesimpulan = 'ERROR';
      errorCount += 1;
      errorList.push(`Row ${s.rowNumber} ${s.namaSampel} (${s.dokumen}): Prod=${hit.prodStatus}, Kons=${hit.konsStatus}`);
    } else {
      otherCount += 1;
    }

    results.push({
      ...s,
      prodStatus: hit.prodStatus,
      opProd: hit.opProd,
      konsStatus: hit.konsStatus,
      opKons: hit.opKons,
      kesimpulan,
      scrapedAt: now,
    });
  }

  await writeResultsSheet(opts.file, results);

  console.log('\n=== RINGKASAN HASIL SCRAPE ===');
  console.log(`Total sampel Excel : ${excelSamples.length}`);
  console.log(`CLEAN (keduanya)   : ${cleanCount}`);
  console.log(`ERROR              : ${errorCount}`);
  console.log(`Belum Clean/Kosong : ${otherCount}`);
  console.log(`Tidak ditemukan    : ${notFoundCount}`);
  console.log(`Disimpan ke sheet  : "${RESULT_SHEET_NAME}" di ${opts.file}`);

  if (errorList.length > 0) {
    console.log('\nDaftar sampel ERROR:');
    errorList.forEach((line) => console.log(`  - ${line}`));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
