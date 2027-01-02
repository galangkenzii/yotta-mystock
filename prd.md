# SPESIFIKASI KEBUTUHAN PRODUK (PRD) — MY-STOCK

================================================================================
ZONA ATAS: SPESIFIKASI KEBUTUHAN PRODUK (BLUEPRINT AWAL)
================================================================================

## 1. NAMA PROJEK & PROBLEM STATEMENT
- **Nama Projek:** My-Stock (Sistem Kontrol & Manajemen Inventaris Pribadi)
- **Problem Statement:** 
  Pengelolaan stok barang pribadi seringkali berantakan karena pencatatan manual yang tersebar, kesulitan memisahkan kondisi stok (stok siap pakai di Gudang Pusat vs barang retur pelanggan/supplier vs barang rusak/waste/afkir), ketiadaan sistem peringatan saat stok mulai menipis, serta tidak adanya riwayat opname fisik (Cycle Count) yang memicu selisih stok tanpa disadari.
- **Tujuan Sistem:**
  Menghadirkan aplikasi kontrol inventaris berbasis web yang ringkas, modern, mudah dibaca siapa saja, dan beroperasi gratis selamanya di atas ekosistem Google Sheets & Google Apps Script, dengan pemisahan 3 gudang (Pusat, Return, Waste), alert stok kritis, analisis perputaran barang, dan pencocokan stok fisik (Cycle Count) yang akurat.

---

## 2. PERAN PENGGUNA (USER ROLE)
- **Pemilik / Single User (Keperluan Pribadi):** 
  Akses penuh tanpa login yang rumit (langsung buka langsung pakai). Mengelola master data barang, mencatat mutasi stok (masuk, keluar, retur, waste, transfer gudang), melakukan opname stok (cycle count), mengecek analisis perputaran barang, dan mengunduh laporan ke Excel.

---

## 3. ARSITEKTUR & LINGKUNGAN KERJA
- **Frontend:** Single Page Application (SPA) responsive dengan HTML5, Tailwind CSS, Ikon SVG inline modern (gaya Anti-AI / Human-Crafted Aesthetic), Vanilla JavaScript dengan *Client-Side In-Memory Caching* untuk navigasi instan 0-detik.
- **Backend:** Google Apps Script (`code.gs`) yang melayani `doGet` dan RPC endpoint (`google.script.run`).
- **Database:** Google Sheets terstruktur di Google Drive pengguna (`setup.gs` idempoten & safe-migration).
- **Arsitektur File:** 
  - `code.gs`: Backend Controller, RPC API, Penomoran Otomatis dengan LockService, Filter & Query data.
  - `setup.gs`: Inisialisasi struktur sheet, header kolom baku, dan data awal secara non-destruktif.
  - `index.html`: Antarmuka lengkap, modal interaktif, dashboard responsive, dan script frontend terintegrasi.
- **Pola Akses Data:** Index-Based Column Mapping di backend untuk mencegah error akibat perubahan label kolom di spreadsheet.

---

## 4. ALUR KERJA APLIKASI (USER FLOW)
1. **Navigasi & Overview:**
   - Pengguna membuka Web App My-Stock.
   - Bilah navigasi atas (dengan menu overflow di mobile) memungkinkan perpindahan instan antar 5 modul utama:
     - 📊 **Overview & Dashboard**: Ringkasan total SKU, nilai aset stok (Rp), transaksi barang masuk, keluar, retur, waste, dan kartu peringatan stok minimum. Dilengkapi filter aktif: **Semua Gudang**, **Gudang Pusat**, **Gudang Return**, dan **Gudang Waste**.
     - 📦 **Master Data**: Kelola data barang (SKU/Kode, Nama, Kategori, Satuan, Harga Beli/HPP, Batas Stok Minimum), Kategori, dan Satuan.
     - 🔄 **Transaksi Stok**: Input barang masuk (IN), barang keluar (OUT), barang return (RET), barang waste (WST), serta mutasi Transfer Antar-Gudang (misal Pusat -> Return, atau Pusat -> Waste). Tabel riwayat transaksi dengan filter gudang, jenis transaksi, tanggal, dan tombol export Excel.
     - 📋 **Cycle Count (Stock Opname)**: Pilih gudang yang ingin diopname, tampilkan daftar barang dan stok sistem, input stok fisik hasil hitung, sistem otomatis menghitung selisih (Varian fisik vs sistem), dan sediakan 1-klik tombol "Terapkan Penyesuaian" untuk mengupdate stok sistem secara otomatis disertai pencatatan riwayat audit.
     - 📈 **Analisis Stok**: Tampilan grafik visual / tabel metrik: status barang (Aman / Menipis / Habis), status perputaran barang (*Fast Moving*, *Medium*, *Slow Moving/Dead Stock*), dan rincian valuasi nilai uang aset inventaris per gudang.

2. **Pencatatan Transaksi & Auto-ID:**
   - Saat modal input transaksi dibuka, ID transaksi otomatis terisi urut sekuensial (misal: `IN-202611-001`, `OUT-202611-001`, `RET-202611-001`, `WST-202611-001`, `TRF-202611-001`).
   - Sistem memvalidasi ketersediaan stok di gudang asal jika transaksi adalah Barang Keluar atau Transfer agar stok tidak minus.

3. **Peringatan Stok Minimum (Low Stock Alert):**
   - Setiap kali stok Gudang Pusat berada di bawah atau sama dengan batas stok minimum (`stokPusat <= stokMin`), sistem menandai barang dengan badge kuning/oranye (Mendekati Minimum) atau badge merah (Stok Habis = 0).
   - Widget banner alert di Dashboard langsung mencantumkan barang-barang yang membutuhkan restock segera.

---

## 5. DESAIN BASIS DATA (GOOGLE SHEETS SCHEMA)
*Catatan Mutlak: Nama tab sheet TIDAK MENGGUNAKAN underscore (`_`) sesuai standar ZettBOT.*

### Sheet 1: `MasterBarang`
Menyimpan katalog produk beserta posisi stok terkini di ketiga gudang.
- **Kolom A (0):** `KodeBarang` (String, misal: `BRG-001`)
- **Kolom B (1):** `NamaBarang` (String, misal: `Kopi Robusta 250gr`)
- **Kolom C (2):** `Kategori` (String, misal: `Minuman`)
- **Kolom D (3):** `Satuan` (String, misal: `Pcs`, `Pack`, `Kg`)
- **Kolom E (4):** `HargaBeli` (Number, HPP per unit dalam Rupiah, misal: `25000`)
- **Kolom F (5):** `StokMin` (Number, batas minimum peringatan, misal: `10`)
- **Kolom G (6):** `StokPusat` (Number, stok riil di Gudang Pusat, misal: `45`)
- **Kolom H (7):** `StokReturn` (Number, stok di Gudang Return, misal: `2`)
- **Kolom I (8):** `StokWaste` (Number, stok di Gudang Waste/Afkir, misal: `1`)
- **Kolom J (9):** `TotalStok` (Number, StokPusat + StokReturn + StokWaste, misal: `48`)
- **Kolom K (10):** `Status` (String: `Aktif` / `Nonaktif`)
- **Kolom L (11):** `Catatan` (String, catatan tambahan)

### Sheet 2: `TransaksiStok`
Menyimpan riwayat seluruh mutasi fisik keluar-masuk barang.
- **Kolom A (0):** `IdTransaksi` (String, misal: `IN-202611-001`, `OUT-202611-001`, `TRF-202611-001`)
- **Kolom B (1):** `Tanggal` (String format `YYYY-MM-DD HH:mm`)
- **Kolom C (2):** `JenisTransaksi` (String: `Masuk`, `Keluar`, `Return`, `Waste`, `Transfer`, `Penyesuaian`)
- **Kolom D (3):** `KodeBarang` (String, misal: `BRG-001`)
- **Kolom E (4):** `NamaBarang` (String, misal: `Kopi Robusta 250gr`)
- **Kolom F (5):** `GudangAsal` (String: `-`, `Gudang Pusat`, `Gudang Return`, `Gudang Waste`)
- **Kolom G (6):** `GudangTujuan` (String: `Gudang Pusat`, `Gudang Return`, `Gudang Waste`, `-`)
- **Kolom H (7):** `Jumlah` (Number, kuantitas perpindahan)
- **Kolom I (8):** `Keterangan` (String, alasan mutasi / vendor / nomor ref)
- **Kolom J (9):** `Petugas` (String, nama pencatat)

### Sheet 3: `CycleCount`
Menyimpan riwayat hasil opname berkala dan audit selisih.
- **Kolom A (0):** `IdOpname` (String, misal: `CC-202611-001`)
- **Kolom B (1):** `Tanggal` (String format `YYYY-MM-DD HH:mm`)
- **Kolom C (2):** `Gudang` (String: `Gudang Pusat`, `Gudang Return`, `Gudang Waste`)
- **Kolom D (3):** `KodeBarang` (String)
- **Kolom E (4):** `NamaBarang` (String)
- **Kolom F (5):** `StokSistem` (Number)
- **Kolom G (6):** `StokFisik` (Number)
- **Kolom H (7):** `Selisih` (Number: StokFisik - StokSistem)
- **Kolom I (8):** `NilaiSelisihRp` (Number: Selisih * HargaBeli)
- **Kolom J (9):** `StatusPenyesuaian` (String: `Telah Disesuaikan` / `Draft Audit`)
- **Kolom K (10):** `Catatan` (String)

### Sheet 4: `MasterKategori`
- **Kolom A (0):** `NamaKategori` (String)

### Sheet 5: `MasterSatuan`
- **Kolom A (0):** `NamaSatuan` (String)

---

## 6. ATURAN VALIDASI & LOGIKA KHUSUS
1. **Pencegahan Stok Negatif:**
   - Saat transaksi `Keluar` atau `Transfer`, sistem wajib mengecek stok gudang terkait. Jika jumlah mutasi melebihi stok yang tersedia, sistem menolak transaksi dan memunculkan notifikasi peringatan.
2. **Formula Valuasi & Perputaran:**
   - **Valuasi Nilai Stok:** `TotalStok * HargaBeli`
   - **Kategori Perputaran (Analisis Stok):**
     - *Fast Moving*: Total kuantitas barang keluar dalam 30 hari terakhir >= 20 unit.
     - *Medium Moving*: Total kuantitas barang keluar dalam 30 hari terakhir antara 5 - 19 unit.
     - *Slow Moving / Dead Stock*: Total kuantitas barang keluar < 5 unit atau tidak ada mutasi keluar sama sekali.
3. **Penomoran Otomatis Anti-Tabrakan:**
   - Menggunakan format `PREFIX-YYYYMM-XXX` yang dikunci dengan `LockService` di Google Apps Script dan dipindai berdasarkan nilai angka terbesar yang pernah tersimpan.
4. **Logika Cycle Count Adjustment:**
   - Ketika tombol "Terapkan Penyesuaian" ditekan, sistem:
     a. Mengubah `StokPusat` / `StokReturn` / `StokWaste` di `MasterBarang` menjadi persis sama dengan `StokFisik`.
     b. Menambahkan 1 baris transaksi di `TransaksiStok` dengan jenis `Penyesuaian` agar riwayat kartu stok tetap utuh dan terlacak.
     c. Mengupdate status di `CycleCount` menjadi `Telah Disesuaikan`.

---

## 7. RENCANA ANTARMUKA PENGGUNA (UI/UX)
- **Palet & Nuansa (Anti-AI Human Crafted):**
  - Background: Neutral Slate lembut (`#F8FAFC` / `#0F172A` accent).
  - Primary: Deep Navy / Slate (`#0F172A`, `#1E293B`, `#334155`).
  - Accent / Status: 
    - Emerald Green (`#059669` / `#10B981` untuk stok aman & barang masuk)
    - Blue Indigo (`#2563EB` untuk transfer & cycle count)
    - Amber/Orange (`#D97706` untuk barang retur & peringatan stok menipis)
    - Rose/Crimson (`#DC2626` untuk barang keluar, waste/afkir, & stok habis)
- **Komponen Utama:**
  - **Top Bar:** Logo "My-Stock" dengan badge status sistem, tombol sinkronisasi/refresh data, dan dropdown cepat filter gudang global.
  - **Filter Gudang Terintegrasi:** Tombol tab filter interaktif: `Semua Gudang`, `Gudang Pusat`, `Gudang Return`, `Gudang Waste`.
  - **Dashboard Cards (Grid 2-4 Kolom, Anti-Tumpuk Vertikal):**
    - Kartu Total Aset Stok (Rp)
    - Kartu Total Fisik Barang (Unit)
    - Kartu Mutasi Masuk vs Keluar
    - Kartu Barang Retur & Waste
    - Kartu Peringatan Stok Kritis (Badge Merah/Kuning yang bisa diklik)
  - **Tabel Responsif:** Data tabel dengan pencarian instan, filter kategori, pagination, wrap teks rapi tanpa elipsis terpotong, serta tombol aksi cepat.
  - **Modal Form:** Form input transaksi dan master data yang bersih dengan validasi real-time.
  - **Export Fitur:** Tombol 1-klik unduh rekap mutasi dan kartu stok ke format CSV/Excel.

