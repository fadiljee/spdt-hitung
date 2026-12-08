# Product Requirements Document (PRD)

**Nama Produk:** SPDT NTP Validator & Auto-Balancer
**Versi Dokumen:** 1.1 (MVP, revisi lengkap)
**Target Pengguna:** Petugas Entri & Pengolah Data Survei (BPS)
**Status:** Draft siap implementasi

---

## Daftar Isi

1. Ringkasan Eksekutif
2. Latar Belakang & Masalah
3. Tujuan, Non-Tujuan & Indikator Keberhasilan
4. Persona & Skenario Penggunaan
5. Ruang Lingkup (Scope)
6. Kebutuhan Fungsional
7. Spesifikasi Logika & Rumus
8. Tech Stack & Arsitektur
9. Spesifikasi UI/UX (HTML + CSS)
10. Aturan Input, Format & Validasi
11. Penanganan Edge Case & Error
12. Kebutuhan Non-Fungsional
13. Strategi Pengujian & Acceptance Criteria
14. Struktur Proyek & Rencana Rilis
15. Risiko & Pertanyaan Terbuka
16. Glosarium
17. Riwayat Revisi

---

## 1. Ringkasan Eksekutif

SPDT NTP Validator & Auto-Balancer adalah aplikasi web ringan, berjalan sepenuhnya di browser (*client-side*, bisa offline), yang membantu petugas menyelesaikan error validasi **Kode 146** (total kuantitas tidak sesuai) dan **Kode 147** (total nilai rupiah tidak sesuai) pada **Blok V: Konsumsi Rumah Tangga** aplikasi SPDT NTP.

Aplikasi melakukan tiga hal:

1. **Mendeteksi** apakah baris data valid atau error, beserta besar selisihnya.
2. **Mendiagnosis** penyebab error (pembulatan bagi 7, salah koma, atau beda harga antarhari).
3. **Memberi angka pengganti yang tepat** dan menunjukkan *kolom mana* yang harus diubah, sehingga error hilang saat angka disalin ke SPDT NTP.

---

## 2. Latar Belakang & Masalah

### 2.1 Konteks

Pada Blok V, konsumsi rumah tangga dicatat per komoditas untuk 7 hari terakhir (H-1 s.d. H-7), yaitu Kolom (5) s.d. (18), kemudian dijumlahkan pada Kolom (19) Total dan Kolom (20) Jumlah Nilai. SPDT NTP memeriksa kesamaan penjumlahan harian dengan total.

### 2.2 Penyebab Error

| No | Penyebab | Contoh |
| --- | --- | --- |
| 1 | **Selisih pembulatan bagi 7 hari.** Konsumsi mingguan dibagi rata menghasilkan desimal berulang. | 1 ÷ 7 = 0,1428…, ditulis 0,14 × 7 = 0,98 ≠ 1 |
| 2 | **Salah ketik desimal/koma** (meleset faktor 10). | `5` seharusnya `0,5`; `16,1` seharusnya `161` |
| 3 | **Harga satuan berbeda antarhari.** Total nilai tidak bisa dihitung dari satu harga rata-rata. | Hari 1 Rp12.000/0,3 kg, hari 7 Rp14.000/0,4 kg |
| 4 | **Tertukar kolom saat perbaikan.** Angka penyeimbang H-7 (K17/K18) dimasukkan ke Total (K19/K20). | Mengubah K19 padahal seharusnya K17 |

### 2.3 Dampak

- Waktu *cleaning* data terbuang karena trial-and-error menghitung manual.
- Risiko angka berubah makna (misal salah koma) saat dipaksakan lolos validasi.
- Inkonsistensi antarpetugas dalam menentukan kolom yang diubah.

---

## 3. Tujuan, Non-Tujuan & Indikator Keberhasilan

### 3.1 Tujuan

- **G1.** Menghasilkan angka pengganti yang **100% lolos** validasi 146 & 147 jika diterapkan sesuai petunjuk.
- **G2.** Memangkas waktu perbaikan satu baris error menjadi **di bawah 15 detik**.
- **G3.** Menghilangkan kesalahan tertukar kolom lewat penandaan visual yang tegas.
- **G4.** Berjalan **tanpa server**, tanpa instalasi, dan tanpa mengirim data responden ke luar perangkat.

### 3.2 Non-Tujuan (di luar MVP)

- Bukan pengganti SPDT NTP dan tidak terhubung langsung (tanpa API/otomasi ke SPDT NTP).
- Tidak menyimpan data responden secara permanen.
- Tidak memvalidasi seluruh blok kuesioner (hanya Blok V pada MVP).
- Tidak menentukan *kebenaran substantif* data (hanya konsistensi aritmatika).

### 3.3 Indikator Keberhasilan

| Metrik | Target |
| --- | --- |
| Akurasi: angka pengganti lolos validasi | 100% pada seluruh test case |
| Waktu rata-rata memperbaiki satu baris | < 15 detik |
| Ukuran aplikasi | < 150 KB total, tanpa dependensi runtime |
| Waktu muat awal (laptop kantor) | < 1 detik |
| Kepuasan petugas uji coba (skala 1–5) | ≥ 4 |

---

## 4. Persona & Skenario Penggunaan

### 4.1 Persona

**Petugas Entri/Pengolah Data (utama).** Mengentri dan membersihkan data kuesioner di SPDT NTP, berulang kali menemui Kode 146/147. Bekerja di laptop/desktop, sering membuka dua jendela berdampingan. Tidak terbiasa dengan rumus; butuh jawaban langsung ("ubah kolom ini jadi angka ini").

