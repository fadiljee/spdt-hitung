import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { readSamplesFromXlsx, getPendingSamples } from './xlsx-reader.js';

// --- CLI Args ---
function parseArgs(argv) {
  const opts = {
    file: 'Data/adinda.xlsx',
    mode: 'dry-run', // 'dry-run' | 'auto-fix'
    cdp: 'http://127.0.0.1:9222',
    limit: 0,
    only: 'all', // 'all' | 'produksi' | 'konsumsi'
    reloadEvery: 5,
    maxPasses: 2,
  };
  for (const arg of argv.slice(2)) {
    if (arg.startsWith('--file=')) opts.file = arg.slice(7);
    else if (arg.startsWith('--mode=')) opts.mode = arg.slice(7);
    else if (arg.startsWith('--cdp=')) opts.cdp = arg.slice(6);
    else if (arg.startsWith('--limit=')) opts.limit = Number(arg.slice(8)) || 0;
    else if (arg.startsWith('--only=')) opts.only = arg.slice(7);
    else if (arg.startsWith('--reload-every=')) opts.reloadEvery = Number(arg.slice(15)) || 5;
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

// --- In-Page Fixers (executed inside SPDT NTP tab via page.evaluate) ---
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
      await sleepIn(50);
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

      // Safety checks: skip comma suspect (~10x/0.1x) or decimal Rp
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
      await sleepIn(50);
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
    // Bottom-left error badge (PrimeVue badge on list icon)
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
  if (clicked) await sleep(900);
  return clicked;
}

async function clickSaveWithValidation(page) {
  // Click the green Save icon button next to "Simpan tanpa validasi" (NOT "Simpan tanpa validasi")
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
  if (clicked) {
    await sleep(2500);
  }
  return clicked;
}

async function goToEntriData(page, listUrl) {
  if (listUrl && !page.url().includes('/entri')) {
    await page.goto(listUrl, { waitUntil: 'domcontentloaded' });
    await sleep(1500);
    return;
  }
  const navClicked = await page.evaluate(() => {
    const link = Array.from(document.querySelectorAll('a, button, span')).find((el) =>
      /^entri data$/i.test((el.textContent || '').trim()),
    );
    if (link) {
      link.click();
      return true;
    }
    return false;
  });
  if (navClicked) await sleep(1500);
}

async function searchAndFindSampleRow(page, sample) {
  // Type sample name into "Cari" input on Entri Data page
  const searchInput = page.locator('input[type="text"]').last();
  await searchInput.click();
  await searchInput.fill('');
  await searchInput.fill(sample.namaSampel);
  await searchInput.press('Enter');
  await sleep(1400);

  return page.evaluate((target) => {
    const rows = Array.from(document.querySelectorAll('tbody tr')).filter((tr) => tr.offsetParent !== null);
    const matches = [];
    for (let i = 0; i < rows.length; i += 1) {
      const txt = (rows[i].textContent || '').toUpperCase();
      if (!txt.includes(target.namaSampel.toUpperCase())) continue;
      if (target.dokumen && !txt.includes(target.dokumen.toUpperCase())) continue;

      const tags = Array.from(rows[i].querySelectorAll('.p-tag, span')).map((s) => (s.textContent || '').trim().toUpperCase());
      const statusTags = tags.filter((t) => t === 'CLEAN' || t === 'ERROR');
      const buttons = rows[i].querySelectorAll('button');
      matches.push({
        rowIndex: i,
        prodStatus: statusTags[0] || 'UNKNOWN',
        konsStatus: statusTags[1] || 'UNKNOWN',
        buttonCount: buttons.length,
        rowText: txt.replace(/\s+/g, ' ').slice(0, 140),
      });
    }
    return matches;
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
    console.error('Jalankan Brave dulu dengan perintah:');
    console.error('  brave --remote-debugging-port=9222 --user-data-dir=/tmp/brave-spdt\n');
    console.error('Lalu login SPDT NTP dan buka halaman Entri Data, kemudian jalankan bot lagi.');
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
  const listUrl = page.url();
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const reportPath = `bot/output/hasil-validasi-${timestamp}.csv`;
  const latestPath = 'bot/output/latest.csv';
  const records = [];

  for (let i = 0; i < pending.length; i += 1) {
    const sample = pending[i];
    console.log(`\n[${i + 1}/${pending.length}] ${sample.namaSampel} (${sample.dokumen}, Kec ${sample.kecamatan})`);

    const rec = {
      ...sample,
      prodBefore: '-',
      konsBefore: '-',
      prodAfter: '-',
      konsAfter: '-',
      fixesApplied: '',
      remainingErrors: '',
      note: '',
    };

    try {
      await goToEntriData(page, listUrl);
      if (i > 0 && i % opts.reloadEvery === 0) {
        console.log('  [RAM] Refresh halaman Entri Data...');
        await page.reload({ waitUntil: 'domcontentloaded' });
        await sleep(1500);
      }

      const matches = await searchAndFindSampleRow(page, sample);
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
      rec.prodBefore = m.prodStatus;
      rec.konsBefore = m.konsStatus;
      rec.prodAfter = m.prodStatus;
      rec.konsAfter = m.konsStatus;
      console.log(`  Status awal -> Produksi: ${m.prodStatus}, Konsumsi: ${m.konsStatus}`);

      const fixLogs = [];
      const remLogs = [];

      // 1. Handle Produksi if ERROR
      if (m.prodStatus === 'ERROR' && (opts.only === 'all' || opts.only === 'produksi')) {
        await page.locator('tbody tr').nth(m.rowIndex).locator('button').nth(0).click();
        await sleep(2200);

        const openedTab = (await clickTabByText(page, /^Blok III(\s*A)?$/))
          || (await clickTabByText(page, /Blok III/));
        if (openedTab) {
          for (let pass = 1; pass <= opts.maxPasses; pass += 1) {
            const res = await scanAndFixBlokIII(page, opts.mode === 'auto-fix');
            if (res.fixedCount > 0) {
              fixLogs.push(`Prod Blok III: ${res.fixedCount} baris K7/K8`);
              if (opts.mode === 'auto-fix') {
                await clickSaveWithValidation(page);
              } else {
                break;
              }
            } else {
              break;
            }
          }
        }
        const errInfo = await readErrorCountAndCodes(page);
        if (errInfo.badgeCount === 0) {
          rec.prodAfter = 'CLEAN';
        } else {
          remLogs.push(`Prod sisa ${errInfo.badgeCount ?? '?'} error`);
        }
        await goToEntriData(page, listUrl);
      }

      // 2. Handle Konsumsi if ERROR
      if (m.konsStatus === 'ERROR' && (opts.only === 'all' || opts.only === 'konsumsi')) {
        const reMatches = await searchAndFindSampleRow(page, sample);
        if (reMatches.length === 1) {
          await page.locator('tbody tr').nth(reMatches[0].rowIndex).locator('button').nth(1).click();
          await sleep(2500);

          const openedV = await clickTabByText(page, /^Blok V$/);
          if (openedV) {
            for (let pass = 1; pass <= opts.maxPasses; pass += 1) {
              const res = await scanAndFixBlokV(page, opts.mode === 'auto-fix');
              if (res.fixedCount > 0) {
                fixLogs.push(`Kons Blok V: ${res.fixedCount} baris pembulatan H-7`);
                if (opts.mode === 'auto-fix') {
                  await clickSaveWithValidation(page);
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
          const errInfo = await readErrorCountAndCodes(page);
          if (errInfo.badgeCount === 0) {
            rec.konsAfter = 'CLEAN';
          } else {
            remLogs.push(`Kons sisa ${errInfo.badgeCount ?? '?'} error`);
          }
        }
      }

      rec.fixesApplied = fixLogs.join(' | ');
      rec.remainingErrors = remLogs.join(' | ');
      rec.note = opts.mode === 'dry-run' ? 'Dry-run (belum disimpan)' : 'Selesai diproses';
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