---

## 8. KRITERIA PENGUJIAN (TESTING CHECKLIST)
- [ ] Pengguna dapat menambah, mengedit, dan melihat Master Data Barang.
- [ ] Filter gudang (Pusat, Return, Waste) berfungsi menyaring stok dan transaksi dengan benar.
- [ ] Input barang masuk berhasil menambah stok di gudang tujuan dengan nomor ID otomatis.
- [ ] Input barang keluar berhasil mengurangi stok dan memblokir jika stok tidak mencukupi.
- [ ] Fitur transfer antar-gudang memindahkan kuantitas dari gudang asal ke gudang tujuan secara presisi.
- [ ] Fitur Cycle Count menghitung selisih fisik vs sistem dan tombol adjustment berhasil memperbarui stok riil.
- [ ] Halaman Analisis Stok menampilkan status perputaran barang dan total nilai aset (Rp) secara akurat.
- [ ] Peringatan stok minimum muncul otomatis ketika stok berada di bawah atau sama dengan batas minimum.
- [ ] Tampilan responsif sempurna di layar ponsel (mobile) dan laptop/desktop (PC).

================================================================================
ZONA BAWAH: MASTER CONTEXT & LOGIKA SISTEM TERKINI (LIVING CONTEXT)
================================================================================

## STATUS ARSITEKTUR & LINGKUNGAN AKTIF
- Platform Target: Google Apps Script (GAS) Web App + Google Sheets.
- Struktur Berkas:
  - `code.gs`: Backend Controller & API RPC
  - `setup.gs`: Inisialisasi Database Google Sheets (Idempoten & Non-Destruktif)
  - `index.html`: Frontend SPA (HTML5, Tailwind CSS, Vanilla JS, SVG Icons)
- Caching: Client-Side In-Memory Cache untuk perpindahan menu seketika.

## SKEMA DATABASE AKTIF (INDEX-BASED COLUMN MAPPING)
- `MasterBarang` (13 Kolom A–M v3.5.0):
  `0:KodeBarang | 1:NamaBarang | 2:Kategori | 3:Satuan | 4:StokMin | 5:StokAwal | 6:StokMasuk | 7:StokKeluar | 8:StokReturn | 9:StokWaste | 10:TotalStok | 11:Status | 12:Catatan`
- `TransaksiStok`:
  `0:IdTransaksi | 1:Tanggal | 2:JenisTransaksi | 3:KodeBarang | 4:NamaBarang | 5:GudangAsal | 6:GudangTujuan | 7:Jumlah | 8:Keterangan | 9:Petugas`
- `CycleCount`:
  `0:IdOpname | 1:Tanggal | 2:Gudang | 3:KodeBarang | 4:NamaBarang | 5:StokSistem | 6:StokFisik | 7:Selisih | 8:NilaiSelisihRp | 9:StatusPenyesuaian | 10:Catatan`
- `MasterKategori`: `0:NamaKategori`
- `MasterSatuan`: `0:NamaSatuan`
- `PickingList` (20 Kolom A–T v4.0.0):
  `0:NoTransferRequest | 1:Tanggal | 2:Project | 3:OriginBranch | 4:DestinationBranch | 5:AdditionalInfo | 6:TotalProduk | 7:ProgressPersen | 8:StatusPicking | 9:PicPicking | 10:CreatedAt | 11:UpdatedAt | 12:FulfillmentPersen | 13:TotalShortage | 14:PicPacking | 15:WaktuPicking | 16:WaktuPacking | 17:PicChecker | 18:WaktuChecker | 19:LokasiGudang`
- `DetailPickingList` (14 Kolom A–N v4.2.0):
  `0:NoTransferRequest | 1:KodeBarang | 2:NamaBarang | 3:Satuan | 4:QtyPermintaan | 5:QtyDisiapkan | 6:ProgressPersen | 7:StatusItem | 8:ReadyStock | 9:QtyMaksimal | 10:Shortage | 11:FulfillmentPersen | 12:QtyDikemas | 13:QtyLolosChecker`
- `LogAktivitasGudang` (v4.0.0):
  `0:IdLog | 1:Timestamp | 2:NoTransaksi | 3:Tahap | 4:Aksi | 5:Petugas | 6:LokasiGudang | 7:StatusSebelumnya | 8:StatusBaru | 9:Catatan`

## LOGIKA BISNIS AKTIF
- `TotalStok = StokPusat + StokReturn + StokWaste`
- `ValuasiAset = TotalStok * HargaBeli`
- Status Stok:
  - `Habis` jika `StokPusat <= 0`
  - `Mendekati Minimum` jika `StokPusat <= StokMin` dan `StokPusat > 0`
  - `Aman` jika `StokPusat > StokMin`
- Prefix Nomor Otomatis:
  - Masuk: `IN-YYYYMM-XXX`
  - Keluar: `OUT-YYYYMM-XXX`
  - Return: `RET-YYYYMM-XXX`
  - Waste: `WST-YYYYMM-XXX`
  - Transfer: `TRF-YYYYMM-XXX`
  - Penyesuaian / Opname: `ADJ-YYYYMM-XXX` / `CC-YYYYMM-XXX`
  - Transfer Request: `TF-YYYYMM-XXXX` (atau nomor resmi Yotta: `TF2026XXXXXXXX`)

## LOG PEMBARUAN RESMI
- **v6.3.0 (Picking Order Ringkas, Tracking Lokasi Rak Per-SKU & Real-Time Warehouse Map):**
  - **Penyederhanaan Tabel Picking Order (`index.html`):** Menghapus kolom `Ready Stock`, `Maksimal`, dan `Shortage`; mengganti susunan menjadi `SKU / Kode | Nama Barang | Lokasi Rak | Permintaan | Qty Diambil | Status`, disertai badge **`SHORTAGE (S)`** otomatis hanya untuk SKU yang stoknya kurang serta validasi anti-melebihi stok tersedia.
  - **Live User & Rack Tracking (`lib/wms-map.js`, `lib/wms-ops.js`, `api/rpc.js`, `index.html`):** Menambahkan RPC `trackLivePickingActivity` yang dipanggil otomatis saat petugas mengklik/mengisi `Qty Diambil` pada sebuah SKU (`onfocus` / `oninput`). Identitas user diambil dari `sessionToken`, lokasi rak dari `master_barang.lokasi_rak`, dan status/lokasi pada **Warehouse Map** otomatis diperbarui secara real-time (auto-sync 5 detik) serta dibersihkan saat order berpindah tahap atau dihapus.
- **v6.2.1 (Perbaikan Warehouse Map Real-Time, Indikator Packing/Checker & Scroll Panel Detail):**
  - **Deteksi Rak & Karyawan Akurat (`lib/wms-ops.js`, `lib/wms-map.js`):** Memperbaiki `saveBatchPickingProgress` agar meneruskan item yang baru di-picking ke `syncAutoEmployeeActivityTx`, memperluas pencocokan akun karyawan (username, nama lengkap, nama PIC, nama depan), serta meresolusi `lokasi_rak` secara live dari `master_barang` dan `detail_picking_list`. Badge avatar di denah menampilkan inisial karyawan, aktivitas (`Picking`/`Packing`/`Checker`), dan nomor order.
  - **Indikator `PACKING` & `CHECKER` (`lib/wms-map.js`, `index.html`):** Menambahkan 2 kartu KPI baru (**Packing** & **Checker**) secara real-time di dashboard Warehouse Map melengkapi 7 kartu yang sudah ada.
  - **Panel `Detail Lokasi Rak` Proporsional (`index.html`):** Membatasi tinggi panel kanan sejajar dengan area Warehouse Map (`lg:h-[465px]`) dengan scroll vertikal di dalamnya.
- **v6.2.0 (Redesign Login Ala Reddi WMS + Yotta Green & Keamanan Sesi Multi-Perangkat):**
  - **Redesign Halaman Login (`index.html`):** Tata letak modern minimalis ala Reddi WMS dengan identitas warna hijau resmi Yotta Stock, logo resmi YOTTA! di sudut kiri atas (Desktop & Mobile), form Username/Email + Kata Sandi + ikon mata + Ingat Saya + Lupa Kata Sandi, serta panel visual warehouse Yotta di Desktop.
  - **Deteksi Perangkat, IP & Zona Waktu WITA (`api/rpc.js`, `lib/wms-auth.js`):** Otomatis mendeteksi jenis perangkat (`Android`, `iPhone`, `Windows PC`, `Mac`, dll.), mode akses (`Mobile`/`Desktop`), browser, alamat IP dari header koneksi, serta pencatatan tanggal & jam zona `Asia/Makassar` (WITA).
  - **Kebijakan 1 Sesi Aktif & Notifikasi Multi-Perangkat (`db/schema.sql`, `lib/wms-auth.js`, `lib/helpers.js`, `index.html`):**
    - Jika akun aktif di perangkat lain, perangkat baru menampilkan modal **Pemberitahuan Akun** (`#modal-session-conflict`) berisi detail perangkat aktif, IP, dan waktu masuk dengan tombol **Batal** dan **Akhiri Sesi & Masuk** (sesi lama baru dicabut di PostgreSQL setelah konfirmasi).
    - Perangkat lama menerima notifikasi real-time (via polling heartbeat 10 detik atau respons API) melalui modal **Pemberitahuan Akun** (`#modal-session-revoked`) berlatar blur gelap dengan detail perangkat baru & tombol **Masuk Kembali**.
  - **Riwayat Aktivitas Login (Admin):** Tabel baru `login_activity_logs` di PostgreSQL dan tab **Riwayat Aktivitas Login** pada modal **Kelola Akun** (khusus Admin) untuk memantau perangkat, IP, waktu WITA, dan status sesi (`Aktif`, `Berakhir`, `Dicabut`).
- **v6.1.0 (Automatic Live Warehouse Map Monitoring):**
  - **Skema Database Baru (`db/schema.sql`):** Menambahkan kolom `lokasi_rak` pada `master_barang`, serta tabel `employee_live_activities` dan `employee_location_history` secara non-destruktif (`CREATE TABLE IF NOT EXISTS` / `ADD COLUMN IF NOT EXISTS`).
  - **Master Inventory & Heartbeat Sesi (`lib/wms-inventory.js`, `lib/wms-auth.js`, `api/rpc.js`):** Menambahkan field `lokasiRak` pada Master Data (kolom & edit cepat inline di tabel, filter Lokasi Rak, dropdown terintegrasi dengan Custom Modal `#modal-tambah-lokasi-rak` pada form tambah/edit barang tanpa `window.prompt`/`window.alert`, serta import Excel), RPC `updateBarangLokasiRak`, dan RPC `heartbeatSession` untuk membedakan status **Standby** vs **Offline** tanpa menganggap login sebagai aktivitas kerja. Menghapus seluruh RPC penugasan tim/order manual.
  - **Deteksi Otomatis Aktivitas, Rak & Order (`lib/wms-map.js`, `lib/wms-ops.js`):** Saat karyawan memproses barang di *Picking → Packing → Checker → Outbound/Finish*, `syncAutoEmployeeActivityTx()` otomatis mencatat karyawan, nomor TF, outlet, barang pertama, barang sedang diproses, `lokasi_rak` dari Master Inventory (atau `Lokasi Belum Diatur` bila kosong), waktu mulai aktual, progres item nyata, serta jejak perpindahan rak ke `employee_location_history`.
  - **Antarmuka Automatic Live Warehouse Map (`index.html`):** Menghapus tombol/modal Kelola Tim & Tugaskan Order; menampilkan 7 kartu ringkasan (Total Order, Dikerjakan, Belum Mulai, Selesai Picking, Karyawan Aktif, Standby, Offline), avatar karyawan di rak sesuai `lokasi_rak` barang yang diproses, panel detail karyawan/rak, **Tabel Aktivitas Real-Time**, **Location History**, serta auto-sync 15 detik + heartbeat 30 detik.
- **v5.3.0 (Desain Halaman Login Terpusat Persis Mockup YOTTA!):**
  - **Latar Ilustrasi YOTTA! Full-Screen & Kartu Terpusat (`index.html`):** Mengganti `#auth-login-screen` menjadi latar ilustrasi resmi YOTTA! (`background-size: cover; background-position: center center;`) dengan 1 kartu putih semi-transparan terpusat (`max-w-[400px]`, `rounded-3xl`, logo YOTTA!, judul `Selamat Datang!`, kolom `Username` & `Kata Sandi` + ikon mata, `Ingat Saya`, `Lupa kata sandi?`, tombol gradien hijau-lime **`MASUK`**, serta keterangan `Akses hanya untuk pengguna terdaftar.`). Responsif untuk Desktop & Mobile tanpa tombol Google/Daftar mandiri.