**Pengawas/Pemeriksa (sekunder).** Memeriksa ulang baris yang sudah diperbaiki dan ingin memastikan perubahan wajar (tidak menyembunyikan salah koma).

### 4.2 User Stories

| ID | Sebagai… | Saya ingin… | Agar… |
| --- | --- | --- | --- |
| US-1 | Petugas | memasukkan angka K5–K20 dari baris yang error | tahu apakah error 146/147 dan berapa selisihnya |
| US-2 | Petugas | diberi angka pengganti untuk H-7 | error hilang tanpa mengubah total kuesioner |
| US-3 | Petugas | diberi alternatif mengganti Total (K19/K20) | bisa memilih bila rincian harian yang benar |
| US-4 | Petugas | diperingatkan jika ada indikasi salah koma | tidak sekadar "memaksa lolos" |
| US-5 | Petugas | cukup memasukkan total mingguan dan mendapat rincian 7 hari | mempercepat entri dari kuesioner |
| US-6 | Petugas | menyalin angka per sel atau per baris dengan 1 klik | memindahkan angka ke SPDT NTP tanpa salah ketik |
| US-7 | Petugas | mengetik koma maupun titik desimal | tidak terhambat format |
| US-8 | Pemeriksa | melihat jejak perhitungan (selisih, rumus singkat) | memverifikasi perubahan |

---

## 5. Ruang Lingkup (Scope)

### 5.1 MVP (Versi 1.0)

1. **Mode 1: Error Solver & Rekonsiliasi Blok V** (Kode 146 & 147).
2. **Mode 2: Auto-Generator Bagi Rata 7 Hari.**
3. **Smart Input & Copy Helper.**

### 5.2 Fase 2

- **Validator Lintas Blok (Kode 078, Blok III & IV):** hubungan *Status Lahan (B3K12)*, *Status Pengelolaan (B3K13)*, dan rincian *Pajak/PBB* di Blok IV, termasuk konversi satuan `000 Rp`.
- **Riwayat Sesi (Local Storage)** dengan opsi hapus & tanpa data identitas responden.
- **Mode Batch:** tempel banyak baris dari spreadsheet, hasil dalam tabel.
- **Ekspor hasil** ke CSV.
- **Tema gelap** dan pengaturan format salin.

---

## 6. Kebutuhan Fungsional

### 6.1 Mode 1: Perbaiki Error (Rekonsiliasi)

| ID | Kebutuhan | Prioritas |
| --- | --- | --- |
| FR-1.1 | Grid input 7 hari × (Jumlah, Nilai) + Total (K19) + Jumlah Nilai (K20), label kolom (5)–(20). | Wajib |
| FR-1.2 | Perhitungan otomatis (*live*) saat input berubah, tanpa tombol "Hitung". | Wajib |
| FR-1.3 | Badge status: VALID, ERROR 146, ERROR 147, atau ERROR 146 & 147, beserta selisih bertanda (+/−). | Wajib |
| FR-1.4 | **Opsi A:** kunci K19 & K20, hitung K17 & K18 baru. | Wajib |
| FR-1.5 | **Opsi B:** kunci K5–K18, hitung K19 & K20 baru. | Wajib |
| FR-1.6 | **Opsi C:** peringatan anomali kelipatan 10 dan ketimpangan harga satuan. | Wajib |
| FR-1.7 | Diagnosis otomatis dan opsi yang direkomendasikan diberi label "Disarankan". | Wajib |
| FR-1.8 | Opsi A dinyatakan **tidak berlaku** bila hasil K17/K18 negatif; tampilkan alasan. | Wajib |
| FR-1.9 | Sorot sel harian yang dicurigai salah koma. | Wajib |
| FR-1.10 | Kotak hasil membedakan jelas kolom **H-7 (K17/K18)** dan **Total (K19/K20)** lewat label dan warna. | Wajib |
| FR-1.11 | Tombol **Terapkan ke form** (opsional) untuk memasukkan angka solusi ke grid sehingga badge menjadi VALID. | Sebaiknya |

### 6.2 Mode 2: Generator Bagi Rata 7 Hari

| ID | Kebutuhan | Prioritas |
| --- | --- | --- |
| FR-2.1 | Input: Total Jumlah (K19) dan Total Nilai Rp (K20). | Wajib |
| FR-2.2 | Output: H-1..H-6 (nilai dasar) dan H-7 (penyeimbang) untuk Jumlah dan Nilai. | Wajib |
| FR-2.3 | Hasil dijamin `Σ jumlah = K19` dan `Σ nilai = K20`. | Wajib |
| FR-2.4 | Penanganan total sangat kecil (lihat 7.3). | Wajib |
| FR-2.5 | Tampilkan baris "cek" hasil penjumlahan 7 hari = total. | Wajib |

### 6.3 Smart Input & Copy Helper

| ID | Kebutuhan | Prioritas |
| --- | --- | --- |
| FR-3.1 | Terima koma atau titik sebagai desimal; deteksi ambigu (lihat Bab 10). | Wajib |
| FR-3.2 | Pemisah ribuan otomatis pada kolom nilai Rupiah. | Wajib |
| FR-3.3 | Tombol Salin per sel dan Salin seluruh baris (dipisah tab, urutan K5→K20). | Wajib |
| FR-3.4 | Umpan balik "Tersalin ✓" selama ±1,5 detik. | Wajib |
| FR-3.5 | Navigasi `Tab`, `Shift+Tab`, `Enter` (pindah ke sel berikutnya). | Wajib |
| FR-3.6 | Tombol **Reset Form** satu klik. | Wajib |

