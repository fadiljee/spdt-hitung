# SPDT NTP Auto-Validator Bot (Playwright + Brave Lokal)

Bot lokal untuk memproses daftar sampel dari Excel (mis. `Data/adinda.xlsx`), membuka dokumen yang masih berstatus `ERROR` di SPDT NTP, memperbaiki error aritmetika yang aman (**Kode 146/147 pembulatan Blok V** dan **Kode 067 Blok III/III A**), lalu klik **Simpan** dan mencatat hasilnya ke CSV.

## Cara Pakai

### 1. Buka Google Chrome dengan Remote Debugging Port
Tutup semua jendela Chrome terlebih dahulu, lalu jalankan di terminal:

```bash
google-chrome-stable --remote-debugging-port=9222 --user-data-dir=/tmp/chrome-spdt
```
*(Jika di sistem Anda namanya `google-chrome` atau `flatpak run com.google.Chrome`, sesuaikan perintahnya.)*

Login SPDT NTP seperti biasa di jendela Brave tersebut, lalu buka halaman **Entri Data** (pilih Provinsi & Kabupaten/Kota Anda terlebih dahulu).

### 2. Uji Dulu dengan Mode Dry-Run (Aman, Tidak Menyimpan)
```bash
npm run bot:dry -- --limit=3
```
Bot akan mengecek 3 sampel pertama yang belum `Clean` dan mencetak laporan di `bot/output/latest.csv` tanpa menekan tombol Simpan.

### 3. Jalankan Auto-Fix & Simpan Ulang
```bash
# Coba 5 sampel dulu:
npm run bot:fix -- --limit=5

# Atau jalankan seluruh sampel yang belum Clean:
npm run bot:fix
```

### Opsi Tambahan
- `--file=Data/adinda.xlsx` — ganti path file Excel.
- `--only=konsumsi` atau `--only=produksi` — proses salah satu saja.
- `--limit=10` — batasi jumlah sampel per eksekusi.
- `--reload-every=5` — refresh halaman tiap N sampel untuk mencegah lag/memori penuh di PrimeVue.

## Aturan Keamanan Data
- Error **pembulatan bagi 7 (Blok V 146/147)** dan **Kode 067 (Blok III/III A)** diperbaiki otomatis lalu disimpan ulang.
- Error yang membutuhkan kuesioner fisik (**Kode 065/066 Luas Tanam/Panen kosong**, **Kode 046/062**, **salah koma 10x**, dan **nilai Rp desimal**) **dilewati otomatis** dan dicatat di `bot/output/latest.csv` untuk diperiksa manual.
- Folder `Data/` dan `bot/output/` sudah masuk `.gitignore` agar data responden tidak pernah ikut ter-push ke GitHub.