- **v5.2.0 (Kode Identitas PIC Barang & Jumlah Item per PIC pada Daftar Tugas Packing):**
  - **Kode PIC Otomatis (`getPackingPicBreakdown()` di `index.html`):** Mengambil huruf pertama dari nama `PicBarang` pada Master Data untuk setiap SKU yang masuk tahap Packing (`qtyDisiapkan > 0`) dan menghitung jumlah jenis SKU per PIC (bukan total Qty).
  - **Tampilan Daftar Tugas Packing Mobile & Desktop:** Menampilkan badge ringkas format **`I = 5`**, **`H = 2`**, dst. di kartu nomor TF pada `openMobileTaskModal('Packing')` serta kolom PIC di `renderOperationalTable()` tanpa mengubah struktur Master Data, logika pembagian PIC, Picking Progress, maupun alur Packing/Checker/Finish.
- **v5.1.0 (Background Warehouse YOTTA! Halaman Login & Penyesuaian UI Packing):**
  - **Background Full-Screen Warehouse YOTTA! (`index.html`):** Menerapkan gambar warehouse resmi berlogo YOTTA! (`background-size: cover; background-position: center center;`) dengan overlay tipis `bg-white/20` pada `#auth-login-screen` untuk Desktop & Mobile tanpa mengubah desain form maupun logika autentikasi.
  - **UI Packing Kosong Default & Tanpa Checkbox (`index.html` & `code.gs`):** Mengosongkan kolom `Qty Packing` secara *default* (tidak lagi terisi otomatis dari `Hasil Picking`, `code.gs` mengembalikan `null` jika `QtyDikemas` belum diisi) dan menghapus checkbox `Seluruh barang telah selesai dikemas & diverifikasi` beserta syarat centangnya, dengan tetap mempertahankan pembatasan hak akses PIC Barang, validasi stok, serta alur Picking → Packing → Checker → Finish.
- **v5.0.0 (Sistem Login, Keamanan Sesi & Manajemen Password Lengkap):**
  - **Skema `MasterUser` 13 Kolom A–M (`setup.gs` & `code.gs`):** Menambahkan kolom `Email`, `Salt`, `ResetTokenHash`, `ResetTokenExpires`, `FailedAttempts`, `LockedUntil`, dan `UpdatedAt` via *Safe Migration*. Akun `admin` diinisialisasi dengan password awal `admin123` ter-hash (`SHA-256 + Salt`).
  - **Keamanan Backend (`code.gs`):** `loginWithPassword()` (Username/Email + Password, proteksi brute-force kunci 15 menit setelah 5x gagal), `getSessionUser()` (idle timeout 30 menit), `logoutUser()`, `requestPasswordReset()` & `confirmPasswordReset()` (kode verifikasi 6 digit via `MailApp.sendEmail()`, masa berlaku 15 menit, tidak pernah mengirim password lama), `changeUserPassword()` (verifikasi password lama & cegah password sama), serta proteksi akses data pada `getInitialData(sessionToken)` dan `getPickingListData(sessionToken)`.
  - **Antarmuka Login & Manajemen Password YOTTA! (`index.html`):** Halaman Login full-screen responsif untuk Desktop (layout 2 kolom: hero branding YOTTA! + 4 kartu fitur di kiri & kartu login putih di kanan, latar belakang gudang & pita sudut hijau) dan Mobile (logo & judul di atas + kartu login putih di bawah), dilengkapi `Username / Email`, `Password` + ikon mata (*Show/Hide*), `Ingat Saya` (hanya menyimpan username/email, bukan password), `Lupa Password?`, tombol Login + loading spinner, modal **Lupa Password**, modal **Ganti Password**, menu **Logout**, serta pengelolaan Email & Password karyawan di modal Admin.
- **v4.8.0 (Kolom Forecasting & Re-Order Point (ROP) Otomatis di Analisis Stok):**
  - **Toolbar Parameter Forecasting (`index.html`):** Menambahkan pemilih **Tahun Outbound**, **Hari Kerja / Bulan** (default `25`), **Lead Time (Hari)** (default `7`) yang tersimpan di `localStorage`, serta tombol **Export CSV** (`exportForecastCsv()`).
  - **Perhitungan Otomatis per Item (`buildForecastRows()`):** Menghitung otomatis `Total Stock Out` (akumulasi outbound Jan–Des tahun terpilih), `Avg Quarterly Outbound` (`Total Stock Out / 4`), `Avg Monthly Outbound` (rata-rata bulan dengan outbound `> 0`), `Avg Daily Outbound` (`Avg Monthly / Hari Kerja`), `Kebutuhan Qty Waktu Tunggu` (`Avg Daily * Lead Time`), `Safety Stock` (`50% * Kebutuhan Waktu Tunggu`), `ROP` (`Kebutuhan Waktu Tunggu + Safety Stock`), `Selisih ROP` (`Actual Stock - ROP`), `Persentase Stok (%)` (`(Actual Stock / ROP) * 100` jika `ROP > 0`, else `0`), dan `Status ROP / Stock Minimal` lengkap dengan sorting dan paginasi.
- **v4.7.0 (Optimasi Responsive Design — Mobile 360–440px, Tablet 768–1023px & Desktop ≥1024px):**
  - **Breakpoint & CSS Global (`index.html`):** Menyelaraskan `@media screen and (max-width: 767px)` untuk proteksi anti-zoom iOS Safari, menambahkan `touch-action: manipulation` untuk respons sentuh cepat di iPhone & Android, serta `.no-scrollbar`.
  - **Tablet (`768–1023px`) & Desktop (`≥1024px`):** Header atas kini melakukan *wrap* rapi pada breakpoint `md:` dan baris `.nav-tab` mendukung `overflow-x-auto whitespace-nowrap` dengan `flex-shrink-0`, sambil mempertahankan tampilan Desktop (`lg:`) tetap utuh.
  - **Akses Akun Mobile & Modal Responsif (`360–440px`):** Menambahkan tombol akun ringkas (`#btn-user-account-mobile`) di Mobile Top Bar dan tombol **Kelola Akun (Admin)** di tab Profil Mobile; membungkus tabel Surat Jalan dengan `overflow-x-auto`, mengubah blok rincian & 3 TTD menjadi responsif (`grid-cols-1 sm:grid-cols-2` / `grid-cols-1 sm:grid-cols-3`), mengubah selector jenis transaksi menjadi `grid-cols-3 sm:grid-cols-5`, serta menggunakan `max-h-[92dvh]` pada modal besar.
- **v4.6.0 (Workflow Packing Terintegrasi Berdasarkan PIC Barang & Sesi Login):**
  - **Skema `MasterBarang` (14 Kolom A–N) & `MasterUser` (`setup.gs`):** Menambahkan kolom `PicBarang` (indeks `13`) pada `MasterBarang` via *Safe Migration* serta sheet baru `MasterUser` (`Username`, `NamaLengkap`, `Role`, `NamaPicBarang`, `PinHash` disiapkan untuk PIN di masa depan, `Status`).
  - **Sistem Akun Login Ringan Tanpa PIN & Validasi Sesi Server (`code.gs` & `index.html`):** `loginUserWithoutPin()`, `getSessionUser()`, `logoutUser()`, dan `saveMasterUser()` menggunakan UUID `sessionToken` (`CacheService` + `PropertiesService`).
  - **Master Data & Picking Terintegrasi (`index.html`):** Menambahkan input `PIC Barang` di modal Tambah/Edit Barang serta badge `PIC` pada Master Data & Picking.
  - **Packing Terintegrasi dengan Pembatasan & Validasi Backend (`code.gs` & `index.html`):** Order Packing tetap digabung utuh per `NoTransferRequest` & `DestinationBranch` (tidak dipisah per PIC). `openPackingWorkspace()` mengunci (`disabled`) kolom `Qty Packing` untuk SKU milik PIC lain (`Admin` bebas mengelola semua SKU). Tersedia 2 tombol: **Simpan Packing PIC Saya** (`finalizeToChecker=false`) dan **Selesai Packing & Kirim ke Checker** (`finalizeToChecker=true`). Backend `savePackingProgress()` memvalidasi `sessionToken`, `Role`, dan `PicBarang` sehingga manipulasi Qty SKU milik PIC lain ditolak di server.
- **v4.5.0 (Revisi Sistem Penomoran Dokumen Surat Jalan):**
  - **Format Baku `SJ-[KODE GUDANG]-[YYYYMMDD]-[NOMOR URUT]` (`code.gs`):** Menambahkan `resolveKodeGudangSJ_()` untuk memetakan gudang asal (`DC NSD` -> `NSD`, `Gudang Pusat` -> `PST`, `Gudang Return` -> `RET`, `Gudang Waste` -> `WST`) dan format 3 digit nomor urut (`001`, `002`, ...) yang otomatis reset ke `001` saat pergantian tanggal lokal.
  - **Auto Timezone & Counter Permanen Anti-Reuse (`code.gs` & `index.html`):** Frontend (`getLocalAutoTimezoneMeta()`) mengirimkan tanggal lokal perangkat (`YYYYMMDD`) serta zona waktu browser; backend menyinkronkan counter permanen di `PropertiesService.getScriptProperties()` (`SJ_SEQ_<KODE>_<YYYYMMDD>`) dengan sheet `SuratJalan` di dalam `LockService`, sehingga nomor unik, tetap, dan tidak pernah dipakai ulang meskipun baris/transaksi dihapus.
  - **Tampilan & Cetak Nomor Resmi Permanen (`code.gs` & `index.html`):** `buildSuratJalanMap_()` menyertakan `noSuratJalan` pada `getInitialData()` & `getPickingListData()`, sehingga kotak kanan atas Surat Jalan dan hasil cetak fisik selalu menampilkan nomor permanen (mis. `SJ-NSD-20261207-001`).
- **v4.4.0 (Desain Cetak Surat Jalan Profesional & Siap Print A4):**
  - **Kop Surat Resmi YOTTA! (`index.html`):** Mengganti ikon huruf `Y` polos pada `#surat-jalan-printable` dan jendela cetak dengan logo resmi YOTTA! (`#sj-logo-img`), judul **MY-STOCK • SURAT JALAN GUDANG**, dan kotak `No. Dokumen` beraksen hijau Yotta.
  - **Print Stylesheet Mandiri A4 (`printSuratJalan()`):** Menyusun layout cetak independen dengan `@page { size: A4 portrait; margin: 12mm 14mm; }`, kartu informasi pengiriman 2 kolom rapi (format tanggal `Batas Dibutuhkan` otomatis menggunakan `formatDateIndo()`), tabel barang dengan header hijau `#1D5218` & baris zebra, serta menyembunyikan kotak `<input>` form pengantar/penerima dari hasil cetak fisik.
  - **Blok Tanda Tangan Manual Bersih:** 3 kolom tanda tangan sejajar (*Petugas Checker*, *Driver / Ekspedisi*, *Penerima Outlet*) tanpa simbol `( .................... )` agar tim dapat menulis nama & tanda tangan manual menggunakan pulpen.
- **v4.3.0 (Logo Resmi YOTTA!, Branding My-Stock, & Tema Hijau Yotta):**
  - **Logo Resmi YOTTA! (`index.html`):** Mengganti seluruh logo embedded (`#app-logo-desktop`, `#app-logo-mobile`, dan `#app-logo-mobile-home`) menjadi logo resmi YOTTA! (`data:image/png;base64,...`).
  - **Tema Hijau Yotta (`index.html`):** Mengganti seluruh palet warna biru (`blue-*`, 472 kelas) beserta konfigurasi warna `tailwind.config` menjadi palet hijau (`green-*`, `#F2F9EC` s/d `#0A2409` dengan aksen hijau daun `#5A9B27` dan hijau tua `#1D5218` sesuai warna logo YOTTA!), mencakup header desktop/mobile, tab aktif, tombol, badge, dan seluruh kolom tabel bernuansa biru sebelumnya.
  - **Rebranding `G-Core WMS` → `My-Stock` (`index.html`, `code.gs`, `setup.gs`):** Mengubah seluruh label, judul halaman Web App, judul Surat Jalan, header ekspor Excel/CSV (`MyStock_*`), komentar, dan penyimpanan profil mobile (`yotta_mobile_profile`) menjadi `My-Stock`.