---

## 7. Spesifikasi Logika & Rumus

### 7.1 Representasi Angka (penting)

Seluruh perhitungan memakai **bilangan bulat berskala**, bukan float, untuk menghindari galat biner (contoh: `0.1 + 0.2 = 0.30000000000000004`).

- **Jumlah** disimpan sebagai bilangan bulat *centi-unit* (× 100). `0,14` → `14`.
- **Nilai (Rp)** disimpan sebagai bilangan bulat rupiah.
- Konversi ke tampilan hanya di lapisan UI.

Asumsi: Jumlah paling banyak **2 digit desimal** (sesuai 7.3). Jika pengguna mengetik lebih, tampilkan peringatan dan bulatkan ke 2 desimal.

### 7.2 Validasi Dasar

- **Kode 146:** `Total_hitung = K5 + K7 + K9 + K11 + K13 + K15 + K17`. Error jika `Total_hitung ≠ K19`.
- **Kode 147:** `Nilai_hitung = K6 + K8 + K10 + K12 + K14 + K16 + K18`. Error jika `Nilai_hitung ≠ K20`.

**Konvensi selisih (tetap, dipakai di seluruh aplikasi):**

```
selisih = hitung − total
```

Selisih negatif berarti penjumlahan harian *kurang* dari total; positif berarti *lebih*.

### 7.3 Algoritma Bagi Rata 7 Hari (Generator & Opsi A)

**Jumlah (satuan centi):**

```
T = total jumlah (centi)
Hdasar = round(T / 7)            // half-up
H7     = T − 6 × Hdasar
```

**Nilai (Rp):**

```
N = total nilai (Rp)
Ndasar = round(N / 7 / 100) × 100  // ratusan terdekat
N7     = N − 6 × Ndasar
```

**Aturan pengaman:**

1. Jika `H7 ≤ 0` (total sangat kecil), turunkan `Hdasar` satu langkah (floor) sampai `H7 > 0`. Jika tetap tidak memungkinkan (`T < 7` centi, mis. `0,05`), gunakan strategi **sebar per sentisatuan**: bagikan `T` centi satu-satu ke hari-hari, sehingga sebagian hari bernilai `0,01` dan sisanya `0`. Tampilkan catatan "total terlalu kecil untuk dibagi rata".
2. Jika `N7 ≤ 0` atau `N < 700`, turunkan `Ndasar` ke kelipatan 100 di bawahnya; bila masih tidak memungkinkan, bulatkan ke rupiah terdekat (kelipatan 1) dan beri catatan.
3. Jika `Hdasar = 0` namun `T > 0`, beri peringatan bahwa hari bernilai 0 dapat ditafsirkan "tidak mengonsumsi".

> **Catatan konsistensi:** Dengan aturan `round` di atas, total `0,25` menghasilkan `Hdasar = 0,04` dan `H7 = 0,01` (bukan `0,03`/`0,07` seperti pada draf awal). Lihat Bab 13 (TC-4). Kedua pilihan lolos validasi; *round* dipilih karena menghasilkan selisih H-7 terhadap hari lain yang lebih kecil (0,03 vs 0,04).

### 7.4 Opsi Solusi pada Mode 1

**Opsi A, Pertahankan Total Mingguan** (disarankan untuk selisih pembulatan):

```
K17_baru = K19 − (K5 + K7 + K9 + K11 + K13 + K15)
K18_baru = K20 − (K6 + K8 + K10 + K12 + K14 + K16)
```

- Hanya dihitung untuk bagian yang error (146 → K17, 147 → K18).
- **Tidak berlaku** bila hasil < 0.
- **Peringatan** bila K17_baru menyimpang > 50% dari rata-rata H-1..H-6 (indikasi bukan sekadar pembulatan).

**Opsi B, Pertahankan Rincian Harian:**

```
K19_baru = K5 + K7 + K9 + K11 + K13 + K15 + K17
K20_baru = K6 + K8 + K10 + K12 + K14 + K16 + K18
```

**Opsi C, Deteksi Anomali:**

- *Harga satuan harian* `p_d = Nilai_d ÷ Jumlah_d` (hanya hari dengan jumlah > 0).
- **Anomali koma:** hari `d` ditandai bila `p_d` atau `Jumlah_d` berbeda ≈ 10× atau 0,1× (toleransi ±15%) terhadap **median** hari lain. Pesan contoh: *"Cek H-2: `5` kemungkinan `0,5`"*.
- **Ketimpangan harga:** bila `max(p) ÷ min(p) > 1,25` (ambang dapat diatur), tandai sebagai beda harga antarhari.
- Opsi C hanya **memperingatkan**; tidak mengubah angka otomatis.

### 7.5 Heuristik Diagnosis (urutan evaluasi)

| Prioritas | Kondisi | Diagnosis | Tindakan |
| --- | --- | --- | --- |
| 1 | `Selisih = 0` pada 146 dan 147 | Valid | Badge hijau |
| 2 | Ada hari terindikasi kelipatan 10× (Opsi C) | Kemungkinan salah koma | Sorot sel, tampilkan peringatan **sebelum** Opsi A/B |
| 3 | `|selisih| ≤ 5%` dari total **dan** H-1..H-6 seragam | Selisih pembulatan bagi 7 | Rekomendasi **Opsi A** |
| 4 | Harga satuan tiap hari konsisten tetapi total nilai berbeda | Beda harga beli antarhari | Rekomendasi **Opsi B** (ubah K20) |
| 5 | Lainnya | Tidak terklasifikasi | Tampilkan Opsi A & B netral, tanpa rekomendasi |

