# DRAFT RENCANA IMPLEMENTASI FITUR (revisi.md)
================================================================================
TOPIK: MANAJEMEN HAK AKSES AKUN KARYAWAN (ROLE, PERMISSION & AKSES GUDANG) (v5.5.0)
STATUS: DONE & VERIFIED (v5.5.0) — Siap Deploy / Uji Coba
================================================================================

## 1. HASIL AUDIT KODE SAAT INI
1. **`MasterUser` (`setup.gs` & `code.gs`):**
   - Sudah memiliki 13 kolom (`Username`, `NamaLengkap`, `Role`, `NamaPicBarang`, `PinHash`, `Status`, `Email`, `Salt`, `ResetTokenHash`, `ResetTokenExpires`, `FailedAttempts`, `LockedUntil`, `UpdatedAt`) beserta login SHA-256 + Salt & `getSessionUser(sessionToken)`.
   - Namun belum memiliki kolom untuk menyimpan matrix hak akses menu (`PermissionsJson`) dan pembatasan lokasi gudang (`WarehouseAccess`).
2. **UI Kelola Akun (`index.html` `#modal-manage-users`):**
   - Saat ini hanya menampilkan form tambah sederhana dan daftar akun tanpa tombol **Edit Akun**, **Aktif/Nonaktif**, **Atur Hak Akses**, maupun pengaturan **Akses Gudang**.
3. **Otorisasi Menu, Aksi CRUD, & Gudang (`index.html` & `code.gs`):**
   - Belum ada validasi hak akses `Lihat / Tambah / Edit / Hapus` per menu (`Overview & Dashboard`, `Master Data`, `Transaksi Stok`, `Cycle Count`, `Analisis Stok`, `Operasional Gudang`) maupun pembatasan data & transaksi berdasarkan `WarehouseAccess`.

---

## 2. RENCANA IMPLEMENTASI (v5.5.0)

### A. Database & Safe Migration (`setup.gs` & `code.gs`)
1. Tambah 2 kolom pada `MasterUser` (kolom 14 & 15) melalui **Safe Migration** non-destruktif:
   - `PermissionsJson`: Menyimpan JSON izin per menu:
     - `overview`: `{ view }`
     - `master`: `{ view, create, update, delete }`
     - `transaksi`: `{ view, create, update, delete }`
     - `cyclecount`: `{ view, create, update, delete }`
     - `analisis`: `{ view }`
     - `picking` (Operasional Gudang): `{ view, create, update, delete }`
   - `WarehouseAccess`: Menyimpan JSON array akses gudang (`["Semua Gudang"]` atau kombinasi `["Gudang Pusat", "Gudang Return", "Gudang Waste"]`).
2. **Kompatibilitas Data Lama:**
   - Akun `Admin` selalu otomatis memiliki **Full Access** di seluruh menu & **Semua Gudang**.
   - Akun karyawan lama yang belum diatur matrix-nya tetap dapat login dengan default aman sampai Admin menyesuaikan hak aksesnya.

### B. Backend Permission & Warehouse Enforcement (`code.gs`)
1. **Data Autentikasi & Manajemen Akun:**
   - Sertakan `permissions` dan `warehouseAccess` pada `loginWithPassword()`, `validateAuthSession()`, dan `getUserListForLogin()`.
   - Perbarui `saveMasterUser()` agar mendukung **Tambah Akun**, **Edit Akun** (nama, role/jabatan, status Aktif/Nonaktif, password opsional saat edit), serta menolak pengubahan status/hak akses milik akun sendiri.
   - Tambah endpoint `toggleUserStatus(targetUsername, newStatus, sessionToken)` dan `saveUserPermissions(targetUsername, permissions, warehouseAccess, sessionToken)` (khusus `Admin`, dilarang mengubah akun sendiri).
   - Setiap perubahan status `Nonaktif` atau perubahan permission langsung diterapkan pada sesi aktif pengguna terkait.
2. **Validasi Backend per Menu & Gudang:**
   - Validasi `assertMenuPermission_(sessionToken, menuKey, action)` dan `assertWarehouseAccess_(sessionToken, warehouseName)` pada endpoint terkait:
     - Master Data (`saveBarang`, `deleteBarang`)
     - Transaksi Stok (`saveTransaksi` + validasi gudang asal/tujuan)
     - Cycle Count (`saveCycleCount`)
     - Operasional Gudang (`importExcelOrders`, `savePickingProgress`, `saveBatchPickingProgress`, `savePackingProgress`, `generateSuratJalan`, `deletePickingOrder`)
   - Filter data transaksi, operasional, dan ringkasan stok di `getInitialData()` / `getPickingData()` sesuai `warehouseAccess` pengguna yang sedang login.

### C. Frontend Kelola Akun, Pengaturan Permission & Penegakan UI (`index.html`)
1. **Upgrade Modal Kelola Akun (`#modal-manage-users` — Khusus Admin):**
   - Daftar seluruh akun karyawan lengkap dengan: **Nama Karyawan**, **Username / Email**, **Role / Jabatan**, **Akses Gudang**, **Status (Aktif/Nonaktif)**, serta tombol **Tambah Akun**, **Edit Akun**, **Atur Hak Akses**, dan **Aktif/Nonaktifkan Akun**.
2. **Modal Pengaturan Permission (`#modal-user-permissions`):**
   - Menampilkan info akun yang sedang diatur.
   - **Pengaturan Akses Gudang:** Pilihan `Semua Gudang`, `Gudang Pusat`, `Gudang Return`, dan `Gudang Waste`.
   - **Tabel Matrix Permission:** Kolom `Menu | Lihat | Tambah | Edit | Hapus | Full Access` untuk seluruh menu My-Stock (disesuaikan dengan fitur aktual tiap menu).
   - Tombol **Pilih Semua**, **Kosongkan Semua**, dan **Simpan Perubahan**.
3. **Penegakan UI Desktop & Mobile:**
   - Sembunyikan menu navigasi Desktop & Mobile untuk menu tanpa izin `Lihat`, dan cegah akses langsung via `switchTab()` / URL jika tidak diizinkan.
   - Tampilkan/sembunyikan atau kunci tombol **Tambah**, **Edit**, dan **Hapus** di setiap modul sesuai izin akun yang login.
   - Batasi pilihan dan tampilan gudang pada filter header (`Semua`, `Gudang Pusat`, `Gudang Return`, `Gudang Waste`) serta form transaksi sesuai `warehouseAccess` akun yang login.

### D. Kepatuhan Ketat
- Tidak mengubah desain utama website, alur transaksi stok, perhitungan stok, maupun menghapus fitur yang sudah berjalan.