- **v4.2.0 (Penyesuaian Alur Picking -> Packing -> Checker & Pengurangan Stok Otomatis Setelah Checker):**
  - **Skema `DetailPickingList` (14 Kolom A–N):** Menambahkan `QtyDikemas` (`12`) dan `QtyLolosChecker` (`13`) via *Safe Migration* di `setup.gs`, dengan tetap menyimpan `QtyPermintaan`, `QtyDisiapkan`, dan `Shortage` secara terpisah.
  - **Filter Otomatis Picking -> Packing (`index.html`):** `openPackingWorkspace()` hanya menampilkan item dengan `qtyDisiapkan > 0` (item kosong/shortage 0 tidak masuk ke form Packing). `submitPackingDone()` menyimpan `qtyDikemas` aktual melalui `savePackingProgress()` di `code.gs` tanpa memotong stok.
  - **Filter Packing -> Checker & Verifikasi Fisik (`index.html`):** `openCheckerWorkspace()` hanya menampilkan item yang lolos dari Packing (`qtyDikemas > 0`) beserta kontrol checklist dan input `qtyLolosChecker`.
  - **Pengurangan Stok Otomatis 1x Setelah Checker (`code.gs` & `index.html`):** Saat Checker mengonfirmasi (`approveCheckerProceedSJ()`), sistem memanggil `generateSuratJalan()` yang dilengkapi *anti-double-deduction guard* (validasi status `!== "Finish"` dan cek duplikasi `NoTransaksi` di sheet `SuratJalan` di dalam `LockService`). Stok dipotong otomatis (`Stok Akhir = Stok Sebelum Checker - Qty Lolos Checker`), status berubah ke `Finish`, dan Surat Jalan langsung siap dicetak.
  - **History Operasional Lengkap (`LogAktivitasGudang`):** Setiap tahap otomatis mencatat ringkasan `Permintaan`, `Picking Ready`, `Shortage`, `Masuk Packing`, `Lolos Checker`, PIC & timestamp tiap tahap, `Stok Sebelum -> Sesudah`, serta nomor Surat Jalan.
- **v4.1.0 (Validasi Master Data Barang Saat Import Excel):**
  - **Validasi Produk Terdaftar (`index.html` & `code.gs`):** Setiap baris produk pada file Excel yang diunggah (`handleExcelFileInput`, `confirmSaveImportExcel`, dan `saveImportExcelOrders`) diperiksa terhadap daftar produk aktif di `MasterBarang`.
  - **Pengecualian Otomatis Barang Belum Terdaftar:** Barang yang tidak ditemukan di Master Data ditandai `Belum Terdaftar (Dikecualikan)` di tabel pratinjau dan otomatis dikecualikan dari penyimpanan ke `DetailPickingList`, perhitungan total Qty/Progress Picking, serta tahap Packing/Checker/Finish tanpa membuat barang baru secara otomatis.
- **v4.0.0 (Mode Mobile Yotta Stock, Alur Kerja Otomatis & Audit History Terintegrasi):**
  - **Beranda Mode Mobile (`index.html`):** Tampilan khusus perangkat mobile (`md:hidden`) dengan Header Hijau Yotta Stock (Logo, judul *Warehouse Management System*, Notifikasi ber-badge, Profil, sapaan `Halo, {Petugas}`, serta pemilih lokasi gudang & shift), **Bagian A: Operasional Utama** (grid 3 kolom: *Inbound, Picking, Packing, Checker, Return, Batal* — dengan *Batal* sebagai placeholder non-aktif), **Bagian B: Inventori & Kontrol** (grid 2 kolom: *Cycle Count, Transaksi*), serta **Bottom Navigation Bar 3 Tab** (*Beranda, Dashboard, Profil*).
  - **Laci Tugas Otomatis per Tahap & Profil Ringan (`index.html`):** Mengetuk kartu *Picking*, *Packing*, atau *Checker* membuka daftar order aktif sesuai statusnya secara *real-time* (termasuk tombol *Picking Gabungan* pada tahap Picking). Pengaturan nama petugas, gudang, dan shift di tab *Profil* tersimpan di `localStorage` dan otomatis mengisi kolom PIC.
  - **Audit Trail & History Otomatis (`setup.gs` & `code.gs`):** Menambahkan sheet `LogAktivitasGudang` dan 6 kolom audit kanan pada `PickingList` (`PicPacking`, `WaktuPicking`, `WaktuPacking`, `PicChecker`, `WaktuChecker`, `LokasiGudang`) via *Safe Migration*. Setiap perpindahan status (`Admin Input -> Picking -> Packing -> Checker -> Finish`) otomatis tercatat tanpa duplikasi order dan 100% berbagi database tunggal dengan Desktop.
- **v3.5.0 (Eliminasi Kolom & Field Harga Beli dari MasterBarang):**
  - **Penghapusan `HargaBeli` (`setup.gs`, `code.gs`, `index.html`):** Menghilangkan kolom `HargaBeli` dari skema `MasterBarang` (kini 13 kolom baku A–M: `KodeBarang` s/d `Catatan`), `COL_BARANG` di `code.gs`, serta input `#barang-harga` dan properti `hargaBeli` di `index.html`.
  - **Migrasi Aman dengan Backup Otomatis:** Memperbarui `migrateMasterBarangColumns()` di `setup.gs` untuk membuat salinan arsip `BackupMasterBarangYYYYMMDDHHmm` sebelum memindahkan seluruh data barang ke 13 kolom tanpa `HargaBeli` dan tanpa kehilangan data lama.
- **v3.4.0 (Picking Progress Formula Fix & Over-Demand Warning Modal):**
  - **Perbaikan Rumus Picking Progress (`index.html` & `code.gs`):** Mengubah penyebut perhitungan progres dari `qtyMaksimal` menjadi `Total Permintaan` ($\frac{\text{Jumlah Disiapkan}}{\text{Total Permintaan}} \times 100\%$), menghilangkan bug `0 >= 0` yang sebelumnya memunculkan `100% (Lengkap)` saat stok/jumlah masih `0`.
  - **4 Kondisi Status Ketat & Pembaruan Real-Time:** `evaluatePickingProgress()` menampilkan `0%` jika 0, `1%`–`99%` saat dalam proses, `100% (Lengkap)` hanya jika tepat sama dengan total permintaan, serta **`Peringatan: Melebihi Permintaan`** (merah) jika melebihi total permintaan, diperbarui seketika saat input diubah (`oninput` / `onchange`).
  - **Popup Peringatan Tengah Layar (`#modal-picking-over-warning`):** Menahan proses **Simpan** maupun **Bagi ke Packing** serta menampilkan daftar produk yang melebihi permintaan/stok tersedia di tengah layar untuk diperbaiki terlebih dahulu.
- **v3.3.0 (Master Data Spreadsheet Column Alignment, Physical Inflow/Outflow & Safe Backup Migration):**
  - **Struktur Baku 14 Kolom `MasterBarang` (`setup.gs` & `code.gs`):** Menghapus kolom `StokPusat` dari struktur dan tampilan Master Data, menambahkan kolom fisik `StokMasuk` (indeks 7) dan `StokKeluar` (indeks 8) setelah `StokAwal` (indeks 6), serta menyelaraskan urutan dan nama kolom Web App dengan spreadsheet.
  - **Backup Otomatis & Migrasi Non-Destruktif (`migrateMasterBarangColumns()` di `setup.gs`):** Menduplikasi sheet `MasterBarang` ke `BackupMasterBarangYYYYMMDDHHmm` sebelum migrasi, memetakan seluruh data lama secara akurat berdasarkan header aktual, dan menghitung akumulasi awal `StokMasuk`/`StokKeluar` dari `TransaksiStok` tanpa reset data.
  - **Penyelarasan UI & Pertahanan Fungsi Gudang (`index.html` & `code.gs`):** Menghapus input `Pusat` pada modal Tambah/Edit Barang (`#modal-barang`), mempertahankan riwayat `StokMasuk`/`StokKeluar` saat edit barang, serta menjaga fungsi gudang di Overview, Transaksi, Cycle Count, dan Analisis Stok melalui stok efektif $\max(0, \text{TotalStok} - \text{StokReturn} - \text{StokWaste})$.
- **v2.5.0 (Master Data Warehouse Stock Card System & Calculation Logic):**
  - **Restrukturisasi 10 Kolom Master Data:** Menghapus kolom `Pusat` dan menyusun urutan baku: `Kode`, `Nama Barang`, `Satuan`, `Min`, `Stock Awal`, `Stock Masuk`, `Stock Keluar`, `Return`, `Waste`, dan `Stock Akhir` (disertai `Status` dan tombol `Aksi`).
  - **Prinsip Kartu Stok Warehouse (Stock Card Calculation):** Mengimplementasikan formula $\mathbf{Stock\ Akhir} = \mathbf{Stock\ Awal} + \mathbf{Stock\ Masuk} - \mathbf{Stock\ Keluar} + \mathbf{Return} - \mathbf{Waste}$ yang terhubung dinamis dengan seluruh mutasi transaksi di `TransaksiStok`.
  - **Integritas Saldo & Rollback:** `Stock Awal` ditetapkan permanen saat pendataan master barang dan tidak terpengaruh oleh mutasi, sementara penghapusan transaksi otomatis membatalkan mutasi stok dan mengembalikan `Stock Akhir` ke posisi sebelum transaksi.
  - **Universal Early Stub Registry:** Menjamin seluruh fungsi antarmuka terdaftar di `<head>` dan dibungkus aman untuk mencegah `ReferenceError` pada lingkungan iframe Google Apps Script.
- **v2.4.1 (Hotfix: Runtime Scope Isolation & Google Apps Script Iframe Compatibility):**
  - **Resolusi ReferenceError `switchTab`:** Mengatasi kendala evaluasi skrip tertutup (*closure/eval*) pada iframe sandbox Google Apps Script dengan mendaftarkan seluruh 46 fungsi interaktif (termasuk `switchTab`, `setGlobalFilterGudang`, `openConfirmDeleteTrxModal`, `executeDeleteTransaksi`, dll.) secara eksplisit ke objek global `window`.
  - **Early Stub Queueing di `<head>`:** Menambahkan implementasi awal `window.switchTab` di bagian `<head>` untuk menangani dan mengantrekan klik navigasi tab sebelum seluruh skrip selesai dimuat tanpa memicu galat runtime.
  - **Inisialisasi Kebal State Iframe (`initApp`):** Mengganti ketergantungan pasif pada event `DOMContentLoaded` dengan pemeriksaan `document.readyState === 'loading' ? ... : setTimeout(initApp, 10)` sehingga fungsi `refreshData(false)` dijamin 100% selalu dieksekusi saat halaman dimuat dalam iframe Google Apps Script.
  - **Eliminasi Sintaks Modern ES2020 (`?.` Optional Chaining):** Merefaktor seluruh operator `?.` menjadi pengecekan nilai aman berbasis standar ES5/ES6 untuk menjamin kompatibilitas pada seluruh engine peramban seluler dan desktop.
  - **Banner Diagnostik Dismissible:** Menambahkan tombol tutup (✕) pada banner diagnostik eror JavaScript agar tidak menghalangi tampilan saat pengujian operasional.
- **v3.2.0 (Optional Checklist Selection, Bulk Delete & Batch Picking Modal Simplification):**
  - **Opsi Checklist & Pilih Semua pada Tabel Operasional Gudang (`index.html`):** Menambahkan kolom checkbox di sisi kiri setiap baris transaksi pada `#operational-table-body` dan checkbox **Pilih Semua** (`#chk-flow-select-all`) di header tabel yang hanya memilih transaksi yang sedang tampil sesuai filter aktif. Bersifat opsional sepenuhnya tanpa mengubah alur normal.
  - **Hapus Transaksi Massal (`deleteMultiplePickingLists()` di `code.gs` & `#flow-bulk-actions` di `index.html`):** Menyediakan bilah aksi kontekstual saat ada item tercentang untuk menghapus satu, beberapa, atau seluruh transaksi terpilih sekaligus dalam satu kunci `LockService`, dilengkapi peringatan khusus di `#modal-confirm-delete-picking` apabila terdapat transaksi berstatus `Finish`.
  - **Picking Gabungan Selektif & Penghapusan Daftar "Transaksi Tergabung":** Memperbarui `openBatchPickingWorkspace()` agar memproses hanya transaksi terpilih jika ada yang dicentang (dengan validasi status wajib `Picking`/`Pending`), atau tetap memproses semua tahap `Picking` jika 0 transaksi dicentang. Menghapus blok daftar panjang **"Transaksi Tergabung"** (`#batch-ws-trs`) dari `#modal-batch-picking-workspace`.