"Seragam" = seluruh nilai H-1..H-6 yang terisi identik (setelah pembulatan 2 desimal untuk jumlah, ratusan untuk nilai).

### 7.6 Pseudocode Inti

```js
// Semua angka sudah berupa integer (jumlah dalam centi, nilai dalam rupiah)
function validate(row) {
  const sumQty = sum(row.qty.slice(0, 7));
  const sumVal = sum(row.val.slice(0, 7));
  return {
    diff146: sumQty - row.totalQty,
    diff147: sumVal - row.totalVal,
  };
}

function optionA(row) {
  const qty7 = row.totalQty - sum(row.qty.slice(0, 6));
  const val7 = row.totalVal - sum(row.val.slice(0, 6));
  return { qty7, val7, valid: qty7 >= 0 && val7 >= 0 };
}

function optionB(row) {
  return { totalQty: sum(row.qty), totalVal: sum(row.val) };
}

function split7(total, step) {            // step=1 (centi) atau 100 (ratusan Rp)
  let base = Math.round(total / 7 / step) * step;
  let last = total - 6 * base;
  while (last <= 0 && base >= step) { base -= step; last = total - 6 * base; }
  return { base, last };
}
```

---

## 8. Tech Stack & Arsitektur

### 8.1 Rekomendasi Stack

Karena UI diminta **HTML + CSS saja** dan seluruh logika harus jalan offline di browser, perhitungan memakai **JavaScript vanilla (ES2020+, ES Modules)** tanpa framework dan tanpa library runtime.

| Lapisan | Pilihan | Alasan |
| --- | --- | --- |
| Antarmuka | **HTML5 + CSS3** (CSS Grid, Flexbox, CSS variables) | Sesuai permintaan, ringan, tanpa build |
| Logika perhitungan | **JavaScript vanilla (ES Modules)** | Satu-satunya bahasa yang berjalan native di browser; tanpa dependensi |
| Presisi angka | **Aritmetika integer berskala** (centi-unit & rupiah) | Menghindari galat floating point tanpa library tambahan |
| Penyalinan | `navigator.clipboard.writeText` + fallback `document.execCommand('copy')` | Kompatibel hingga browser lama kantor |
| Penyimpanan (Fase 2) | `localStorage` | Tanpa server, mudah dihapus |
| Pengujian logika | **Vitest** atau `node:test` (bawaan Node.js) pada modul murni | Modul kalkulasi bebas DOM sehingga mudah diuji |
| Distribusi | File statis (`index.html`, `style.css`, `app.js`) atau satu file hasil gabungan | Cukup dibuka dengan klik ganda / flash disk |

### 8.2 Alternatif yang Dipertimbangkan

| Alternatif | Kelebihan | Alasan tidak dipilih untuk MVP |
| --- | --- | --- |
| **Big.js / decimal.js** | Presisi desimal otomatis | Menambah dependensi; aritmetika integer sudah cukup untuk 2 desimal |
| **React + Vite** | Komponen terstruktur | Butuh build tool, melampaui kebutuhan "HTML CSS saja" |
| **Python/Flask** | Mudah menulis logika | Perlu server, bertentangan dengan syarat privasi & offline |
| **WebAssembly** | Cepat | Berlebihan untuk operasi aritmetika sederhana |

> Jika kelak jumlah desimal bertambah (lebih dari 2) atau perlu batch ribuan baris, evaluasi ulang penggunaan Big.js.

### 8.3 Arsitektur Modul

Pemisahan tegas antara logika murni dan antarmuka:

```
┌─────────────────────────────────────────────┐
│ UI (index.html + style.css)                 │
│  grid input, badge, kartu opsi, tombol salin │
└───────────────▲─────────────────────────────┘
                │ event & render
┌───────────────┴─────────────────────────────┐
│ app.js  (controller)                        │
│  baca input → panggil core → render hasil   │
└───────────────▲─────────────────────────────┘
                │ fungsi murni
┌───────────────┴─────────────────────────────┐
│ core/  (tanpa DOM, 100% teruji)             │
│  parse.js   : parser & formatter angka      │
│  validate.js: cek 146/147                   │
│  balance.js : split7, opsi A, opsi B        │
│  diagnose.js: heuristik & opsi C            │
└─────────────────────────────────────────────┘
```

### 8.4 Model Data

```js
// Satu baris Blok V (internal, bilangan bulat)
{
  qty:      [q1, q2, q3, q4, q5, q6, q7],  // centi-unit (0,14 → 14)
  val:      [v1, v2, v3, v4, v5, v6, v7],  // rupiah
  totalQty: Number,                         // K19 (centi)
  totalVal: Number                          // K20 (rupiah)
}

// Hasil analisis
{
  status: { e146: Boolean, e147: Boolean, diff146: Number, diff147: Number },
  diagnosis: "ROUNDING" | "COMMA_SUSPECT" | "PRICE_DIFF" | "UNKNOWN" | "VALID",
  options: { A: {...}, B: {...} },
  warnings: [{ cell: "H-2", message: "..." }]
}
```

Pemetaan sel ke kolom SPDT:

