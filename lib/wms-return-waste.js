/**
 * Modul Backend: Return (GOOD vs WASTE) & Waste Gudang + Notifikasi Real-Time
 * G-Core WMS (PostgreSQL)
 */
const db = require("./db");
const h = require("./helpers");

async function ensureRwTables() {
  await db.ensureSchemaAndSeed();
  await db.query(`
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
  `);
}

function isMonitorRole(user) {
  const r = String((user && user.role) || "").trim().toLowerCase();
  return r === "admin" || r === "supervisor" || r === "demo";
}

async function nextDocId(client, prefix, yyyymm) {
  const cntRes = await client.query(
    `INSERT INTO app_counters (counter_key, counter_value) VALUES ($1, 1)
     ON CONFLICT (counter_key) DO UPDATE SET counter_value = app_counters.counter_value + 1
     RETURNING counter_value`,
    ["RW_" + prefix + "_" + yyyymm]
  );
  return `${prefix}-${yyyymm}-${String(cntRes.rows[0].counter_value).padStart(3, "0")}`;
}

async function saveReturnReceipt(sessionToken, payload = {}) {
  const permCheck = await h.assertMenuPermission(sessionToken, "transaksi", "create");
  if (!permCheck.ok) return { success: false, message: permCheck.message };
  await ensureRwTables();

  const user = permCheck.user || {};
  const kodeBarang = String(payload.kodeBarang || "").trim();
  const outletAsal = String(payload.outletAsal || "").trim();
  const alasanRetur = String(payload.alasanRetur || "").trim();
  const fotoData = String(payload.fotoData || "").trim();
  const petugas = String(payload.petugas || user.namaLengkap || user.username || "Warehouse").trim();
  const qtyDiterima = Number(payload.qtyDiterima);
  const qtyGood = Number(payload.qtyGood);
  const qtyWaste = Number(payload.qtyWaste);
  const now = new Date();
  const yyyymm = h.formatYmdTz(now).slice(0, 6);
  const tanggalTerima = String(payload.tanggalTerima || "").trim() || h.formatDateTimeTz(now, "Asia/Makassar", false);

  if (!kodeBarang) return { success: false, message: "Pilih nama barang terlebih dahulu." };
  if (!outletAsal) return { success: false, message: "Nama outlet asal retur wajib diisi." };
  if (!fotoData || !fotoData.startsWith("data:image/")) {
    return { success: false, message: "Foto dokumentasi barang retur WAJIB dilampirkan." };
  }
  if (!Number.isFinite(qtyDiterima) || qtyDiterima <= 0) {
    return { success: false, message: "Jumlah barang yang diterima harus lebih dari 0." };
  }
  if (!Number.isFinite(qtyGood) || qtyGood < 0 || !Number.isFinite(qtyWaste) || qtyWaste < 0) {
    return { success: false, message: "Jumlah GOOD dan WASTE tidak boleh negatif." };
  }
  if (Math.abs((qtyGood + qtyWaste) - qtyDiterima) > 0.001) {
    return {
      success: false,
      message: `Total GOOD (${qtyGood}) + WASTE (${qtyWaste}) harus sama dengan Jumlah Diterima (${qtyDiterima}).`
    };
  }

  return db.withTransaction(async (client) => {
    const bRes = await client.query("SELECT * FROM master_barang WHERE kode_barang = $1 FOR UPDATE", [kodeBarang]);
    if (bRes.rowCount === 0) return { success: false, message: `Barang [${kodeBarang}] tidak ditemukan.` };
    const b = bRes.rows[0];
    const namaBarang = String(b.nama_barang || "");
    const satuan = String(b.satuan || "Pcs");

    let stokMasuk = Number(b.stok_masuk) || 0;
    let stokReturn = Number(b.stok_return) || 0;
    let stokWaste = Number(b.stok_waste) || 0;
    const totalLama = Number(b.total_stok) || 0;
    let stokPusat = Math.max(0, totalLama - stokReturn - stokWaste);

    // 1. Return GOOD -> menambah stok layak jual (stok_pusat & stok_masuk)
    if (qtyGood > 0) {
      stokPusat += qtyGood;
      stokMasuk += qtyGood;
    }
    // 2. Return WASTE -> TIDAK menambah stok layak jual, masuk stok_waste
    if (qtyWaste > 0) {
      stokWaste += qtyWaste;
    }
    const totalBaru = Math.max(0, stokPusat + stokReturn + stokWaste);

    const idReturn = await nextDocId(client, "RET", yyyymm);
    await client.query(
      `UPDATE master_barang
       SET stok_masuk = $1, stok_waste = $2, total_stok = $3, updated_at = NOW()
       WHERE kode_barang = $4`,
      [stokMasuk, stokWaste, totalBaru, kodeBarang]
    );

    await client.query(
      `INSERT INTO return_transactions
        (id_return, tanggal_terima, outlet_asal, kode_barang, nama_barang, satuan, qty_diterima, qty_good, qty_waste, foto_data, petugas, alasan_retur, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'Selesai')`,
      [idReturn, tanggalTerima, outletAsal, kodeBarang, namaBarang, satuan, qtyDiterima, qtyGood, qtyWaste, fotoData, petugas, alasanRetur]
    );

    if (qtyGood > 0) {
      const idTrxGood = await nextDocId(client, "TRXRG", yyyymm);
      await client.query(
        `INSERT INTO transaksi_stok
          (id_transaksi, tanggal, jenis_transaksi, kode_barang, nama_barang, gudang_asal, gudang_tujuan, jumlah, keterangan, petugas)
         VALUES ($1,$2,'Return',$3,$4,$5,'Gudang Pusat',$6,$7,$8)`,
        [idTrxGood, tanggalTerima, kodeBarang, namaBarang, outletAsal, qtyGood, `[RETURN GOOD | ${idReturn}] ${alasanRetur || "Layak jual kembali"}`, petugas]
      );
    }

    let idWaste = "";
    if (qtyWaste > 0) {
      idWaste = await nextDocId(client, "WST", yyyymm);
      await client.query(
        `INSERT INTO waste_transactions
          (id_waste, sumber_waste, ref_return_id, tanggal, kode_barang, nama_barang, satuan, qty_waste, lokasi_gudang, lokasi_rak, foto_data, petugas, catatan_penyebab, status)
         VALUES ($1,'RETURN',$2,$3,$4,$5,$6,$7,'Gudang Waste','-',$8,$9,$10,'Tercatat')`,
        [idWaste, idReturn, tanggalTerima, kodeBarang, namaBarang, satuan, qtyWaste, fotoData, petugas, alasanRetur || `Waste dari Return ${outletAsal} (${idReturn})`]
      );
      const idTrxWst = await nextDocId(client, "TRXRW", yyyymm);
      await client.query(
        `INSERT INTO transaksi_stok
          (id_transaksi, tanggal, jenis_transaksi, kode_barang, nama_barang, gudang_asal, gudang_tujuan, jumlah, keterangan, petugas)
         VALUES ($1,$2,'Waste',$3,$4,$5,'Gudang Waste',$6,$7,$8)`,
        [idTrxWst, tanggalTerima, kodeBarang, namaBarang, outletAsal, qtyWaste, `[WASTE DARI RETURN | ${idReturn}] ${alasanRetur || "Rusak saat retur"}`, petugas]
      );
    }

    // Notifikasi anti-duplikat (khusus Admin & Supervisor)
    const notifMsg = `${outletAsal} • ${namaBarang} (${qtyDiterima} ${satuan}: ${qtyGood} GOOD, ${qtyWaste} WASTE) oleh ${petugas}`;
    await client.query(
      `INSERT INTO wms_notifications
        (event_key, tipe, ref_id, judul, pesan, nama_barang, qty, petugas, waktu_transaksi)
       VALUES ($1,'RETURN',$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (event_key) DO NOTHING`,
      [`RET:${idReturn}`, idReturn, `Return Baru: ${idReturn}`, notifMsg, namaBarang, qtyDiterima, petugas, tanggalTerima]
    );

    return {
      success: true,
      idReturn,
      idWaste,
      message: `Return [${idReturn}] tersimpan! GOOD: ${qtyGood} ${satuan} (masuk stok layak jual), WASTE: ${qtyWaste} ${satuan} (sumber Return).`
    };
  });
}