- **v3.1.0 (Consolidated Batch Picking, Dual Progress Indicators, Grouped Packing & Modern Header Refinement):**
  - **Picking Gabungan Seluruh Transaksi (Batch Picking):** Tim gudang dapat mengambil seluruh kebutuhan produk yang sama dari berbagai pesanan berstatus `Picking` secara terkonsolidasi menjadi satu baris ringkasan (contoh: Cireng dari TR-01, TR-02, TR-03 dijumlahkan ke satu kuantitas total permintaan).
  - **Dual Progress Tracking Terpisah:** Memisahkan indikator persentase **Picking Progress** ($\frac{\text{Total Qty Disiapkan}}{\text{Total Qty Maksimal yang Dapat Diambil}} \times 100\%$) dan **Outlet Fulfillment** ($\frac{\text{Total Qty Disiapkan}}{\text{Total Permintaan Awal}} \times 100\%$) agar capaian kerja tim gudang dan pemenuhan kebutuhan outlet terpantau secara transparan dan proporsional.
  - **Alokasi Otomatis & Grouping Packing per No. Transaksi & Tujuan:** Backend `saveBatchPickingProgress()` di `code.gs` mendistribusikan hasil barang yang disiapkan ke masing-masing transaksi di `DetailPickingList` secara sekuensial. Pada tahap Packing, barang dikelompokkan kembali secara presisi per nomor transaksi dan cabang tujuan untuk mencegah barang tertukar.
  - **Tahapan Alur Operasional 4-Langkah Komprehensif:** Integrasi alur kerja gudang: Import Excel (.xlsx/.xls/.csv) $\rightarrow$ Picking Gabungan $\rightarrow$ Packing Grouping $\rightarrow$ QC Checker $\rightarrow$ Penerbitan Dokumen Surat Jalan Cetak.
  - **Penyelarasan Header & Navigasi (Clean Emerald-White Theme):** Top bar hijau (`bg-emerald-800`) dikunci khusus pada logo YOTTA!, judul aplikasi, filter gudang, dan tombol refresh; bilah navigasi menu (`<nav>`) tampil bersih dengan latar putih (`bg-white`), penanda tab aktif hijau emerald lembut (`bg-emerald-50 text-emerald-700 font-bold`), dan border tipis yang elegan di desktop dan mobile.
- **v2.4.0 (Transaction Deletion & Automatic Cross-Warehouse Stock Rollback):**
  - **Mekanisme Rollback Stok Otomatis (`deleteTransaksi()` di `code.gs`):** Menambahkan fungsi hapus transaksi berbasis `LockService` yang membatalkan pengaruh mutasi secara matematis pada **Gudang Pusat**, **Gudang Return**, maupun **Gudang Waste** untuk seluruh jenis transaksi (`Masuk`, `Keluar`, `Return`, `Waste`, `Transfer`, dan `Penyesuaian`), lengkap dengan validasi anti-stok minus serta pembaruan `TotalStok`.
  - **Kolom Aksi & Modal Konfirmasi Rollback (`index.html`):** Menambahkan tombol hapus pada tabel `Transaksi Stok` serta **Custom Modal (`#modal-confirm-delete-trx`)** yang menampilkan pratinjau dampak rollback stok sebelum eksekusi, lalu menyinkronkan ulang `Master Data`, `Overview & Dashboard`, `Transaksi Stok`, dan `Analisis Stok` secara otomatis.
- **v2.3.6 (Initial Stock "AWAL" Mathematical Reconstruction for Legacy Rows):**
  - **Penghilangan Fallback Stale pada `code.gs`:** Mengubah `getInitialData()` di `code.gs` agar mengembalikan `stokAwal: null` ketika kolom `StokAwal` di Google Sheets (`MasterBarang`) masih kosong (alih-alih menimpanya dengan `totalStok` terkini setelah pengurangan).
  - **Rekonstruksi Stok Awal di Frontend (`index.html`):** Pada `renderMasterTable()`, jika `b.stokAwal` bernilai `null`, sistem otomatis menghitung ulang saldo awal historis dengan rumus $\text{Stok Awal} = \max(0, \text{Stok Akhir} - \text{Masuk} + \text{Keluar})$. Hasilnya, selisih antara `AWAL`, `KELUAR`, dan `STOK AKHIR` tampil 100% klop dan terbaca jelas di layar.
- **v2.3.5 (Master Data "Stok Akhir" Column Rename & Outbound Sync Reinforcement):**
  - **Penamaan Kolom "Stok Akhir":** Mengubah label header kolom `Total` menjadi `Stok Akhir` pada tabel Master Data (`#section-master` di `index.html`) agar lebih intuitif bagi tim operasional gudang di lapangan.
  - **Perhitungan Dinamis Sisa Stok Fisik Terkini:** Memperkuat fungsi `renderMasterTable()` agar kolom **Stok Akhir** selalu menghitung akumulasi sisa fisik gudang terkini ($\text{Pusat} + \text{Retur} + \text{Waste}$) setelah pengurangan transaksi **Barang Keluar**.
  - **Sinkronisasi Aman Pemotongan Lokal Barang Keluar:** Memperkuat pencocokan kode barang secara *case-insensitive & trimmed* pada `handleSaveTransaksi()` (disertai pemanggilan `renderMasterTable()`) dan `executeOutboundLogging()` agar setiap transaksi Barang Keluar otomatis memperbarui **Stok Pusat** dan **Stok Akhir** di antarmuka secara instan tanpa mengubah fitur atau alur transaksi yang sudah berjalan.
- **v2.3.4 (Zero-Popup Policy: Custom Delete Confirmation Modal for Picking List):**
  - **Eliminasi Total Popup Browser Native (100% Zero-Popup):** Mengganti panggilan dialog konfirmasi bawaan browser terakhir (`confirm()`) pada aksi hapus Picking List dengan **Custom Delete Confirmation Modal (`#modal-confirm-delete-picking`)**.
  - **Desain Dialog Khusus Penghapusan:** Menggunakan aksen Rose/Merah (`from-rose-700 to-rose-900`), ikon vektor tempat sampah SVG dalam pendar lingkaran merah, badge monospace nomor transfer request (`TF...`), rincian cabang tujuan, dan kartu peringatan keamanan data permanen.
  - **Tombol Aksi Aman & Reaktif:** Menyediakan tombol "Batal" dan "Ya, Hapus Dokumen" dengan animasi sentuh (*active:scale-95*), indikator pemuatan spinner saat eksekusi hapus, serta notifikasi toast informatif setelah data terhapus.
- **v2.3.3 (Human-Crafted Outbound Confirmation Modal & Seamless Transaction Logging):**
  - **Eliminasi Popup Browser Kaku:** Menggantikan dialog native `window.confirm()` yang menampilkan teks teknis URL Google Apps Script (`googleusercontent.com`) dengan modal dialog kustom modern bertema resmi Yotta (`#modal-confirm-outbound`).
  - **Desain Floating Centered Dialog Elegan:** Header gradasi hijau emerald (`from-emerald-800 to-emerald-950`), ikon vektor SVG outbound dalam badge pendar, badge nomor transfer request monospace, rincian cabang tujuan, 2 kotak metrik ringkas (Total SKU & Total Fisik Unit), pratinjau daftar barang yang siap dikeluarkan (*scrollable list with verified badges*), serta alert peringatan dampak fisik stok gudang.
  - **Tombol Aksi Ergonomis & Interaktif:** Tombol "Batal" dan "Ya, Catat Barang Keluar" beranimasi halus (*active:scale-95*) dan indikator pemuatan spinner saat mutasi diproses.
  - **Sinkronisasi End-to-End Transaksi Stok:** Transaksi keluar langsung dicatat ke log `appState.transaksiList` dan secara otomatis memotong stok fisik Gudang Pusat, memperbarui neraca overview, dan tersinkronisasi ke backend Google Sheets saat terhubung online.
- **v2.3.2 (Strict Picking Quantity Cap & Over-Picking Prevention Engine):**
  - **Pembatasan Maksimal Qty Disiapkan (Anti Over-Picking):** Menerapkan aturan validasi ketat bahwa kuantitas barang yang disiapkan oleh tim gudang pada modul Picking List tidak boleh melebihi kuantitas permintaan fisik ($\text{Qty Disiapkan} \le \text{Qty Permintaan}$).
  - **Proteksi UI Tombol & Auto-Clamp Input:**
    - Tombol `+` otomatis terkunci (*disabled*) dengan visual memudar (`opacity-40 cursor-not-allowed`) begitu mencapai batas permintaan, disertai pesan peringatan interaktif jika dicoba ditekan.
    - Tombol `-` otomatis dinonaktifkan saat kuantitas bernilai `0` (mencegah kuantitas negatif).
    - Kotak input angka manual dilengkapi atribut `min="0"` dan `max="${qtyMinta}"`, serta logika *auto-clamp* di `handleQtyDisiapkanChange()` yang secara otomatis memotong angka kembali ke batas maksimal permintaan jika pengguna mengetik angka berlebih.
  - **Proteksi Sanitasi Sisi Server (`code.gs`):** Memperbarui fungsi `updatePickingProgress()` di backend dengan rumus penjepit:
    $$\text{qtySiap} = \min(\text{qtyMinta}, \max(0, \text{qtySiap}))$$
    sehingga data yang tersimpan di Google Sheets (`DetailPickingList`) dan transaksi Outbound 100% konsisten serta aman dari kelebihan pengeluaran barang.
- **v2.3.1 (Hotfix: SwitchTab Syntax Error Resolution & Total Clickability Restoration):**
  - **Identifikasi Akar Masalah (Root Cause):** Terdapat baris pernyataan `renderPickingDashboard();` yang terselip secara tidak sengaja di antara klausa `else if (tabName === 'analisis')` dan `else if (tabName === 'picking')` pada fungsi `switchTab()` di `index.html`. Hal ini memicu `SyntaxError: Unexpected token 'else'` pada tahap kompilasi JavaScript browser, yang menyebabkan seluruh script berhenti dieksekusi, fungsi klik tidak terdefinisi, dan data tertahan di angka 0.
  - **Perbaikan Presisi (Surgical Fix):** Menghapus pernyataan terselip tersebut dan menyelaraskan struktur logika `if...else if` di `switchTab()` sehingga seluruh perutean tab berjalan mulus.
  - **Verifikasi Mandiri via CDP:** Diuji secara mendalam menggunakan Chrome/Edge DevTools Protocol (CDP) headless; seluruh fungsi global (`switchTab`, `renderMasterTable`, `renderPickingDashboard`, `refreshData`) terverifikasi aktif dan bebas dari error runtime/sintaks.
- **v2.3.0 (Import Picking List via PDF Transfer Request & Real-Time Monitoring Engine):**
  - **Ekstraksi PDF Transfer Request Client-Side (Zero Quota GAS):** Integrasi library resmi PDF.js via CDN (`pdf.min.js`) di `index.html` yang mengekstrak teks Transfer Request PT. Yotta Berkah Mulia secara instan (0-detik) di browser tanpa risiko timeout 6 menit Google Apps Script.
  - **Proteksi Anti-Duplikasi Dokumen:** Memeriksa `NoTransferRequest` pada database sebelum commit import; dokumen yang sama tidak dapat diimport dua kali.
  - **Tabel Pratinjau Sebelum Simpan:** Menampilkan modal verifikasi hasil pembacaan PDF (`No Transfer`, `Tanggal`, `Cabang Asal`, `Cabang Tujuan`, `Proyek`, serta tabel daftar produk, satuan, dan kuantitas permintaan) sebelum pengguna mengesahkan import.
  - **Picking Workspace & Kalkulasi Real-Time:** Lembar kerja input `Qty Disiapkan` bagi tim gudang dengan auto-hitung persentase per produk ($\min(100\%, \frac{\text{Qty Disiapkan}}{\text{Qty Permintaan}} \times 100\%)$) dan kartu persentase keseluruhan (Overall Progress) yang dihitung dari rata-rata unweighted seluruh item.
  - **Status Picking Otomatis:** Perubahan status otomatis: `Pending` (belum disiapkan), `In Progress` (sedang disiapkan), dan `Completed` (seluruh barang tuntas 100%).
  - **Dasbor Monitoring Supervisor:** Dasbor pemantauan komprehensif pada tab `Picking List` yang menyajikan metrik kartu ringkasan, pencarian, filter status, tabel monitoring progress, nama PIC, dan tombol aksi pembukaan lembar kerja.
  - **Zero Stock Deduction Guard:** Proses import PDF dan pencatatan Qty Disiapkan murni sebagai kontrol persiapan barang dan TIDAK mengurangi stok gudang fisik sampai pengguna menekan tombol "Catat Barang Keluar (Outbound)".
  - **Safe Migration Google Sheets:** Inisialisasi sheet `PickingList` dan `DetailPickingList` secara idempoten di `setup.gs` serta 4 fungsi RPC backend di `code.gs`.