| Hari | Jumlah | Nilai |
| --- | --- | --- |
| H-1 | K5 | K6 |
| H-2 | K7 | K8 |
| H-3 | K9 | K10 |
| H-4 | K11 | K12 |
| H-5 | K13 | K14 |
| H-6 | K15 | K16 |
| H-7 | K17 | K18 |
| Total | K19 | K20 |

---

## 9. Spesifikasi UI/UX (HTML + CSS)

### 9.1 Prinsip

- Tampilan menyerupai tabel SPDT NTP agar petugas mudah mencocokkan posisi.
- Satu layar, tanpa scroll berlebihan, cocok *split-screen* (lebar efektif ≥ 640 px).
- Hasil muncul langsung di bawah input; tidak ada pindah halaman.
- Warna dipakai sebagai penanda makna *dan* disertai teks/ikon (tidak hanya warna).

### 9.2 Wireframe (Mode 1)

```
┌──────────────────────────────────────────────────────────────┐
│ SPDT NTP Validator                          [ Reset Form ]   │
│ [ 1. Perbaiki Error ]  [ 2. Bagi Rata 7 Hari ]               │
├──────────────────────────────────────────────────────────────┤
│ Komoditas (opsional): [ Bawang Merah          ]              │
│                                                              │
│        H-1    H-2    H-3    H-4    H-5    H-6    H-7  Total  │
│ Jml    (5)    (7)    (9)    (11)   (13)   (15)   (17)  (19)  │
│       [   ]  [   ]  [   ]  [   ]  [   ]  [   ]  [   ] [   ]  │
│ Nilai  (6)    (8)    (10)   (12)   (14)   (16)   (18)  (20)  │
│       [   ]  [   ]  [   ]  [   ]  [   ]  [   ]  [   ] [   ]  │
├──────────────────────────────────────────────────────────────┤
│ ● ERROR KODE 146 — Selisih: −0,02                            │
│ Diagnosis: Selisih pembulatan bagi 7 hari                    │
│                                                              │
│ ┌ OPSI A  (Disarankan) ───────────────────────────────────┐  │
│ │ Ubah H-7 (K17) → [ 0,16 ] [Salin]   Total (K19) tetap 1 │  │
│ └─────────────────────────────────────────────────────────┘  │
│ ┌ OPSI B ─────────────────────────────────────────────────┐  │
│ │ Ubah Total (K19) → [ 0,98 ] [Salin]                      │  │
│ └─────────────────────────────────────────────────────────┘  │
│ ⚠ OPSI C: Cek H-2, `5` kemungkinan `0,5`                     │
└──────────────────────────────────────────────────────────────┘
```

### 9.3 Komponen

| Komponen | Spesifikasi |
| --- | --- |
| **Tab mode** | Dua tombol bergaya tab, status aktif jelas, dapat diakses keyboard (`role="tablist"`). |
| **Grid input** | Dua baris (Jumlah, Nilai) × 9 kolom. Header berisi `H-n` dan nomor kolom `(5)`–`(20)`. Kolom Total diberi latar berbeda dan garis pemisah vertikal. |
| **Sel input** | `<input type="text" inputmode="decimal">`, rata kanan, huruf monospace, fokus dengan outline tebal. |
| **Badge status** | Hijau `VALID, 0 Error`; merah `ERROR KODE 146`, `147`, atau `146 & 147` dengan selisih bertanda. |
| **Kartu opsi** | Tiap opsi satu kartu; opsi yang disarankan diberi pita "Disarankan". |
| **Kotak target kolom** | Dua gaya terpisah: **biru** untuk *H-7 (K17/K18)*, **oranye** untuk *Total (K19/K20)*, masing-masing dengan label tegas "UBAH DI KOLOM H-7" / "UBAH DI KOLOM TOTAL". |
| **Peringatan anomali** | Kotak kuning dengan ikon ⚠ dan sel terkait diberi garis tepi kuning. |
| **Tombol Salin** | Ikon + teks "Salin"; berubah menjadi "Tersalin ✓" sesaat. |
| **Toast/aria-live** | Wilayah `aria-live="polite"` untuk pengumuman status hasil. |

### 9.4 Design Token (CSS Variables)

```css
:root {
  --bg: #f5f7fa;
  --surface: #ffffff;
  --text: #1c2430;
  --muted: #5b6676;
  --border: #d5dbe3;

  --ok: #1a7f4b;       --ok-bg: #e6f5ec;
  --err: #c62828;      --err-bg: #fdeaea;
  --warn: #8a5a00;     --warn-bg: #fff4d6;

  --h7: #1456b8;       --h7-bg: #e8f0fd;     /* kolom H-7 (K17/K18) */
  --total: #b85500;    --total-bg: #fff0e1;  /* kolom Total (K19/K20) */

  --radius: 8px;
  --font-ui: system-ui, "Segoe UI", Roboto, sans-serif;
  --font-num: ui-monospace, "Cascadia Mono", Consolas, monospace;
}

@media (prefers-color-scheme: dark) {
  :root {
    --bg: #12171f; --surface: #1b222c; --text: #e8edf3;
    --muted: #9aa6b6; --border: #2e3846;
    --ok: #5fd08f;  --ok-bg: #12301f;
    --err: #ff8a8a; --err-bg: #3a1717;
    --warn: #ffd37a; --warn-bg: #3a2c0a;
    --h7: #8db8ff;  --h7-bg: #14264a;
    --total: #ffb26b; --total-bg: #3a2108;
  }
}
```

### 9.5 Aturan Layout CSS

