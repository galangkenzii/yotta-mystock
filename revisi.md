# DRAFT RENCANA MIGRASI DATABASE & BACKEND (revisi.md)
================================================================================
TOPIK: MIGRASI PENUH KE POSTGRESQL (PGADMIN 4) & VERCEL (`yotta-mystock.vercel.app`) (v6.0.0)
STATUS: DONE & VERIFIED (v6.0.0) — Siap Hubungkan DATABASE_URL & Deploy ke Vercel
================================================================================

## 1. ARSITEKTUR TARGET
- **Frontend:** `index.html` tetap menggunakan adapter `google.script.run` → `POST /api/rpc` tanpa mengubah desain UI maupun alur kerja `Picking → Packing → Checker → Finish`.
- **Backend (Vercel Serverless):** Memindahkan seluruh 28 fungsi RPC dari `code.gs` & `setup.gs` ke Node.js (`api/rpc.js` + `lib/db.js` + `lib/wms.js`) menggunakan driver resmi `pg` (`node-postgres`).
- **Database PostgreSQL (Kompatibel pgAdmin 4):**
  - Menggunakan `DATABASE_URL` (Cloud PostgreSQL seperti **Neon / Vercel Postgres / Supabase** agar dapat diakses oleh server Vercel `https://yotta-mystock.vercel.app`, sekaligus dapat dibuka & dikelola langsung lewat **pgAdmin 4** di PC/Laptop Anda).
  - Menyediakan file `db/schema.sql` yang siap dijalankan di **pgAdmin 4 Query Tool**, sekaligus auto-migration aman (`ensureSchemaAndSeed_()`) saat `/api/rpc` pertama kali dipanggil.

---

## 2. RANCANGAN TABEL POSTGRESQL (`db/schema.sql`)
1. `master_barang`: `kode_barang` (PK), `nama_barang`, `kategori`, `satuan`, `stok_min`, `stok_awal`, `stok_masuk`, `stok_keluar`, `stok_return`, `stok_waste`, `total_stok`, `status`, `catatan`, `pic_barang`, `updated_at`
2. `transaksi_stok`: `id_transaksi` (PK), `tanggal`, `jenis_transaksi`, `kode_barang`, `nama_barang`, `gudang_asal`, `gudang_tujuan`, `jumlah`, `keterangan`, `petugas`, `created_at`
3. `cycle_count`: `id_opname` (PK), `tanggal`, `gudang`, `kode_barang`, `nama_barang`, `stok_sistem`, `stok_fisik`, `selisih`, `nilai_selisih_rp`, `status_penyesuaian`, `catatan`
4. `master_kategori` & `master_satuan`
5. `picking_list`: `no_transfer_request` (PK), `tanggal`, `project`, `origin_branch`, `destination_branch`, `additional_info`, `total_produk`, `progress_persen`, `status_picking`, `pic_picking`, `created_at`, `updated_at`, `fulfillment_persen`, `total_shortage`, `pic_packing`, `waktu_picking`, `waktu_packing`, `pic_checker`, `waktu_checker`, `lokasi_gudang`, `status_potong_stok`
6. `detail_picking_list`: `id` (SERIAL PK), `no_transfer_request`, `kode_barang`, `nama_barang`, `satuan`, `qty_permintaan`, `qty_disiapkan`, `progress_persen`, `status_item`, `ready_stock`, `qty_maksimal`, `shortage`, `fulfillment_persen`, `qty_dikemas`, `qty_lolos_checker`
7. `surat_jalan`: `no_surat_jalan` (PK), `no_transfer_request` (UNIQUE), `tanggal_kirim`, `origin_branch`, `destination_branch`, `pic_checker`, `driver_name`, `receiver_name`, `total_qty`, `created_at`
8. `log_aktivitas_gudang`: `id_log` (PK), `timestamp`, `no_transaksi`, `tahap`, `aksi`, `petugas`, `lokasi_gudang`, `status_lama`, `status_baru`, `catatan`
9. `master_user`: `username` (PK), `nama_lengkap`, `role`, `nama_pic_barang`, `pin_hash`, `status`, `email`, `salt`, `reset_token_hash`, `reset_token_expires`, `failed_attempts`, `locked_until`, `updated_at`, `permissions_json`, `warehouse_access`
10. `user_sessions`: `token` (PK), `session_data` (JSONB), `last_activity` (BIGINT) — menggantikan `CacheService`/`PropertiesService`.
11. `app_counters`: `counter_key` (PK), `counter_value` (INTEGER) — untuk penomoran aman `SJ-[KODE]-[YYYYMMDD]-[SEQ]` & transaksi atomik.

---

## 3. CAKUPAN MIGRASI FUNGSI (`lib/wms.js` & `api/rpc.js`)
Seluruh 28 fungsi RPC dimigrasikan 1:1 dengan perilaku yang sama persis + transaksi SQL `BEGIN ... COMMIT` + `FOR UPDATE`:
1. **Auth, RBAC & User Management:** `getUserListForLogin`, `loginWithPassword`, `getSessionUser`, `logoutUser`, `requestPasswordReset`, `resetPasswordWithCode`, `changeUserPassword`, `saveMasterUser`, `toggleUserStatus`, `saveUserPermissions`.
2. **Dashboard, Master, Transaksi & Opname:** `getInitialData`, `saveBarang`, `deleteBarang`, `saveTransaksi`, `deleteTransaksi`, `saveCycleCount`.
3. **Operasional Gudang & Idempotent Surat Jalan:** `getPickingListData`, `saveImportPickingList`, `saveImportPickingListV3`, `saveImportExcelOrders`, `updatePickingProgress`, `updatePickingProgressV3`, `getPickingWorkspaceData`, `saveBatchPickingProgress`, `savePackingProgress`, `generateSuratJalan` (1x potong stok atomik), `deletePickingList`, `deleteMultiplePickingLists`.

---

## 4. FILE YANG AKAN DIBUAT / DIPERBARUI
- `package.json` (dependensi `pg`)
- `vercel.json` (konfigurasi routing Vercel & timeout fungsi)
- `db/schema.sql` (skema PostgreSQL lengkap untuk pgAdmin 4)
- `lib/db.js` (koneksi `Pool` PostgreSQL + `ensureSchemaAndSeed_()`)
- `lib/wms.js` (implementasi lengkap 28 fungsi WMS di PostgreSQL)
- `api/rpc.js` (router langsung ke `lib/wms.js` PostgreSQL)

## 5. KEPATUHAN KETAT
- Tidak mengubah desain UI `index.html`, alur `Picking → Packing → Checker → Finish`, rumus stok/forecasting, maupun penomoran Surat Jalan.
- File lama `code.gs` dan `setup.gs` tetap dipertahankan sebagai arsip/referensi.
