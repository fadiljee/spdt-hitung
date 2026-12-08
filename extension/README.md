# SPDT NTP Auto-Balancer (Chrome / Brave / Edge Extension)

Extension ringan (Manifest V3, 100% lokal) untuk memindai dan memperbaiki error validasi langsung di halaman **SPDT NTP** (Vue + PrimeVue `InputNumber`):

- **Blok V Konsumsi (Kode 146 & 147):** pembulatan H-7 (Opsi A), penyesuaian Total (Opsi B), deteksi salah koma (Opsi C), dan Bagi Rata 7 Hari.
- **Blok III Produksi (Kode 067):** menyamakan `B3K7` (Produksi Dipanen/Dihasilkan) dengan `B3K8 + B3K10 + B3K11` (Dijual + Dikonsumsi Sendiri + Lainnya), atau menyamakan `B3K8`.

## Cara Pasang (1 Menit)

1. Buka Chrome / Brave / Edge, lalu kunjungi `chrome://extensions` (atau `brave://extensions`).
2. Aktifkan **Developer mode** (pojok kanan atas).
3. Klik **Load unpacked**, lalu pilih folder `extension/` di dalam repositori ini.

## Cara Pakai

1. Login seperti biasa ke **SPDT NTP**, buka kuesioner **SPDT26-K**, lalu masuk ke **tab Blok V**.
2. Klik ikon extension **SPDT NTP Blok V Auto-Balancer** di toolbar browser.
3. Panel melayang akan muncul di pojok kanan bawah dan otomatis memindai semua baris komoditas (`K5–K20`):
   - **⚡ Auto-Fix Pembulatan:** memperbaiki otomatis semua baris yang murni selisih pembulatan bagi 7 (mengubah **H-7 / K17–K18**).
   - **Opsi A (H-7)** / **Opsi B (Total):** tombol 1 klik per baris untuk kasus lainnya (mis. beda harga antarhari).
   - **Opsi C (Salah Koma):** baris yang dicurigai salah koma ditandai kuning dan **tidak diubah otomatis** agar tetap dicek manual.
   - **Bagi Rata 7 Hari:** jika kolom Total terisi tetapi harian masih kosong, tersedia tombol 1 klik untuk mengisi H-1 s.d. H-7.
4. Setelah selesai, periksa kembali lalu klik tombol **Simpan** bawaan SPDT NTP.