- Grid input: `display: grid; grid-template-columns: 80px repeat(9, minmax(64px, 1fr));`
- Lebar maksimum kontainer 960 px, tengah halaman; pada layar < 700 px grid dapat di-*scroll* horizontal di dalam wadahnya sendiri (`overflow-x: auto`), bukan pada seluruh halaman.
- Ukuran sentuh minimal 40 × 40 px untuk tombol.
- Gunakan `font-variant-numeric: tabular-nums` agar digit sejajar.
- Cetak: sembunyikan tombol, tampilkan hanya hasil (`@media print`).

### 9.6 Keadaan (States)

| State | Perilaku |
| --- | --- |
| Kosong | Panel hasil berisi petunjuk singkat; tidak menampilkan badge. |
| Sebagian terisi | Hitung dengan sel kosong dianggap `0`; tampilkan catatan "N sel kosong dianggap 0". |
| Valid | Badge hijau, opsi disembunyikan, tampilkan "Tidak ada yang perlu diubah". |
| Error | Badge merah, kartu opsi, diagnosis. |
| Input tidak valid | Sel diberi garis merah + pesan di bawah sel; sel tidak ikut dihitung sampai diperbaiki. |
| Berhasil salin | Tombol berubah "Tersalin ✓" ±1,5 detik. |

### 9.7 Interaksi Keyboard

| Tombol | Aksi |
| --- | --- |
| `Tab` / `Shift+Tab` | Pindah sel (urutan: baris Jumlah lalu Nilai, atau urutan kolom SPDT, dapat dipilih; bawaan: urutan kolom K5→K20) |
| `Enter` | Pindah ke sel berikutnya (sama seperti Tab) |
| `Ctrl+Shift+C` (opsional) | Salin angka pengganti utama |
| `Esc` | Hapus isi sel yang sedang aktif |

### 9.8 Aksesibilitas

- Semua input memiliki `<label>` (boleh tersembunyi secara visual) berbunyi mis. "Jumlah H-1, kolom 5".
- Kontras teks ≥ 4,5:1 (WCAG AA) pada kedua tema.
- Status error tidak hanya diwakili warna; ada ikon dan teks.
- Hasil diumumkan lewat `aria-live`.

### 9.9 Mode 2 (Generator), Wireframe

```
Total Jumlah (K19): [ 0,25 ]     Total Nilai Rp (K20): [ 4.200 ]

        H-1   H-2   H-3   H-4   H-5   H-6   H-7 (penyeimbang)  Total
Jml     0,04  0,04  0,04  0,04  0,04  0,04  0,01               0,25 ✓
Nilai   600   600   600   600   600   600   600                4.200 ✓

[ Salin Baris Lengkap ]   [ Salin per Sel ]
```

Sel H-7 diberi warna biru (`--h7`) agar konsisten dengan Mode 1.

---

## 10. Aturan Input, Format & Validasi

### 10.1 Parser Angka

| Input pengguna | Interpretasi |
| --- | --- |
| `0,5` | 0,5 (koma = desimal) |
| `0.5` | 0,5 (titik = desimal) |
| `12.600` pada kolom **Nilai Rp** | 12600 (titik = ribuan, karena Rupiah tanpa desimal) |
| `12,600` pada kolom Nilai | 12600 (koma = ribuan bila 3 digit setelahnya) |
| `1.234,56` | 1234,56 |
| `1,234.56` | 1234,56 |
| Spasi, `Rp`, huruf | Diabaikan/dihapus; jika sisa bukan angka → input tidak valid |

**Aturan ambiguitas:**

- Pada kolom **Nilai (Rp)**: titik/koma yang diikuti tepat 3 digit dianggap pemisah ribuan.
- Pada kolom **Jumlah**: titik/koma tunggal dianggap pemisah desimal; jika diikuti tepat 3 digit dan angka sebelum ≥ 1, tampilkan konfirmasi ringan ("Maksud Anda 1,234 atau 1.234?").
- Angka negatif ditolak.

### 10.2 Format Tampilan

- Jumlah: desimal koma, maksimal 2 digit (`0,14`).
- Nilai: pemisah ribuan titik (`12.600`).
- Format salin (default): angka **tanpa pemisah ribuan**, desimal memakai koma (`12600`, `0,16`). Pengguna dapat mengubah di Pengaturan (lihat Pertanyaan Terbuka Q1).

### 10.3 Batas

- Jumlah: 0 – 999.999,99.
- Nilai: 0 – 999.999.999.
- Maksimal 2 digit desimal pada Jumlah.

---

## 11. Penanganan Edge Case & Error

| Kasus | Perilaku |
| --- | --- |
| Semua sel kosong | Tampilkan petunjuk, tanpa badge. |
| K19 atau K20 kosong | Tandai belum lengkap; Opsi A dinonaktifkan, Opsi B tetap tampil. |
| Hari dengan Jumlah = 0 tapi Nilai > 0 (atau sebaliknya) | Peringatan "Jumlah dan nilai tidak konsisten pada H-n"; dikecualikan dari perhitungan harga satuan. |
| Opsi A menghasilkan angka negatif | Opsi A ditandai "Tidak berlaku" + alasan; sarankan Opsi B atau periksa salah koma. |
| H-7 hasil Opsi A menyimpang jauh dari rata-rata | Peringatan: kemungkinan bukan pembulatan. |
| Total sangat kecil (< 0,07) | Terapkan aturan pengaman 7.3, tampilkan catatan. |
| Total kuantitas nol | Semua hari 0; tampilkan Valid. |
| Lebih dari 2 desimal | Dibulatkan ke 2 desimal, tampilkan peringatan. |
| Clipboard tidak diizinkan | Fallback `execCommand`; bila gagal, pilih teks otomatis dan tampilkan "Tekan Ctrl+C". |
| JavaScript nonaktif | Tampilkan pesan `<noscript>` bahwa aplikasi butuh JavaScript. |