async function saveWarehouseWaste(sessionToken, payload = {}) {
  const permCheck = await h.assertMenuPermission(sessionToken, "transaksi", "create");
  if (!permCheck.ok) return { success: false, message: permCheck.message };
  await ensureRwTables();

  const user = permCheck.user || {};
  const kodeBarang = String(payload.kodeBarang || "").trim();
  const qtyWaste = Number(payload.qtyWaste);
  const lokasiGudang = String(payload.lokasiGudang || "Gudang Pusat").trim();
  const lokasiRak = String(payload.lokasiRak || "-").trim() || "-";
  const fotoData = String(payload.fotoData || "").trim();
  const catatanPenyebab = String(payload.catatanPenyebab || "").trim();
  const petugas = String(payload.petugas || user.namaLengkap || user.username || "Warehouse").trim();
  const now = new Date();
  const yyyymm = h.formatYmdTz(now).slice(0, 6);
  const tanggal = String(payload.tanggal || "").trim() || h.formatDateTimeTz(now, "Asia/Makassar", false);

  if (!kodeBarang) return { success: false, message: "Pilih nama barang terlebih dahulu." };
  if (!Number.isFinite(qtyWaste) || qtyWaste <= 0) return { success: false, message: "Jumlah Waste harus lebih dari 0." };
  if (!fotoData || !fotoData.startsWith("data:image/")) {
    return { success: false, message: "Foto dokumentasi barang Waste WAJIB dilampirkan." };
  }
  if (!catatanPenyebab || catatanPenyebab.length < 5) {
    return { success: false, message: "Catatan penyebab kerusakan Waste WAJIB diisi secara manual (minimal 5 karakter)." };
  }

  return db.withTransaction(async (client) => {
    const bRes = await client.query("SELECT * FROM master_barang WHERE kode_barang = $1 FOR UPDATE", [kodeBarang]);
    if (bRes.rowCount === 0) return { success: false, message: `Barang [${kodeBarang}] tidak ditemukan.` };
    const b = bRes.rows[0];
    const namaBarang = String(b.nama_barang || "");
    const satuan = String(b.satuan || "Pcs");

    let stokReturn = Number(b.stok_return) || 0;
    let stokWaste = Number(b.stok_waste) || 0;
    const totalLama = Number(b.total_stok) || 0;
    let stokPusat = Math.max(0, totalLama - stokReturn - stokWaste);

    // 3. Waste Gudang -> kurangi stok gudang asal, tambah stok_waste
    if (lokasiGudang === "Gudang Return") {
      if (stokReturn < qtyWaste) return { success: false, message: `Stok Gudang Return tidak cukup (tersisa ${stokReturn} ${satuan}).` };
      stokReturn -= qtyWaste;
    } else {
      if (stokPusat < qtyWaste) return { success: false, message: `Stok Gudang Pusat tidak cukup (tersisa ${stokPusat} ${satuan}).` };
      stokPusat -= qtyWaste;
    }
    stokWaste += qtyWaste;
    const totalBaru = Math.max(0, stokPusat + stokReturn + stokWaste);

    const idWaste = await nextDocId(client, "WST", yyyymm);
    await client.query(
      `UPDATE master_barang
       SET stok_return = $1, stok_waste = $2, total_stok = $3, updated_at = NOW()
       WHERE kode_barang = $4`,
      [stokReturn, stokWaste, totalBaru, kodeBarang]
    );

    await client.query(
      `INSERT INTO waste_transactions
        (id_waste, sumber_waste, ref_return_id, tanggal, kode_barang, nama_barang, satuan, qty_waste, lokasi_gudang, lokasi_rak, foto_data, petugas, catatan_penyebab, status)
       VALUES ($1,'GUDANG','',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'Tercatat')`,
      [idWaste, tanggal, kodeBarang, namaBarang, satuan, qtyWaste, lokasiGudang, lokasiRak, fotoData, petugas, catatanPenyebab]
    );

    const idTrx = await nextDocId(client, "TRXWG", yyyymm);
    await client.query(
      `INSERT INTO transaksi_stok
        (id_transaksi, tanggal, jenis_transaksi, kode_barang, nama_barang, gudang_asal, gudang_tujuan, jumlah, keterangan, petugas)
       VALUES ($1,$2,'Waste',$3,$4,$5,'Gudang Waste',$6,$7,$8)`,
      [idTrx, tanggal, kodeBarang, namaBarang, lokasiGudang, qtyWaste, `[WASTE GUDANG | ${idWaste} | Rak ${lokasiRak}] ${catatanPenyebab}`, petugas]
    );

    const notifMsg = `${namaBarang} (${qtyWaste} ${satuan}) di ${lokasiGudang} / Rak ${lokasiRak} oleh ${petugas}`;
    await client.query(
      `INSERT INTO wms_notifications
        (event_key, tipe, ref_id, judul, pesan, nama_barang, qty, petugas, waktu_transaksi)
       VALUES ($1,'WASTE_GUDANG',$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (event_key) DO NOTHING`,
      [`WST:${idWaste}`, idWaste, `Waste Gudang: ${idWaste}`, notifMsg, namaBarang, qtyWaste, petugas, tanggal]
    );

    return {
      success: true,
      idWaste,
      message: `Waste Gudang [${idWaste}] tersimpan! Stok ${namaBarang} dikurangi ${qtyWaste} ${satuan}.`
    };
  });
}