- **v2.2.0 (Integrated Inflow & Outflow Columns in Master Data Table):**
  - **Penambahan Kolom Masuk & Keluar pada Master Data:** Menyisipkan kolom `Masuk` dan `Keluar` tepat di samping kolom `Awal` pada tabel Master Data (`index.html`). Tabel kini menyajikan 13 kolom lengkap yang mencerminkan persamaan akuntansi stok fisik:
    $$\mathbf{AWAL} + \mathbf{MASUK} - \mathbf{KELUAR} \longrightarrow \mathbf{PUSAT} + \mathbf{RETUR} + \mathbf{WASTE} = \mathbf{TOTAL}$$
  - **Kalkulasi Akumulasi Mutasi per Produk (Client-Side Dynamic Aggregation):** Fungsi `renderMasterTable()` secara dinamis menghitung seluruh transaksi masuk (`+totalMasuk`) dan transaksi keluar (`-totalKeluar`) per SKU secara aman (*trimmed & case-insensitive*) dari data transaksi in-memory (`appState.transaksiList`).
  - **Keamanan Skema Database (Zero-Risk):** Pembaruan ini murni pada agregasi tampilan frontend, mempertahankan 100% kompatibilitas dan integritas skema sheet `MasterBarang` di Google Sheets tanpa risiko kegagalan data.
- **v2.1.0 (Actual-Date Transaction Recording & Strict Period Reconstruction):**
  - **Input Tanggal Transaksi Sebenarnya (Backdate / Real Date):** Menambahkan field `<input type="datetime-local" id="trx-tanggal">` pada modal transaksi `#modal-transaksi` di `index.html`. Pengguna bebas memilih tanggal terjadinya transaksi fisik (baik hari ini, kemarin, 1 November, maupun tanggal lampau lainnya).
  - **Penyimpanan Tanggal Sebenarnya ke Database Google Sheets:** Memperbarui `saveTransaksi()` di `code.gs` untuk memprioritaskan dan menyimpan tanggal riil yang dikirim oleh pengguna ke sheet `TransaksiStok` (tidak lagi memaksakan tanggal sistem dibuka).
  - **Penyempurnaan Rekonstruksi Neraca Stok Periodik:** Algoritma `calculateStockBalance()` di `index.html` diperkuat dengan pencocokan kode produk aman (*case-insensitive & trimmed*). Mutasi Masuk, Keluar, dan Transfer dihitung murni dari transaksi yang tanggal transaksinya berada di dalam rentang periode terpilih, sehingga filter per 1 November 2026 hanya menampilkan mutasi tanggal 1 November dan merekonstruksi posisi stok riil secara akurat.
- **v10.0.0 (Barcode Management Opsional — QR Code 2D, Linear Code 128, Scan Kamera/USB, Generate & Print):**
  - **Backend & Auto-Migration (`lib/wms-barcode.js`, `api/rpc.js`):** Menambahkan kolom non-destruktif `isbn` & `barcode_code` pada `master_barang`, serta 3 RPC (`getBarcodeManagementData`, `lookupBarcodeScan`, `saveProductBarcodeMeta`). **RBAC ketat:** Generate/Edit/Print Barcode **hanya Admin & Supervisor** (diblokir di frontend maupun backend), sedangkan **Scan Barcode** tersedia sebagai fasilitas opsional bagi semua user operasional tanpa mengubah stok maupun alur kerja yang berjalan.
  - **Fitur Scan Barcode:** Mendukung **Kamera Webcam/Smartphone** (`html5-qrcode`), **USB/Bluetooth Scanner**, dan **Input Manual** untuk **QR Code (2D)** & **Linear Barcode (1D Code 128)** dengan anti-duplikat scan. Membedakan barcode **Produk** (menampilkan 11 info aktual: Nama, SKU, ISBN, Barcode, Kategori, Lokasi Warehouse, Area/Zona, Rak & Tingkat, Ready Stock, Allocated Stock, Status) dan **Lokasi Rak** (Warehouse, Area, Rak, Tingkat, daftar produk tersimpan).
  - **Generate, Preview & Print Label (`JsBarcode` + `qrcodejs`):** Label produk (SKU/ISBN, pilih 1D/2D) dan label lokasi rak (standar 1D Code 128 dari lokasi aktual `master_barang.lokasi_rak`), cetak satuan maupun massal, pengaturan ukuran label, jumlah salinan, kolom (1–4), dan margin cetak. Selaras dengan **Mode Sandbox Demo**.
- **v9.9.0 (Zona Kamera Bingkai Lurus + Hapus Surat Jalan & Foto):**
  - **Zona Pengambilan Foto (`#modal-sj-camera-scanner`):** Kamera langsung dengan **bingkai panduan lurus**, 4 sudut biru, grid bantu 3×3, dan pemotongan otomatis (*auto-crop*) sesuai kotak panduan agar foto Surat Jalan selalu rapi dan lurus (dengan fallback kamera bawaan jika browser menolak izin).
  - **Hapus Surat Jalan & Foto:** Menambahkan RPC **`deleteInboundSuratJalan`** (`lib/wms-inbound.js`, `api/rpc.js`) dengan audit log `DELETE_SURAT_JALAN`, modal konfirmasi khusus (`#modal-confirm-delete-sj`), tombol **`Hapus`** pada kartu Surat Jalan di halaman Detail Inbound, serta tombol **`Hapus Foto`** di Form Inbound & Modal Tambah Surat Jalan. Selaras dengan **Mode Sandbox Demo**.
- **v9.8.0 (Mode Scan Dokumen Surat Jalan + Wajib Foto Jelas + Auto-Reset Form Partial Inbound):**
  - **Auto-Reset Penerimaan Lanjutan:** Saat PO berstatus `Partial` dibuka kembali untuk kedatangan berikutnya, kolom `Nama Driver`, `Tanda Tangan Driver`, `Nama Penerima`, `Tanda Tangan Penerima`, `Nomor Polisi`, `Telepon Driver`, `Catatan`, dan daftar input `Surat Jalan` otomatis di-reset kosong. Surat Jalan baru digabungkan (`appendSuratJalan`) tanpa menimpa Surat Jalan kedatangan sebelumnya.
  - **Mode Scan Tajam & Validasi Wajib Foto Jelas (`processSuratJalanImage`):** Menambahkan validasi otomatis resolusi minimum (`800×400 px`), kecerahan minimum (anti-gelap), dan ketajaman (*Laplacian variance* anti-blur), serta 2 mode peningkatan gambar langsung di browser (**Warna Tajam** & **Scan Hitam-Putih ala CamScanner**). Upload foto jelas bersifat **wajib** saat menambah Surat Jalan.
- **v9.7.0 (Halaman Detail Inbound + Multi Surat Jalan & Foto Surat Jalan):**
  - **Database & Backend (`db/schema.sql`, `lib/wms-inbound.js`, `api/rpc.js`):** Menambahkan kolom non-destruktif `driver_phone`, `vehicle_plate`, dan `surat_jalan_list` (`JSONB`) pada `inbound_transactions` lengkap dengan auto-migration aman, serta RPC baru `addInboundSuratJalan` untuk menambah banyak Surat Jalan (beserta foto terkompresi) dalam 1 nomor dokumen Inbound.
  - **Tampilan Detail Inbound (`#inb-detail-view`):** Header card rapi, 4 kartu tahapan progres (`PO Diimpor`, `Penerimaan`, `Tanda Tangan`, `Bukti Terima`), **3 kartu ringkasan** sejajar (**Informasi Dokumen** tanpa Seller, **Penerimaan & Logistik** tanpa Jenis Armada, dan **Dokumentasi & Tanda Tangan** hanya Foto Surat Jalan tanpa Foto Armada + TTD Driver/Penerima), serta tab **`Surat Jalan (N)`** & **`Produk (M)`** (tetap menampilkan seluruh SKU PO termasuk yang sudah diterima FULL).
  - **Form Inbound & Modal Tambah Surat Jalan:** Menambahkan input `Nomor Polisi`, `Telepon Driver`, dan daftar multi Surat Jalan + upload foto pada `#modal-inbound-form` serta modal `#modal-add-inbound-sj`. Selaras dengan **Mode Sandbox Demo**.
- **v9.6.0 (Desain Excel Berwarna G-Core WMS + Perbaikan Kolom Kosong Outbound Pending):**
  - **Engine Styling Excel (`xlsx-js-style@1.2.0`):** Mengganti CDN SheetJS standar menjadi `xlsx-js-style` (drop-in compatible) sehingga seluruh **8 modul Laporan** + **Laporan Return/Waste Detail** otomatis terunduh dengan **banner judul G-Core WMS biru tua (`#0A367E`)**, **bar metadata tanggal/petugas/jumlah baris**, **header biru (`#0F4C9C`) + AutoFilter**, **baris zebra (`#FFFFFF`/`#F5F8FD`)**, **border tipis**, **badge warna status otomatis** (`Completed`/`Finish`/`Aman` hijau, `Partial`/`Packing` biru, `Picking`/`Open`/`Pending` kuning, `Habis`/`Waste`/`Shortage` merah), **baris TOTAL KESELURUHAN otomatis**, **format angka `#,##0`**, dan **auto-fit lebar kolom**.
  - **Perbaikan Mapping Kolom Outbound:** Memperbaiki `downloadReportExcel` (`outbound` & `outbound_pending`) agar membaca `noTransferRequest`, `originBranch`, `destinationBranch`, serta menjumlahkan `qtyPermintaan` & `qtyDisiapkan` dari `appState.detailPickingList`.
- **v9.5.0 (Redesign Halaman Detail Outbound & Perapihan Halaman Login):**
  - **Halaman Detail Outbound (`#outbound-detail-view`):** Menjadikan **No. Transaksi** pada tabel Outbound dapat diklik (pola konsisten seperti Inbound). Menampilkan header transaksi + status, **2 kartu ringkasan** sejajar tanpa panel Rangkuman Resi: **Informasi Dokumen** (`No. Dokumen`, `No. Referensi`, `Tanggal Dokumen`, **`Nama Outlet`**, `Dibuat Oleh` — tanpa Batas SLA & Prioritas) dan **Informasi Picking dan Packing** (`Di Picking Oleh`, `Waktu Picking`, `Di Packing Oleh`, `Waktu Packing`, `Progres Item` + **Persentase Fulfillment** & progress bar aktual — tanpa Alur Picking & Area Staging).
  - **Daftar Produk Outbound:** Mengganti tampilan daftar resi menjadi tabel **Daftar Produk** (10 kolom: `No.`, `Kode Produk`, `Nama Produk`, `Satuan`, `Qty Pesanan`, `Qty Picking`, `Qty Packing`, `Progress Fulfillment`, `Status`, `Aksi`) lengkap dengan pencarian kode/nama produk, total produk, total kuantitas pesanan, dan progress bar per produk.
  - **Halaman Login G-Core WMS:** Menghapus kartu **`Koneksi Aman & Terenkripsi`** beserta ikon/badge `SSL 256-bit Secure Authentication` dari UI tanpa menonaktifkan keamanan autentikasi backend/HTTPS.
- **v9.4.0 (Redesign Tampilan Daftar & Detail Inbound + Fixed Desktop Sidebar):**
  - **Sidebar Menetap (Desktop):** Mengunci `#app-shell-layout` dan `#app-main-col` dengan `md:h-screen md:overflow-hidden` serta memindahkan scroll vertikal ke `#main-content-container` (`md:overflow-y-auto`) sehingga sidebar kiri diam/menetap dan hanya isi halaman di tiap menu yang naik-turun.
  - **Daftar Inbound Unified Card:** Memperbarui `#section-inbound` (`#inb-list-view`) dengan 1 kartu putih terpadu (toolbar filter + tabel full-width), strip ringkasan kompak (`Total PO`, `Open`, `Partial`, `Completed`), badge status lembut, dan **No. Referensi / Nomor Dokumen** yang dapat diklik — sambil mempertahankan 100% kalimat & kolom asli G-Core WMS.
  - **Halaman Detail Inbound (`#inb-detail-view`):** Menambahkan fungsi `openInboundDetailView(poRef)` & `closeInboundDetailView()` lengkap dengan tombol kembali, status badge, aksi `Cetak / PDF` / `Lanjutkan Terima` / `Koreksi TTD`, **4 kartu tahapan progres**, **3 kartu ringkasan** (Informasi Dokumen, Pemasok & Penerimaan, Pengesahan Tanda Tangan Digital Driver & Penerima), serta tabel **Detail Barang PO** penuh (termasuk SKU yang sudah diterima FULL).