---

## 12. Kebutuhan Non-Fungsional

| Kategori | Kebutuhan |
| --- | --- |
| **Privasi** | Tidak ada pengiriman data ke jaringan. Tanpa analytics, tanpa CDN eksternal, tanpa font dari internet. Disarankan menambahkan `Content-Security-Policy` (`default-src 'self'`) bila di-hosting. |
| **Offline** | Seluruh aset lokal; dapat dibuka via `file://`. Opsional Service Worker pada Fase 2. |
| **Performa** | Hitung ulang < 50 ms setiap perubahan input. |
| **Ukuran** | Total aset < 150 KB. |
| **Kompatibilitas** | Chrome/Edge/Firefox 2 versi mayor terakhir; fungsi inti tetap berjalan pada Chrome ≥ 80. |
| **Responsivitas** | Optimal pada lebar ≥ 640 px (split-screen); tetap dapat dipakai pada ponsel. |
| **Aksesibilitas** | WCAG 2.1 AA (Bab 9.8). |
| **Keandalan** | Modul `core/` bebas efek samping dan terliput pengujian otomatis. |
| **Pemeliharaan** | Ambang heuristik (5%, 15%, 1,25×) disimpan sebagai konstanta terpusat di `core/config.js`. |
| **Bahasa** | Antarmuka Bahasa Indonesia. |

---

## 13. Strategi Pengujian & Acceptance Criteria

### 13.1 Skenario Utama

Konvensi selisih: `hitung − total`. Seluruh nilai diperiksa ulang secara aritmetika.

| No | Skenario | Input | Output yang Diharapkan |
| --- | --- | --- | --- |
| **TC-1** | Pembulatan bagi 7 (Bawang Merah) | Jumlah H-1..H-7 = `0,14`; K19 = `1` | **Error 146**, selisih `−0,02`. Opsi A: ubah **H-7 (K17)** menjadi **`0,16`**, K19 tetap `1`. |
| **TC-2** | Pembulatan nilai Rp (Beras) | Nilai H-1..H-7 = `12.600`; K20 = `88.000` | **Error 147**, selisih `+200`. Opsi A: ubah **H-7 (K18)** menjadi **`12.400`**, K20 tetap `88.000`. |
| **TC-3** | Beda harga antarhari (Daging Ayam) | H-1 = `0,3` / `12.000`; H-3 = `0,3` / `12.000`; H-7 = `0,4` / `14.000`; K20 = `40.000` | **Error 147**, selisih **`−2.000`** (38.000 − 40.000). Opsi B: ubah **K20** menjadi **`38.000`**. Opsi C: peringatan beda harga satuan (40.000 vs 35.000/kg). |
| **TC-4** | Auto-Generator (Gula Pasir) | Total Jumlah = `0,25`; Total Nilai = `4.200` | H-1..H-6: **`0,04`** / **`600`**; H-7: **`0,01`** / **`600`**. Σ jumlah = 0,25 ✓; Σ nilai = 4.200 ✓. |
| **TC-5** | Salah koma | H-2 Jumlah = `5`, hari lain `0,5`, harga per hari konsisten | Peringatan "Cek H-2: `5` kemungkinan `0,5`", sel H-2 disorot, tampil **sebelum** Opsi A/B. |
| **TC-6** | Data valid | Σ harian = total pada 146 & 147 | Badge hijau `VALID, 0 Error`; tanpa opsi. |
| **TC-7** | Opsi A tidak berlaku | H-1..H-6 jumlah = `0,20` (Σ 1,20); K19 = `1` | Opsi A ditandai tidak berlaku (hasil −0,20); sarankan Opsi B / periksa salah koma. |
| **TC-8** | Total sangat kecil | Generator: Total Jumlah = `0,05` | Pembagian sebar per sentisatuan (mis. lima hari `0,01`, dua hari `0`), tampil catatan; Σ = 0,05. |
| **TC-9** | Dua error sekaligus | Selisih 146 dan 147 bersamaan | Badge "ERROR KODE 146 & 147"; Opsi A memberi K17 **dan** K18. |
| **TC-10** | Parser angka | Input `12.600`, `12,600`, `0,5`, `0.5`, `Rp 1.234,56` | Terbaca berturut-turut 12600, 12600, 0,5, 0,5, 1234,56. |

### 13.2 Perhitungan Rujukan

- **TC-1:** 6 × 0,14 = 0,84; 1 − 0,84 = **0,16**. ✓
- **TC-2:** 6 × 12.600 = 75.600; 88.000 − 75.600 = **12.400**. ✓
- **TC-3:** 12.000 + 12.000 + 14.000 = 38.000. Selisih = 38.000 − 40.000 = −2.000. ✓
- **TC-4:** 0,25 ÷ 7 = 0,0357 → `0,04`; 0,25 − 6 × 0,04 = **0,01**. Nilai: 4.200 ÷ 7 = 600; 4.200 − 3.600 = **600**. ✓

### 13.3 Pengujian Properti (otomatis)

Untuk ratusan input acak, harus selalu berlaku:

1. `split7(T)` → `6 × base + last = T` (tepat).
2. Menerapkan Opsi A pada baris error → validasi menghasilkan **0 error**.
3. Menerapkan Opsi B pada baris error → validasi menghasilkan **0 error**.
4. Parser(format(x)) = x (bolak-balik).

### 13.4 Uji Manual (UAT)

- Dua petugas memperbaiki 20 baris error nyata; seluruh hasil harus lolos di SPDT NTP.
- Uji dengan browser kantor yang dipakai sehari-hari (versi lama).
- Uji bersandingan (*split-screen*) dengan SPDT NTP.

---

## 14. Struktur Proyek & Rencana Rilis

### 14.1 Struktur Berkas

```
spdt-ntp-validator/
├── index.html
├── css/
│   └── style.css
├── js/
│   ├── app.js            # controller UI
│   └── core/
│       ├── config.js     # ambang heuristik
│       ├── parse.js      # parser & formatter angka
│       ├── validate.js   # cek 146/147
│       ├── balance.js    # split7, opsi A, opsi B
│       └── diagnose.js   # heuristik & opsi C
├── tests/
│   ├── balance.test.js
│   ├── parse.test.js
│   └── diagnose.test.js
├── prd.md
└── README.md
```

> Catatan: `type="module"` tidak berjalan pada `file://` di beberapa browser. Jika harus dibuka dengan klik ganda, gabungkan modul menjadi satu `app.js` klasik (tanpa `import`) saat distribusi, atau sajikan satu berkas `index.html` mandiri.

### 14.2 Tahapan Rilis

| Fase | Isi | Kriteria Selesai |
| --- | --- | --- |
| **M0, Fondasi** | Modul `core/` + pengujian (TC-1…TC-10) | Semua test lulus |
| **M1, UI Mode 2** | Generator + parser + salin | Uji TC-4, TC-8 di browser |
| **M2, UI Mode 1** | Grid, badge, Opsi A/B, Opsi C | Uji TC-1…TC-9 di browser |
| **M3, Poles** | Tema gelap, aksesibilitas, cetak, pesan edge case | Lolos audit kontras & keyboard |
| **M4, UAT** | Uji coba petugas | Target indikator Bab 3.3 tercapai |
| **Fase 2** | Kode 078, riwayat sesi, batch, ekspor CSV | Backlog terpisah |

---

## 15. Risiko & Pertanyaan Terbuka

### 15.1 Risiko

| Risiko | Dampak | Mitigasi |
| --- | --- | --- |
| Aturan validasi SPDT NTP berubah | Hasil tidak lagi lolos | Ambang & rumus di satu modul; tampilkan versi aturan di footer |
| Petugas "memaksa lolos" tanpa memeriksa salah koma | Data bermakna salah | Opsi C ditampilkan lebih dulu; peringatan jelas |
| Beda cara SPDT membulatkan angka | Selisih masih muncul | Uji langsung di SPDT NTP pada tahap UAT |
| Salah tafsir titik/koma | Angka berlipat 1000 | Aturan ambiguitas 10.1 + konfirmasi |
| Browser kantor lama | Fitur modern gagal | Hindari sintaks terbaru, sediakan fallback salin |

### 15.2 Pertanyaan Terbuka

- **Q1.** Format angka apa yang diterima kolom SPDT NTP saat ditempel (koma/titik, ada/tidaknya pemisah ribuan)? Menentukan format salin bawaan.
- **Q2.** Apakah SPDT NTP menerima lebih dari 2 desimal pada Jumlah? Jika ya, asumsi presisi 7.1 perlu diperlebar.
- **Q3.** Apakah nilai `0` pada hari tertentu diperbolehkan/bermakna "tidak mengonsumsi"? Menentukan strategi total sangat kecil.
- **Q4.** Berapa toleransi wajar bagi petugas bila H-7 menyimpang dari hari lain (ambang peringatan 50%)?
- **Q5.** Apakah satuan komoditas (kg, liter, butir) memengaruhi aturan pembulatan?

---

## 16. Glosarium

| Istilah | Arti |
| --- | --- |
| SPDT NTP | Aplikasi pengolahan data survei Nilai Tukar Petani |
| Blok V | Bagian kuesioner Konsumsi Rumah Tangga |
| H-1…H-7 | Hari ke-1 hingga ke-7 sebelum pencacahan |
| K5…K20 | Nomor kolom pada tabel Blok V |
| Kode 146 | Error: total kuantitas ≠ jumlah rincian harian |
| Kode 147 | Error: total nilai ≠ jumlah rincian harian |
| Kode 078 | Error lintas Blok III & IV terkait status lahan dan pajak/PBB |
| Penyeimbang | Angka pada H-7 yang dihitung agar penjumlahan tepat sama dengan total |
| Centi-unit | Jumlah dikali 100 dan disimpan sebagai bilangan bulat |

---

## 17. Riwayat Revisi

| Versi | Perubahan |
| --- | --- |
| 1.0 | PRD awal (MVP). |
| 1.1 | Dilengkapi: persona, user story, ID kebutuhan, tech stack & arsitektur, spesifikasi HTML/CSS, aturan parser, edge case, strategi uji, rencana rilis, risiko. Koreksi: (a) TC-3 selisih menjadi **−2.000** agar konsisten dengan konvensi `hitung − total`; (b) TC-4 menjadi **0,04 / 0,01** sesuai aturan `round` pada 7.3 (draf awal 0,03/0,07 tidak cocok dengan rumus). |