async function getReturnWasteMonitoringData(sessionToken, filters = {}) {
  const permCheck = await h.assertMenuPermission(sessionToken, "transaksi", "view");
  if (!permCheck.ok) return { success: false, message: permCheck.message };
  await ensureRwTables();

  const user = permCheck.user || {};
  const canCreate = String(user.role || "").toLowerCase() === "admin" || Boolean((user.permissions || {}).transaksi && user.permissions.transaksi.create);
  const canMonitor = isMonitorRole(user);

  const retRes = await db.query("SELECT * FROM return_transactions ORDER BY created_at DESC LIMIT 500");
  const wstRes = await db.query("SELECT * FROM waste_transactions ORDER BY created_at DESC LIMIT 500");

  const returnList = retRes.rows.map(r => ({
    idReturn: r.id_return,
    tanggalTerima: r.tanggal_terima,
    outletAsal: r.outlet_asal,
    kodeBarang: r.kode_barang,
    namaBarang: r.nama_barang,
    satuan: r.satuan,
    qtyDiterima: Number(r.qty_diterima || 0),
    qtyGood: Number(r.qty_good || 0),
    qtyWaste: Number(r.qty_waste || 0),
    fotoData: r.foto_data || "",
    petugas: r.petugas,
    alasanRetur: r.alasan_retur || "",
    status: r.status || "Selesai"
  }));

  const wasteList = wstRes.rows.map(w => ({
    idWaste: w.id_waste,
    sumberWaste: w.sumber_waste,
    refReturnId: w.ref_return_id || "",
    tanggal: w.tanggal,
    kodeBarang: w.kode_barang,
    namaBarang: w.nama_barang,
    satuan: w.satuan,
    qtyWaste: Number(w.qty_waste || 0),
    lokasiGudang: w.lokasi_gudang,
    lokasiRak: w.lokasi_rak || "-",
    fotoData: w.foto_data || "",
    petugas: w.petugas,
    catatanPenyebab: w.catatan_penyebab || "",
    status: w.status || "Tercatat"
  }));

  const sumRet = returnList.reduce((acc, r) => {
    acc.totalTransaksi += 1;
    acc.totalDiterima += r.qtyDiterima;
    acc.totalGood += r.qtyGood;
    acc.totalWaste += r.qtyWaste;
    return acc;
  }, { totalTransaksi: 0, totalDiterima: 0, totalGood: 0, totalWaste: 0 });

  const sumWst = wasteList.reduce((acc, w) => {
    if (w.sumberWaste === "RETURN") acc.fromReturn += w.qtyWaste;
    else acc.fromGudang += w.qtyWaste;
    acc.totalAll += w.qtyWaste;
    return acc;
  }, { fromReturn: 0, fromGudang: 0, totalAll: 0 });

  return {
    success: true,
    canCreate,
    canMonitor,
    summaryReturn: sumRet,
    summaryWaste: sumWst,
    returnList,
    wasteList
  };
}

