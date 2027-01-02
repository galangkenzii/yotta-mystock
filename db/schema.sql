-- ==============================================================================
-- MY-STOCK: WAREHOUSE MANAGEMENT SYSTEM (v6.0.0)
-- Skema Database PostgreSQL (Siap dijalankan di pgAdmin 4 Query Tool)
-- Bersifat Idempoten (CREATE TABLE IF NOT EXISTS) & Aman untuk Migrasi
-- ==============================================================================

CREATE TABLE IF NOT EXISTS master_barang (
  kode_barang VARCHAR(64) PRIMARY KEY,
  nama_barang TEXT NOT NULL,
  kategori VARCHAR(100) NOT NULL DEFAULT 'Lain-lain',
  satuan VARCHAR(50) NOT NULL DEFAULT 'Pcs',
  stok_min NUMERIC(14, 2) NOT NULL DEFAULT 0,
  stok_awal NUMERIC(14, 2) NOT NULL DEFAULT 0,
  stok_masuk NUMERIC(14, 2) NOT NULL DEFAULT 0,
  stok_keluar NUMERIC(14, 2) NOT NULL DEFAULT 0,
  stok_return NUMERIC(14, 2) NOT NULL DEFAULT 0,
  stok_waste NUMERIC(14, 2) NOT NULL DEFAULT 0,
  total_stok NUMERIC(14, 2) NOT NULL DEFAULT 0,
  status VARCHAR(32) NOT NULL DEFAULT 'Aktif',
  catatan TEXT NOT NULL DEFAULT '',
  pic_barang VARCHAR(120) NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS transaksi_stok (
  id_transaksi VARCHAR(64) PRIMARY KEY,
  tanggal VARCHAR(40) NOT NULL,
  jenis_transaksi VARCHAR(40) NOT NULL,
  kode_barang VARCHAR(64) NOT NULL,
  nama_barang TEXT NOT NULL,
  gudang_asal VARCHAR(100) NOT NULL DEFAULT '-',
  gudang_tujuan VARCHAR(100) NOT NULL DEFAULT '-',
  jumlah NUMERIC(14, 2) NOT NULL DEFAULT 0,
  keterangan TEXT NOT NULL DEFAULT '',
  petugas VARCHAR(120) NOT NULL DEFAULT 'Owner',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cycle_count (
  id_opname VARCHAR(64) PRIMARY KEY,
  tanggal VARCHAR(40) NOT NULL,
  gudang VARCHAR(100) NOT NULL DEFAULT 'Gudang Pusat',
  kode_barang VARCHAR(64) NOT NULL,
  nama_barang TEXT NOT NULL,
  stok_sistem NUMERIC(14, 2) NOT NULL DEFAULT 0,
  stok_fisik NUMERIC(14, 2) NOT NULL DEFAULT 0,
  selisih NUMERIC(14, 2) NOT NULL DEFAULT 0,
  nilai_selisih_rp NUMERIC(16, 2) NOT NULL DEFAULT 0,
  status_penyesuaian VARCHAR(64) NOT NULL DEFAULT 'Dicatat Saja',
  catatan TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS master_kategori (
  nama_kategori VARCHAR(100) PRIMARY KEY
);

CREATE TABLE IF NOT EXISTS master_satuan (
  nama_satuan VARCHAR(50) PRIMARY KEY
);

CREATE TABLE IF NOT EXISTS picking_list (
  no_transfer_request VARCHAR(80) PRIMARY KEY,
  tanggal VARCHAR(64) NOT NULL DEFAULT '-',
  project VARCHAR(160) NOT NULL DEFAULT '-',
  origin_branch VARCHAR(160) NOT NULL DEFAULT 'Gudang Pusat',
  destination_branch VARCHAR(160) NOT NULL DEFAULT '-',
  additional_info TEXT NOT NULL DEFAULT '-',
  total_produk INTEGER NOT NULL DEFAULT 0,
  progress_persen NUMERIC(6, 2) NOT NULL DEFAULT 0,
  status_picking VARCHAR(40) NOT NULL DEFAULT 'Picking',
  pic_picking VARCHAR(120) NOT NULL DEFAULT '-',
  created_at VARCHAR(40) NOT NULL DEFAULT '',
  updated_at VARCHAR(40) NOT NULL DEFAULT '',
  fulfillment_persen NUMERIC(6, 2) NOT NULL DEFAULT 0,
  total_shortage NUMERIC(14, 2) NOT NULL DEFAULT 0,
  pic_packing VARCHAR(120) NOT NULL DEFAULT '-',
  waktu_picking VARCHAR(40) NOT NULL DEFAULT '-',
  waktu_packing VARCHAR(40) NOT NULL DEFAULT '-',
  pic_checker VARCHAR(120) NOT NULL DEFAULT '-',
  waktu_checker VARCHAR(40) NOT NULL DEFAULT '-',
  lokasi_gudang VARCHAR(120) NOT NULL DEFAULT 'Gudang Pusat',
  status_potong_stok VARCHAR(40) NOT NULL DEFAULT 'BELUM_DIPOTONG'
);

CREATE TABLE IF NOT EXISTS detail_picking_list (
  id SERIAL PRIMARY KEY,
  no_transfer_request VARCHAR(80) NOT NULL,
  kode_barang VARCHAR(64) NOT NULL DEFAULT '',
  nama_barang TEXT NOT NULL,
  satuan VARCHAR(50) NOT NULL DEFAULT 'Pcs',
  qty_permintaan NUMERIC(14, 2) NOT NULL DEFAULT 0,
  qty_disiapkan NUMERIC(14, 2) NOT NULL DEFAULT 0,
  progress_persen NUMERIC(6, 2) NOT NULL DEFAULT 0,
  status_item VARCHAR(40) NOT NULL DEFAULT 'Pending',
  ready_stock NUMERIC(14, 2) NOT NULL DEFAULT 0,
  qty_maksimal NUMERIC(14, 2) NOT NULL DEFAULT 0,
  shortage NUMERIC(14, 2) NOT NULL DEFAULT 0,
  fulfillment_persen NUMERIC(6, 2) NOT NULL DEFAULT 0,
  qty_dikemas NUMERIC(14, 2),
  qty_lolos_checker NUMERIC(14, 2)
);
CREATE INDEX IF NOT EXISTS idx_detail_picking_tr ON detail_picking_list (UPPER(no_transfer_request));

CREATE TABLE IF NOT EXISTS surat_jalan (
  no_surat_jalan VARCHAR(80) PRIMARY KEY,
  no_transfer_request VARCHAR(80) NOT NULL UNIQUE,
  tanggal_kirim VARCHAR(40) NOT NULL DEFAULT '',
  origin_branch VARCHAR(160) NOT NULL DEFAULT 'Gudang Pusat',
  destination_branch VARCHAR(160) NOT NULL DEFAULT '-',
  pic_checker VARCHAR(120) NOT NULL DEFAULT 'Checker',
  driver_name VARCHAR(120) NOT NULL DEFAULT '-',
  receiver_name VARCHAR(120) NOT NULL DEFAULT '-',
  total_qty NUMERIC(14, 2) NOT NULL DEFAULT 0,
  created_at VARCHAR(40) NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS log_aktivitas_gudang (
  id_log VARCHAR(80) PRIMARY KEY,
  timestamp VARCHAR(40) NOT NULL,
  no_transaksi VARCHAR(80) NOT NULL,
  tahap VARCHAR(80) NOT NULL,
  aksi VARCHAR(160) NOT NULL,
  petugas VARCHAR(120) NOT NULL DEFAULT 'System',
  lokasi_gudang VARCHAR(120) NOT NULL DEFAULT 'Gudang Pusat',
  status_lama VARCHAR(40) NOT NULL DEFAULT '-',
  status_baru VARCHAR(40) NOT NULL DEFAULT '-',
  catatan TEXT NOT NULL DEFAULT '',
  created_seq BIGSERIAL
);

CREATE TABLE IF NOT EXISTS master_user (
  username VARCHAR(80) PRIMARY KEY,
  nama_lengkap VARCHAR(160) NOT NULL,
  role VARCHAR(64) NOT NULL DEFAULT 'PIC',
  nama_pic_barang VARCHAR(160) NOT NULL DEFAULT '-',
  pin_hash VARCHAR(128) NOT NULL DEFAULT '',
  status VARCHAR(32) NOT NULL DEFAULT 'Aktif',
  email VARCHAR(160) NOT NULL DEFAULT '',
  salt VARCHAR(64) NOT NULL DEFAULT '',
  reset_token_hash VARCHAR(128) NOT NULL DEFAULT '',
  reset_token_expires BIGINT NOT NULL DEFAULT 0,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until BIGINT NOT NULL DEFAULT 0,
  updated_at VARCHAR(40) NOT NULL DEFAULT '',
  permissions_json TEXT NOT NULL DEFAULT '',
  warehouse_access TEXT NOT NULL DEFAULT '["Semua Gudang"]'
);

CREATE TABLE IF NOT EXISTS user_sessions (
  token VARCHAR(128) PRIMARY KEY,
  session_data JSONB NOT NULL,
  last_activity BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_counters (
  counter_key VARCHAR(120) PRIMARY KEY,
  counter_value INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS warehouse_teams (
  team_id VARCHAR(64) PRIMARY KEY,
  team_name VARCHAR(120) NOT NULL,
  leader_username VARCHAR(80) NOT NULL DEFAULT '',
  default_area VARCHAR(80) NOT NULL DEFAULT 'Rak A',
  warehouse_location VARCHAR(120) NOT NULL DEFAULT 'Gudang Pusat',
  status VARCHAR(32) NOT NULL DEFAULT 'Aktif',
  created_at VARCHAR(40) NOT NULL DEFAULT '',
  updated_at VARCHAR(40) NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS warehouse_team_members (
  id SERIAL PRIMARY KEY,
  team_id VARCHAR(64) NOT NULL,
  username VARCHAR(80) NOT NULL,
  role_in_team VARCHAR(40) NOT NULL DEFAULT 'Anggota',
  joined_at VARCHAR(40) NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_wtm_team ON warehouse_team_members (team_id);
CREATE INDEX IF NOT EXISTS idx_wtm_user ON warehouse_team_members (LOWER(username));

CREATE TABLE IF NOT EXISTS order_team_assignments (
  id SERIAL PRIMARY KEY,
  team_id VARCHAR(64) NOT NULL,
  no_transfer_request VARCHAR(80) NOT NULL,
  assigned_by VARCHAR(80) NOT NULL DEFAULT 'Admin',
  activity_type VARCHAR(40) NOT NULL DEFAULT 'Picking',
  work_area VARCHAR(80) NOT NULL DEFAULT 'Rak A',
  warehouse_location VARCHAR(120) NOT NULL DEFAULT 'Gudang Pusat',
  work_status VARCHAR(40) NOT NULL DEFAULT 'Berjalan',
  started_at VARCHAR(40) NOT NULL DEFAULT '',
  completed_at VARCHAR(40) NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  updated_at VARCHAR(40) NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_ota_tr ON order_team_assignments (UPPER(no_transfer_request));
CREATE INDEX IF NOT EXISTS idx_ota_team ON order_team_assignments (team_id);

CREATE TABLE IF NOT EXISTS team_activity_audit (
  id SERIAL PRIMARY KEY,
  team_id VARCHAR(64) NOT NULL DEFAULT '',
  no_transfer_request VARCHAR(80) NOT NULL DEFAULT '',
  employee_id VARCHAR(80) NOT NULL DEFAULT '',
  event_type VARCHAR(64) NOT NULL,
  old_value TEXT NOT NULL DEFAULT '',
  new_value TEXT NOT NULL DEFAULT '',
  work_area VARCHAR(80) NOT NULL DEFAULT '',
  warehouse_location VARCHAR(120) NOT NULL DEFAULT '',
  timestamp VARCHAR(40) NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_taa_tr ON team_activity_audit (UPPER(no_transfer_request));
CREATE INDEX IF NOT EXISTS idx_taa_team ON team_activity_audit (team_id);

ALTER TABLE master_barang ADD COLUMN IF NOT EXISTS lokasi_rak VARCHAR(80) NOT NULL DEFAULT '';
ALTER TABLE master_barang ADD COLUMN IF NOT EXISTS vendor VARCHAR(160) NOT NULL DEFAULT '';
ALTER TABLE master_barang ADD COLUMN IF NOT EXISTS lead_time_days INTEGER;

CREATE TABLE IF NOT EXISTS employee_live_activities (
  id SERIAL PRIMARY KEY,
  employee_id VARCHAR(80) NOT NULL,
  employee_name VARCHAR(160) NOT NULL DEFAULT '',
  no_transfer_request VARCHAR(80) NOT NULL,
  outlet_name VARCHAR(160) NOT NULL DEFAULT '-',
  activity_status VARCHAR(40) NOT NULL DEFAULT 'Aktif Picking',
  first_kode_barang VARCHAR(64) NOT NULL DEFAULT '',
  first_nama_barang TEXT NOT NULL DEFAULT '',
  current_kode_barang VARCHAR(64) NOT NULL DEFAULT '',
  current_nama_barang TEXT NOT NULL DEFAULT '',
  current_rack VARCHAR(80) NOT NULL DEFAULT '',
  processed_qty NUMERIC(14, 2) NOT NULL DEFAULT 0,
  started_at VARCHAR(40) NOT NULL DEFAULT '',
  completed_at VARCHAR(40) NOT NULL DEFAULT '',
  updated_at VARCHAR(40) NOT NULL DEFAULT '',
  UNIQUE (employee_id, no_transfer_request)
);
CREATE INDEX IF NOT EXISTS idx_ela_emp ON employee_live_activities (LOWER(employee_id));
CREATE INDEX IF NOT EXISTS idx_ela_tr ON employee_live_activities (UPPER(no_transfer_request));

CREATE TABLE IF NOT EXISTS employee_location_history (
  id SERIAL PRIMARY KEY,
  employee_id VARCHAR(80) NOT NULL,
  employee_name VARCHAR(160) NOT NULL DEFAULT '',
  no_transfer_request VARCHAR(80) NOT NULL,
  kode_barang VARCHAR(64) NOT NULL DEFAULT '',
  nama_barang TEXT NOT NULL DEFAULT '',
  lokasi_rak VARCHAR(80) NOT NULL DEFAULT '',
  activity_status VARCHAR(40) NOT NULL DEFAULT '',
  qty_processed NUMERIC(14, 2) NOT NULL DEFAULT 0,
  timestamp VARCHAR(40) NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_elh_emp ON employee_location_history (LOWER(employee_id));
CREATE INDEX IF NOT EXISTS idx_elh_tr ON employee_location_history (UPPER(no_transfer_request));

ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS username VARCHAR(80) NOT NULL DEFAULT '';
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS status VARCHAR(32) NOT NULL DEFAULT 'Aktif';
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS device_name VARCHAR(120) NOT NULL DEFAULT '';
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS access_mode VARCHAR(32) NOT NULL DEFAULT 'Desktop';
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS browser VARCHAR(80) NOT NULL DEFAULT '';
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS ip_address VARCHAR(80) NOT NULL DEFAULT '';
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS login_date VARCHAR(32) NOT NULL DEFAULT '';
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS login_time VARCHAR(32) NOT NULL DEFAULT '';
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS revoked_by_device VARCHAR(160) NOT NULL DEFAULT '';
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS revoked_by_mode VARCHAR(32) NOT NULL DEFAULT '';
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS revoked_by_date VARCHAR(32) NOT NULL DEFAULT '';
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS revoked_by_time VARCHAR(32) NOT NULL DEFAULT '';
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS revoked_at BIGINT NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS login_activity_logs (
  id SERIAL PRIMARY KEY,
  session_token VARCHAR(128) NOT NULL DEFAULT '',
  username VARCHAR(80) NOT NULL,
  nama_lengkap VARCHAR(160) NOT NULL DEFAULT '',
  device_name VARCHAR(120) NOT NULL DEFAULT '',
  access_mode VARCHAR(32) NOT NULL DEFAULT '',
  browser VARCHAR(80) NOT NULL DEFAULT '',
  ip_address VARCHAR(80) NOT NULL DEFAULT '',
  login_date VARCHAR(32) NOT NULL DEFAULT '',
  login_time VARCHAR(32) NOT NULL DEFAULT '',
  status VARCHAR(32) NOT NULL DEFAULT 'Aktif',
  replaced_info TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_lal_user ON login_activity_logs (LOWER(username));
CREATE INDEX IF NOT EXISTS idx_lal_created ON login_activity_logs (created_at DESC);

CREATE TABLE IF NOT EXISTS purchase_orders (
  po_ref VARCHAR(64) PRIMARY KEY,
  po_number VARCHAR(100) NOT NULL UNIQUE,
  po_date VARCHAR(40) NOT NULL DEFAULT '',
  supplier_name VARCHAR(180) NOT NULL DEFAULT '-',
  total_items INTEGER NOT NULL DEFAULT 0,
  total_qty_po NUMERIC(14, 2) NOT NULL DEFAULT 0,
  total_qty_received NUMERIC(14, 2) NOT NULL DEFAULT 0,
  outstanding_qty NUMERIC(14, 2) NOT NULL DEFAULT 0,
  receive_status VARCHAR(32) NOT NULL DEFAULT 'Open',
  imported_by VARCHAR(120) NOT NULL DEFAULT '',
  created_at VARCHAR(40) NOT NULL DEFAULT '',
  updated_at VARCHAR(40) NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS purchase_order_items (
  id SERIAL PRIMARY KEY,
  po_ref VARCHAR(64) NOT NULL,
  kode_barang VARCHAR(64) NOT NULL,
  nama_barang TEXT NOT NULL,
  satuan VARCHAR(50) NOT NULL DEFAULT 'Pcs',
  qty_po NUMERIC(14, 2) NOT NULL DEFAULT 0,
  qty_received NUMERIC(14, 2) NOT NULL DEFAULT 0,
  outstanding_qty NUMERIC(14, 2) NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_poi_ref ON purchase_order_items (po_ref);

CREATE TABLE IF NOT EXISTS inbound_transactions (
  id SERIAL PRIMARY KEY,
  inbound_doc_no VARCHAR(64) NOT NULL UNIQUE,
  po_ref VARCHAR(64) NOT NULL UNIQUE,
  po_number VARCHAR(100) NOT NULL DEFAULT '',
  supplier_name VARCHAR(180) NOT NULL DEFAULT '-',
  po_date VARCHAR(40) NOT NULL DEFAULT '',
  inbound_date VARCHAR(40) NOT NULL DEFAULT '',
  total_qty_po NUMERIC(14, 2) NOT NULL DEFAULT 0,
  total_qty_received NUMERIC(14, 2) NOT NULL DEFAULT 0,
  outstanding_qty NUMERIC(14, 2) NOT NULL DEFAULT 0,
  receive_status VARCHAR(32) NOT NULL DEFAULT 'Open',
  validation_status VARCHAR(40) NOT NULL DEFAULT 'Pending Validation',
  driver_name VARCHAR(160) NOT NULL DEFAULT '',
  driver_phone VARCHAR(40) NOT NULL DEFAULT '',
  vehicle_plate VARCHAR(40) NOT NULL DEFAULT '',
  driver_signature_data TEXT NOT NULL DEFAULT '',
  driver_signed_at VARCHAR(40) NOT NULL DEFAULT '',
  receiver_name VARCHAR(160) NOT NULL DEFAULT '',
  receiver_signature_data TEXT NOT NULL DEFAULT '',
  receiver_signed_at VARCHAR(40) NOT NULL DEFAULT '',
  surat_jalan_list JSONB NOT NULL DEFAULT '[]'::jsonb,
  stock_applied BOOLEAN NOT NULL DEFAULT FALSE,
  notes TEXT NOT NULL DEFAULT '',
  created_by VARCHAR(120) NOT NULL DEFAULT '',
  validated_by VARCHAR(120) NOT NULL DEFAULT '',
  validated_at VARCHAR(40) NOT NULL DEFAULT '',
  created_at VARCHAR(40) NOT NULL DEFAULT '',
  updated_at VARCHAR(40) NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_inb_poref ON inbound_transactions (po_ref);

CREATE TABLE IF NOT EXISTS inbound_items (
  id SERIAL PRIMARY KEY,
  inbound_doc_no VARCHAR(64) NOT NULL,
  po_ref VARCHAR(64) NOT NULL,
  kode_barang VARCHAR(64) NOT NULL,
  nama_barang TEXT NOT NULL,
  satuan VARCHAR(50) NOT NULL DEFAULT 'Pcs',
  qty_po NUMERIC(14, 2) NOT NULL DEFAULT 0,
  qty_actual NUMERIC(14, 2) NOT NULL DEFAULT 0,
  outstanding_qty NUMERIC(14, 2) NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_inbi_doc ON inbound_items (inbound_doc_no);

CREATE TABLE IF NOT EXISTS inbound_audit_logs (
  id SERIAL PRIMARY KEY,
  inbound_doc_no VARCHAR(64) NOT NULL DEFAULT '',
  po_ref VARCHAR(64) NOT NULL DEFAULT '',
  action VARCHAR(80) NOT NULL,
  actor VARCHAR(120) NOT NULL DEFAULT '',
  actor_role VARCHAR(64) NOT NULL DEFAULT '',
  details TEXT NOT NULL DEFAULT '',
  timestamp VARCHAR(40) NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_ial_poref ON inbound_audit_logs (po_ref);

CREATE TABLE IF NOT EXISTS return_transactions (
  id_return VARCHAR(64) PRIMARY KEY,
  tanggal_terima VARCHAR(40) NOT NULL,
  outlet_asal VARCHAR(180) NOT NULL DEFAULT '-',
  kode_barang VARCHAR(64) NOT NULL,
  nama_barang TEXT NOT NULL,
  satuan VARCHAR(50) NOT NULL DEFAULT 'Pcs',
  qty_diterima NUMERIC(14, 2) NOT NULL DEFAULT 0,
  qty_good NUMERIC(14, 2) NOT NULL DEFAULT 0,
  qty_waste NUMERIC(14, 2) NOT NULL DEFAULT 0,
  foto_data TEXT NOT NULL DEFAULT '',
  petugas VARCHAR(120) NOT NULL DEFAULT '-',
  alasan_retur TEXT NOT NULL DEFAULT '',
  status VARCHAR(32) NOT NULL DEFAULT 'Selesai',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ret_tgl ON return_transactions (tanggal_terima DESC);
CREATE INDEX IF NOT EXISTS idx_ret_outlet ON return_transactions (LOWER(outlet_asal));

CREATE TABLE IF NOT EXISTS waste_transactions (
  id_waste VARCHAR(64) PRIMARY KEY,
  sumber_waste VARCHAR(32) NOT NULL DEFAULT 'GUDANG',
  ref_return_id VARCHAR(64) NOT NULL DEFAULT '',
  tanggal VARCHAR(40) NOT NULL,
  kode_barang VARCHAR(64) NOT NULL,
  nama_barang TEXT NOT NULL,
  satuan VARCHAR(50) NOT NULL DEFAULT 'Pcs',
  qty_waste NUMERIC(14, 2) NOT NULL DEFAULT 0,
  lokasi_gudang VARCHAR(120) NOT NULL DEFAULT 'Gudang Pusat',
  lokasi_rak VARCHAR(80) NOT NULL DEFAULT '-',
  foto_data TEXT NOT NULL DEFAULT '',
  petugas VARCHAR(120) NOT NULL DEFAULT '-',
  catatan_penyebab TEXT NOT NULL DEFAULT '',
  status VARCHAR(32) NOT NULL DEFAULT 'Tercatat',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_wst_tgl ON waste_transactions (tanggal DESC);
CREATE INDEX IF NOT EXISTS idx_wst_sumber ON waste_transactions (UPPER(sumber_waste));

CREATE TABLE IF NOT EXISTS wms_notifications (
  id SERIAL PRIMARY KEY,
  event_key VARCHAR(128) NOT NULL UNIQUE,
  tipe VARCHAR(32) NOT NULL,
  ref_id VARCHAR(64) NOT NULL DEFAULT '',
  judul VARCHAR(160) NOT NULL,
  pesan TEXT NOT NULL DEFAULT '',
  nama_barang TEXT NOT NULL DEFAULT '',
  qty NUMERIC(14, 2) NOT NULL DEFAULT 0,
  petugas VARCHAR(120) NOT NULL DEFAULT '-',
  waktu_transaksi VARCHAR(40) NOT NULL DEFAULT '',
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_wn_read ON wms_notifications (is_read, created_at DESC);