- **v9.3.0 (Penguncian Partial Inbound & Penyembunyian SKU Full dari Form Input):**
  - **Backend (`lib/wms-inbound.js`):** Memperbarui `saveInboundTransaction()` agar hanya memblokir edit pada PO yang `Validated && Completed`. Mendukung akumulasi aman via `qtyReceivedDelta` (`Terima Baru`, divalidasi `0 <= delta <= sisa`) serta `prevQty` terkunci dari `inbound_items`/`purchase_order_items` (`newTotal = prevQty + delta`). Penambahan stok dilakukan idempoten hanya untuk selisih `delta > 0` agar tidak terjadi stok ganda pada PO `Partial` yang dilanjutkan.
  - **Frontend & Sandbox Demo (`index.html`):** Mengubah kolom tabel `#modal-inbound-form` menjadi `Kode | Nama Barang | Qty PO | Sudah Diterima | Terima Baru | Sisa`. SKU yang sudah diterima full (`sisa === 0`) otomatis disembunyikan dari daftar input (dengan banner `#inb-form-hidden-info`), namun tetap utuh di PostgreSQL, tampilan detail read-only, dan PDF Bukti Penerimaan. Memperbarui kondisi tombol aksi pada tabel desktop, kartu mobile, dan modal tugas mobile agar PO `Partial` tetap dapat dilanjutkan.
- **v9.2.0 (Lead Time & Vendor per Bahan Baku / SKU untuk Forecasting & ROP):**
  - **Database (`db/schema.sql`, `lib/wms-inventory.js`):** Menambahkan kolom non-destruktif `vendor` (`VARCHAR(160)`) dan `lead_time_days` (`INTEGER`, `NULL` = ikut Default LT) pada tabel `master_barang`, lengkap dengan auto-migration aman saat `getInitialData()` & `updateBarangLeadTime()`.
  - **Backend (`lib/wms-inventory.js`, `api/rpc.js`):** Memperbarui `getInitialData()` & `saveBarang()`, serta mendaftarkan RPC `updateBarangLeadTime(kodeBarang, leadTimeDays, vendor, sessionToken)`.
  - **UI/UX & Rumus (`index.html`):** Menambahkan input `Vendor / Supplier` dan `Lead Time (Hari)` di Form Master Barang, mengubah `#fc-leadtime` menjadi **`Default LT (Hr):`**, menambahkan kolom inline-editable **`Lead Time (Hr)`** + info Vendor di tabel **Analisis Perputaran & Forecasting ROP**, memperbarui `exportForecastCsv()` (`Vendor`, `LeadTime_Hari`), serta memperbarui data simulasi Demo Sandbox.
- **v9.1.0 (Mode Sandbox Demo Terisolasi di Browser / `localStorage`):**
  - Pengunjung tombol **`Akun Uji Coba`** masuk ke **Mode Sandbox Demo Lokal** (`DEMO_SANDBOX_SESSION`, `localStorage: gcore_demo_sandbox_v1`) dengan dataset contoh realistis.
  - **0% membaca / 0% mengubah database PostgreSQL asli** — seluruh transaksi (Master Barang, Inbound PO + Signature, Picking, Return GOOD/WASTE + foto, Waste Gudang + foto, Cycle Count, Laporan Excel/PDF) bebas diuji coba secara terpisah per browser pengunjung, dilengkapi tombol **`Reset Data Demo`**.
- **v9.0.0 (Pengembangan Menu Return & Waste Terpisah + Foto Wajib + Monitoring Real-Time + Notifikasi Suara):**
  - **Database Baru (`db/schema.sql`):** Menambahkan 3 tabel non-destruktif `return_transactions`, `waste_transactions` (kolom `sumber_waste`: `RETURN` vs `GUDANG`), dan `wms_notifications` (`event_key` unik anti-duplikat).
  - **Backend (`lib/wms-return-waste.js`, `api/rpc.js`):** Menambahkan RPC `saveReturnReceipt`, `saveWarehouseWaste`, `getReturnWasteMonitoringData`, `getRwNotifications`, `markRwNotificationRead` dengan transaksi PostgreSQL (`FOR UPDATE`) dan pemisahan 3 kondisi stok (**Return GOOD** menambah stok layak jual, **Return WASTE** masuk Waste sumber `RETURN`, **Waste Gudang** mengurangi stok gudang asal masuk Waste sumber `GUDANG`).
  - **UI/UX (`index.html`):** Menambahkan halaman **Monitoring Return & Waste** (Tab A Return, Tab B Waste Gudang, filter, thumbnail & zoom foto, ekspor `.xlsx`), form Return (`GOOD + WASTE === Qty Diterima`, foto wajib), form Waste Gudang (foto & catatan penyebab manual wajib), serta **Notifikasi Suara berbeda** (Web Audio API, toggle On/Off suara, opsional Browser Notification, klik notifikasi membuka detail & foto).
- **v8.1.0 (Akun Demo / Uji Coba Read-Only Multi-Sesi):**
  - Menambahkan RPC `loginDemoAccount` (`lib/wms-auth.js`, `api/rpc.js`) tanpa hardcode password di frontend. Otomatis membuat/memperbarui akun `demo` (role `Demo`, akses `view: true` pada seluruh menu & unduh laporan Excel/PDF, `create/update/delete: false`).
  - Mendukung **multi-sesi bersamaan** khusus role `Demo` sehingga banyak calon pembeli dapat mencoba aplikasi tanpa saling mengeluarkan.
  - Menambahkan tombol **`Akun Uji Coba`** di halaman login Desktop & Mobile serta banner **`Mode Demo (Read-Only)`** di dalam aplikasi.
- **v8.0.0 (Rebranding G-Core WMS Tema Biru + Redesign Login Desktop & Mobile):**
  - **Identitas Brand & Logo:** Mengganti seluruh identitas visual dari Yotta / My-Stock (tema hijau) menjadi **G-Core WMS** (*Smart Warehouse • Better Tomorrow*) dengan aset resmi `assets/gcore-logo.jpg` dan `assets/gcore-warehouse-bg.jpg`.
  - **Tema Warna Biru:** Mengonversi seluruh kelas Tailwind `green-*`, `emerald-*`, `teal-*`, serta hex hijau inline ke palet biru G-Core WMS (`#0A367E` Biru Tua, `#0066D6` Biru Modern, `#1FA2FF` Biru Muda / `sky-*`).
  - **Redesign Halaman Login (Desktop 50/50 & Mobile Hero Wave):** Panel hero gudang modern bernuansa biru dengan 4 indikator fitur di desktop, potongan wave melengkung di mobile, card form login putih bersih, indikator `Koneksi Aman & Terenkripsi`, serta tetap mempertahankan seluruh validasi autentikasi PostgreSQL, deteksi perangkat, dan Lupa Password.
  - **Ekspor Laporan:** Memperbarui nama file ekspor Excel dari Pusat Laporan menjadi `*_GCore_YYYY-MM-DD.xlsx`.
- **v7.0.0 (Redesign Sidebar + Topbar + Inbound PO + Partial Inbound + Digital Signature + PDF Receipt):**
  - **Sidebar & Topbar Redesign:** Mengganti navbar horizontal atas dengan Left Vertical Sidebar (collapsible di Desktop, drawer di Mobile) dengan 3 kategori (`DASHBOARD`, `OPERASIONAL`, `SISTEM`) dan 8 menu utama (`Dashboard`, `Inbound`, `Outbound`, `Return`, `Waste`, `Laporan`, `Master Data`, `Management Akses`) serta Topbar modern (breadcrumb, pencarian cepat, notifikasi, pemilih gudang, refresh, profil).
  - **Database & Backend Inbound (`db/schema.sql`, `lib/wms-inbound.js`, `api/rpc.js`):** Menambahkan 5 tabel non-destruktif (`purchase_orders`, `purchase_order_items`, `inbound_transactions`, `inbound_items`, `inbound_audit_logs`) dan 4 RPC (`getInboundDashboardData`, `importPurchaseOrder`, `saveInboundTransaction`, `correctInboundSignature`).
  - **Import PO Purchasing & No. Referensi Unik:** Mendukung import Excel/CSV via SheetJS dengan validasi anti-duplikat nomor PO, validasi `kode_barang` terhadap `master_barang`, dan penomoran referensi unik `REF-PO-YYYYMM-XXX`.
  - **Partial Inbound & Validasi Idempoten:** Warehouse dapat menginput Qty Aktual (`0 <= qtyActual <= qtyPo`), menghitung `Outstanding = Qty PO - Qty Aktual` otomatis, dengan status penerimaan `Open`, `Partial`, `Completed` dan status validasi `Pending Validation` / `Validated`. Penambahan stok ke `master_barang` dan `transaksi_stok` dilakukan sekali secara idempoten (`stock_applied`) saat validasi selesai.
  - **Digital Signature & Bukti PDF:** Menambahkan 2 Signature Pad responsif (mouse & sentuh) untuk Driver Yang Mengantar dan Penerima Barang, wajib lengkap sebelum validasi, terkunci setelah validasi (koreksi hanya oleh Admin dengan audit log), serta fitur cetak/unduh Bukti Penerimaan Barang (PDF).
  - **RBAC:** Menambahkan role `Purchasing` dan permission menu `inbound`.