async function getRwNotifications(sessionToken) {
  const user = await h.getSessionUserCore(sessionToken);
  if (!user) return { success: false, message: "Sesi tidak valid." };
  if (!isMonitorRole(user)) return { success: true, allowed: false, unreadCount: 0, notifications: [] };
  await ensureRwTables();

  const res = await db.query("SELECT * FROM wms_notifications ORDER BY created_at DESC LIMIT 40");
  const notifications = res.rows.map(n => ({
    id: n.id,
    eventKey: n.event_key,
    tipe: n.tipe,
    refId: n.ref_id,
    judul: n.judul,
    pesan: n.pesan,
    namaBarang: n.nama_barang,
    qty: Number(n.qty || 0),
    petugas: n.petugas,
    waktuTransaksi: n.waktu_transaksi,
    isRead: Boolean(n.is_read)
  }));
  const unreadCount = notifications.filter(n => !n.isRead).length;
  return { success: true, allowed: true, unreadCount, notifications };
}

async function markRwNotificationRead(sessionToken, notifId) {
  const user = await h.getSessionUserCore(sessionToken);
  if (!user || !isMonitorRole(user)) return { success: false };
  await ensureRwTables();
  if (notifId === "ALL") {
    await db.query("UPDATE wms_notifications SET is_read = TRUE WHERE is_read = FALSE");
  } else {
    await db.query("UPDATE wms_notifications SET is_read = TRUE WHERE id = $1", [Number(notifId) || 0]);
  }
  return { success: true };
}

module.exports = {
  saveReturnReceipt,
  saveWarehouseWaste,
  getReturnWasteMonitoringData,
  getRwNotifications,
  markRwNotificationRead
};
