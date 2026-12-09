import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import ExcelJS from 'exceljs';

/**
 * Reads an .xlsx file using Python's built-in zipfile + xml.etree (zero npm deps).
 * Returns an array of sample objects from the first sheet.
 */
export function readSamplesFromXlsx(xlsxPath) {
  const pyScript = `
import json, sys, zipfile, xml.etree.ElementTree as ET

path = sys.argv[1]
with zipfile.ZipFile(path) as z:
    ns = {'m': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
    sst = []
    if 'xl/sharedStrings.xml' in z.namelist():
        root = ET.fromstring(z.read('xl/sharedStrings.xml'))
        for si in root.findall('m:si', ns):
            sst.append(''.join(t.text or '' for t in si.findall('.//m:t', ns)))
    sroot = ET.fromstring(z.read('xl/worksheets/sheet1.xml'))
    rows = sroot.findall('.//m:sheetData/m:row', ns)

    def row_vals(r):
        out = {}
        for c in r.findall('m:c', ns):
            ref = ''.join(ch for ch in c.attrib.get('r', '') if ch.isalpha())
            t = c.attrib.get('t')
            v = c.find('m:v', ns)
            out[ref] = '' if v is None else (sst[int(v.text)] if t == 's' else (v.text or ''))
        return out

    result = []
    for idx, r in enumerate(rows[1:], start=2):
        rv = row_vals(r)
        nama = rv.get('H', '').strip()
        if not nama:
            continue
        result.append({
            'rowNumber': idx,
            'kecamatan': rv.get('A', '').strip(),
            'desa': rv.get('C', '').strip(),
            'jenisSampel': rv.get('F', '').strip(),
            'dokumen': rv.get('G', '').strip(),
            'namaSampel': nama,
            'pcl': rv.get('I', '').strip(),
            'pengentri': rv.get('M', '').strip(),
            'progressEntri': rv.get('O', '').strip(),
            'hasilValidasiK': rv.get('P', '').strip(),
            'hasilValidasiSubsektor': rv.get('Q', '').strip(),
        })
    print(json.dumps(result, ensure_ascii=False))
`;

  const raw = execFileSync('python3', ['-c', pyScript, xlsxPath], {
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
  });
  return JSON.parse(raw);
}

export function getPendingSamples(samples) {
  return samples.filter((s) => {
    const kClean = s.hasilValidasiK.toLowerCase() === 'clean';
    const subClean = s.hasilValidasiSubsektor.toLowerCase() === 'clean';
    return !(kClean && subClean);
  });
}

/**
 * Updates columns O (Progress Entri), P (Hasil Validasi K), Q (Hasil Validasi Subsektor)
 * directly in the .xlsx file when validated Clean, creating a one-time .backup.xlsx first.
 */
export async function updateSampleCleanInXlsx(xlsxPath, rowNumber, { prodClean, konsClean }) {
  if (!prodClean && !konsClean) return false;

  const backupPath = xlsxPath.replace(/\.xlsx$/i, '.backup.xlsx');
  if (!fs.existsSync(backupPath)) {
    fs.copyFileSync(xlsxPath, backupPath);
  }

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(xlsxPath);
  const ws = wb.worksheets[0];
  const row = ws.getRow(rowNumber);

  if (konsClean) row.getCell('P').value = 'Clean';
  if (prodClean) row.getCell('Q').value = 'Clean';
  if (konsClean && prodClean) row.getCell('O').value = 'Clean';

  row.commit();
  await wb.xlsx.writeFile(xlsxPath);
  return true;
}