- **v2.0.0 (Instant Reactive Date Filter & Full Dashboard Point-in-Time Synchronization):**
  - **Otomasi Reaktif Instan Filter Tanggal:** Menambahkan listener `onchange="handleDateInputChange()"` pada elemen `<input type="date">` (#filter-date-start dan #filter-date-end) di `index.html`. Pengguna cukup memilih tanggal di kalender HP/PC, detik itu juga seluruh data di dashboard langsung otomatis diperbarui tanpa mewajibkan klik tombol "Terapkan".
  - **Otomasi Pemilihan Satu Tanggal (Single-Date Auto-Sync):** Mengimplementasikan logika cerdas di `handleDateInputChange()` di mana pemilihan tanggal mulai tanpa tanggal selesai (atau sebaliknya) secara otomatis menyelaraskan rentang menjadi 1 hari penuh ($00:00:00$ s/d $23:59:59$) dan memformat label tanggal secara elegan (`1 Nov 2026`).
  - **Sinkronisasi Menyeluruh Dashboard (Point-in-Time Sync):** Kartu metrik fisik atas (`card-fisik`, `card-wh-pusat`, `card-wh-return`, `card-wh-waste`) kini otomatis merekonstruksi posisi stok fisik historis pada tanggal terpilih melalui `bal.closingByGudang` dari `calculateStockBalance()`.
  - **Penyaringan Reaktif Tabel Aktivitas Mutasi Overview:** Tabel mutasi terbaru di dashboard (`overview-recent-trx`) kini disaring secara ketat sesuai rentang tanggal aktif dengan fallback pesan informatif jika tidak terdapat transaksi pada periode tersebut.
  - **Robust Multi-Format Date Parser:** Memperkuat `parseToStandardDate()` di `index.html` dan `normalizeDateTimeString()` di `code.gs` untuk mengenali format ISO (`YYYY-MM-DD`), format Indonesia (`DD/MM/YYYY` dan `DD-MM-YYYY`), serta objek tanggal native.
- **v1.9.0 (Stok Awal Integration on Master Data & Backend Sync):**
  - **Penambahan Kolom Stok Awal pada Tabel Master Data:** Menyisipkan kolom `Awal` (`<th>Awal</th>`) di antara kolom `Min` dan `Pusat` pada antarmuka Master Data (`index.html`) dengan styling kontras lembut (`bg-slate-50/80 font-bold`) sehingga pengguna dapat langsung memantau dan membandingkan kuantitas saldo awal saat produk pertama kali masuk/didaftarkan terhadap sisa stok fisik berjalan.
  - **Otomasi Nilai Saldo Awal (Zero-Effort Auto-Fallback):** Mengimplementasikan logika fallback cerdas `stokAwal = rawStokAwal || totalStok` di backend `code.gs` dan frontend `index.html`. Seluruh 11 item produk aktif yang telah terdaftar di database pengguna secara instan dan otomatis menampilkan kuantitas stok awalnya tanpa mewajibkan input manual ulang.
  - **Safe Schema Migration (Zero-Shifting) di Google Sheets:** Menambahkan header `"StokAwal"` pada baris header sheet `MasterBarang` di kolom ke-13 (`COL_BARANG.STOK_AWAL = 12`) dalam `setup.gs` dan `code.gs`. Penambahan di kolom terkanan menjamin 100% keamanan struktur data sheet tanpa pergeseran posisi indeks kolom yang sudah ada.
  - **Sinkronisasi End-to-End Formulir Modal Barang:** Memperbarui `#modal-barang`, `openModalBarang()`, dan `handleSaveBarang()` agar menyimpan serta melestarikan nilai `stokAwal` secara persisten saat barang baru didaftarkan maupun saat data barang diedit.
- **v1.8.0 (Dedicated Total SKU / Item Metric Card & 5-Card Balanced Grid):**
  - **Penambahan Kartu Metrik Total SKU / Item:** Menambahkan kartu metrik mandiri `#card-total-sku` di baris teratas Overview Dashboard yang menampilkan kuantitas variasi produk/item terdaftar (misal `11 SKU`), sehingga pengguna dapat langsung memantau jumlah katalog produk secara tegas terpisah dari jumlah fisik unit barang.
  - **Grid 5-Kolom Simetris:** Memperbarui baris metrik atas menjadi `grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 sm:gap-4`. Di desktop berjajar 5 kartu simetris selaras dengan 5 Kotak Siklus Keseimbangan Stok, sementara di mobile kartu Total SKU tampil anggun sebagai hero card (`col-span-2`) di baris atas diikuti 4 kartu gudang di bawahnya.
  - **Reaktivitas Kontekstual Gudang:** Angka dan keterangan kartu Total SKU otomatis menyesuaikan saat filter gudang dipilih (menampilkan total SKU aktif di Gudang Pusat, SKU yang memiliki retur, atau SKU dengan stok afkir).
- **v1.7.0 (Floating Centered Dialog & Ultra-Compact Sizing for All Modals):**
  - **Reposisi ke Tengah Layar (Centered Dialog):** Mengubah seluruh popup modal formulir (`#modal-transaksi`, `#modal-barang`, `#modal-cyclecount`) dari model *Bottom Sheet* (`items-end`) yang menempel di bawah layar menjadi **Floating Centered Dialog** (`items-center justify-center p-3 sm:p-4`) yang mengapung tepat di tengah layar secara vertikal dan horizontal.
  - **Sudut Melengkung Penuh & Eliminasi Handle Bar:** Mengganti sudut `rounded-t-3xl` menjadi `rounded-2xl` halus di seluruh sisi, serta menghapus strip pegangan geser atas (*drag handle bar*) untuk estetika dialog melayang yang bersih.
  - **Ultra-Compact Dimensions & 1-Row Transaction Switch:** Membatasi lebar modal menjadi `w-full max-w-[92vw] sm:max-w-md` sehingga memiliki batas margin kiri-kanan yang seimbang di ponsel; merampingkan selector 5 tombol transaksi (*Masuk, Keluar, Return, Waste, Transfer*) ke dalam 1 baris grid kompak `grid-cols-5 gap-1` (`py-1 text-[10px] sm:text-[11px] font-bold`); merapatkan spasi formulir `space-y-1.5 sm:space-y-2` dan padding input `py-1 px-2 text-xs` untuk kemudahan jempol dan kenyamanan visual saat menginput transaksi.
- **v1.6.0 (Total Fluid Mobile Scaling Engine & Compact UI Across All Tabs & Modals):**
  - **Modul 1 (Overview & Dashboard):** Mengadopsi arsitektur Micro-Card pada 5 Kotak Siklus Keseimbangan Stok (`p-1.5 sm:p-2.5`, `text-sm sm:text-xl font-black`, judul mikro `text-[9px]`) yang memangkas tinggi kartu dari 85px ke ~50px (menghemat 55% ruang vertikal layar ponsel); merampingkan 4 kartu metrik atas (`p-2.5 sm:p-4`), widget audit Cycle Count, tabel aktivitas mutasi, serta menyelaraskan toolbar tanggal sejajar rapi setinggi 28px (`h-7 py-0.5`).
  - **Modul 2 (Master Data):** Menata baris pencarian dan dropdown kategori menjadi ringkas (`py-1.5 px-2.5 text-xs`), tombol tambah barang proporsional, serta tabel master barang dengan scrolling sentuh lentur (*fluid touch-scroll*).
  - **Modul 3 (Transaksi Stok):** Merampingkan action/filter header (`py-1.5 px-2.5 text-xs`), tombol ekspor CSV dan catat transaksi yang proporsional, serta tabel riwayat mutasi kompak.
  - **Modul 4 (Cycle Count / Stock Opname):** Mengubah 3 kartu indikator opname dari tumpukan vertikal 1-kolom (`grid-cols-1`) yang sebelumnya memakan 300px menjadi **1 baris horizontal 3-kolom kompak (`grid-cols-3 gap-1.5 sm:gap-4`)** dengan `p-2.5 sm:p-4` (menghemat 70% tinggi layar HP); tabel audit fisik dengan padding sel rapat.
  - **Modul 5 (Analisis Stok):** Mempertahankan 3 kartu ringkasan 3-kolom horizontal kompak dan merampingkan tabel perputaran barang (*Fast vs Slow Moving*).
  - **Seluruh 4 Modal Popup (`#modal-transaksi`, `#modal-barang`, `#modal-cyclecount`, `#modal-cc-result`):** Mengatur batas tinggi modal menjadi `max-h-[85vh]`, form spacing rapat `space-y-2 sm:space-y-2.5`, input/select/textarea ringkas `py-1.5 px-2.5 text-xs rounded-xl`, segmented selector jenis transaksi `py-1 text-[11px]`, serta padding tombol footer proporsional sehingga seluruh formulir muat utuh 1 layar penuh di Android & iOS tanpa scroll panjang atau terpotong.
- **v1.5.0 (Liquid Fluid Mobile Auto-Scaling Engine & Zero Revision System):**
  - **Fluid Mobile Top Bar (Anti-Terpotong):** Mengunci tombol refresh di pojok kanan dengan `flex-shrink-0` permanen sehingga dijamin 100% utuh di layar HP apa pun ($320\text{px}$–$430\text{px}+$); pill pemilih gudang dan branding toko dibuat adaptif fluid dengan auto-truncation dinamis.
  - **Compact Auto-Grid 3-Kolom Analisis Stok:** Mengubah susunan vertikal 1 kolom yang sebelumnya boros 85% layar menjadi 1 baris horizontal kompak 3 kolom (`grid-cols-3 gap-1.5`), membuat ketiga ringkasan metrik (*Stok Pusat, Rasio Aman, Barang Afkir*) langsung terbaca dalam 1 pandangan tanpa perlu scroll.
  - **Penyelarasan Modal Theme & Tombol Transaksi Responsif:** Mengubah seluruh header modal dari warna gelap navy (`bg-slate-900`) ke Hijau Emerald resmi Yotta (`bg-emerald-800`); 5 tombol jenis transaksi ditata menjadi grid fleksibel 3-2 yang proporsional sehingga bebas himpitan di layar HP kecil.
  - **Toolbar Filter Tanggal & Tombol Aksi Auto-Wrap:** Membungkus tombol transaksi dashboard dan pemilih rentang tanggal dengan `flex-wrap` dan `flex-1` adaptif agar tidak meluap ke luar layar.
  - **Global Anti-Wobble & Fluid Touch Scroll:** Proteksi CSS root `overflow-x: hidden; max-width: 100vw;` pada `html, body` agar halaman web bebas dari goyangan atau gesekan horizontal tidak sengaja di layar sentuh HP, serta touch scrolling halus `-webkit-overflow-scrolling: touch`.
- **v1.4.0 (Yotta Green-White Minimalist Edition, Zero Rupiah, Pure Stock Control):**
  - **Rebranding & Logo YOTTA!:** Menyematkan logo resmi YOTTA! circular secara inline Base64 di Desktop Header dan Mobile Top Bar (`app-logo-desktop` dan `app-logo-mobile`), menyelaraskan identitas brand menjadi `Yotta • My-Stock`.
  - **Palet Warna Hijau & Putih (Emerald Clean):** Mengubah seluruh tema visual gelap/biru/navy menjadi estetika hijau emerald alami (`bg-emerald-800`, `bg-emerald-900`, `text-emerald-700`) dan putih bersih (`bg-white`), dengan garis border halus `emerald-100/200`.
  - **Eliminasi Total Nilai Rupiah (Zero Rupiah Policy):** Menghapus seluruh tampilan mata uang $Rp$, harga beli / HPP, valuasi aset finansial, dan dampak finansial selisih di seluruh dashboard, tabel master data, cycle count, modal input, dan analisis stok. Sistem beroperasi 100% murni pada kuantitas fisik barang inventaris (`unit` / `pcs`).
  - **Pembersihan Simbol Matematika:** Menghilangkan seluruh simbol operator `(+)`, `(-)`, `(=)`, `(±)` dari judul kartu, tombol aksi, angka selisih, dan baris pembuktian neraca, menggantikannya dengan diksi bahasa Indonesia profesional yang bersih, rapi, dan elegan.
  - **Widget Akumulasi Total Selisih Cycle Count:** Menyematkan rekapitulasi audit fisik yang menampilkan Total Selisih Fisik (unit), Barang Sesuai (Klop), dan Akurasi Rak (%) baik di overview dashboard maupun di modul Cycle Count (dilengkapi baris total footer akumulasi seluruh sesi opname).
- **v1.3.0 (Perbaikan Neraca Keseimbangan Stok & Date Parsing / Pasti Balance 100%):**
  - **Siklus 5 Kotak Keseimbangan Neraca Stok:** Mengubah tampilan 5 kartu mutasi menjadi persamaan matematis baku akuntansi inventaris:
    $$\mathbf{Stok\ Awal} + \mathbf{Masuk} - \mathbf{Keluar} \pm \mathbf{Transfer/Mutasi} = \mathbf{Stok\ Akhir}$$
  - **Audit Strip Real-Time:** Menambahkan indikator verifikasi live di bawah kartu mutasi yang menampilkan formula riil angka dan badge status `✓ BALANCE 100%`, sehingga siapapun yang melihat langsung memahami asal-usul angka tanpa kebingungan.
  - **Normalisasi Format Tanggal Google Sheets:** Menyematkan `normalizeDateTimeString()` di `code.gs` dan `parseToStandardDate()` di `index.html` untuk mengeliminasi bug serialisasi objek JavaScript `Date` Google Apps Script yang sebelumnya menyebabkan teks tanggal terpotong (`ov 23 2026`) dan transaksi terabaikan dalam filter periode.
  - **Sinkronisasi Metrik Kontekstual Gudang:** Kartu ringkasan atas (Aset, Fisik, Perputaran) kini secara cerdas beradaptasi sesuai gudang aktif (menampilkan aset afkir & mutasi masuk waste saat memfilter Gudang Waste, atau aset retur pelanggan saat memfilter Gudang Return).
- **v1.2.0 (Filter Periode Tanggal, Point-in-Time Inventory & Redesain Elegan):**
  - Menambahkan Toolbar Filter Tanggal dengan preset 1-klik (**Semua Waktu**, **Hari Ini**, **7 Hari Terakhir**, **Bulan Ini**, **Bulan Lalu**) dan pemilih rentang tanggal kustom (**Tanggal Mulai s/d Tanggal Selesai**).
  - Mengimplementasikan algoritma *Point-in-Time Inventory Reconstruction* yang menghitung mundur posisi sisa stok riil pada penutupan tanggal masa lalu yang dipilih.
  - Memperbaiki pemformatan tanggal transaksi menjadi format Indonesia yang rapi (`23 Nov 2026, 09:15`) dan menghilangkan duplikasi teks/ikon pada tombol aksi mutasi (`+ Masuk`, `- Keluar`, `⇄ Transfer`).
  - Menyelaraskan estetika visual desktop & mobile menjadi sederhana, bersih, tenang, dan elegan (*Human-Crafted Minimalist Aesthetic*).
- **v1.1.0 (Optimasi Native Mobile Android & iOS):**
  - Mengimplementasikan Bottom Navigation Bar fixed di bawah layar dengan dukungan `env(safe-area-inset-bottom)` untuk navigasi ramah jempol (*Thumb Zone*).
  - Menyederhanakan Top Header mobile menjadi 1 baris ramping (*compact single-tier*) dengan pemilih gudang popover interaktif, menghemat ~30% ruang layar vertikal ponsel.
  - Menjadikan Banner Peringatan Stok Minimum dapat dilipat (*collapsible accordion*) agar tidak mendominasi layar.
  - Mengubah seluruh formulir modal (Barang, Transaksi, Cycle Count) menjadi *Slide-up Bottom Sheet* di perangkat seluler dengan drag handle bar dan ukuran font input $\ge$ 16px untuk mencegah auto-zoom di iOS Safari.
- **v1.0.0 (Selesai Diterapkan):** Seluruh kode fondasi telah berhasil dibangun secara utuh:
  - `setup.gs`: Inisialisasi 5 sheet Google Sheets (`MasterBarang`, `TransaksiStok`, `CycleCount`, `MasterKategori`, `MasterSatuan`) dengan mekanisme *Safe Migration* tanpa underscore.
  - `code.gs`: Backend controller dengan konstanta indeks kolom array (`COL_BARANG`, `COL_TRX`, `COL_CC`), penomoran otomatis dengan `LockService` (`IN-`, `OUT-`, `RET-`, `WST-`, `TRF-`, `ADJ-`, `CC-`), validasi anti-stok minus, dan API transaksi & opname terpadu.
  - `index.html`: Antarmuka SPA modern Human-Crafted (Anti-AI aesthetic) dengan Tailwind CSS, 5 modul lengkap (Overview, Master Data, Transaksi, Cycle Count, Analisis Stok), filter 3 gudang + Semua Gudang, *Client-Side In-Memory Caching* untuk navigasi 0-detik, serta fallback simulasi lokal otomatis.

