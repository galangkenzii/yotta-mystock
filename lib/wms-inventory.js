const db = require("./db");
const h = require("./helpers");
const auth = require("./wms-auth");

async function getInitialData(sessionToken) {
  const sessionUser = await h.getSessionUserCore(sessionToken);
  if (!sessionUser || !sessionUser.username) {
    return {
      success: false,
      authRequired: true,
      message: "Sesi login tidak valid atau telah berakhir. Silakan login terlebih dahulu."
    };
  }
  await db.ensureSchemaAndSeed();
  await db.query("ALTER TABLE master_barang ADD COLUMN IF NOT EXISTS vendor VARCHAR(160) NOT NULL DEFAULT ''");
  await db.query("ALTER TABLE master_barang ADD COLUMN IF NOT EXISTS lead_time_days INTEGER");

  const [
    barangRes,
    trxRes,
    ccRes,
    katRes,
    satRes,
    sjRes,
    pickRes,
    logRes,
    detRes
  ] = await Promise.all([
    db.query("SELECT * FROM master_barang ORDER BY kode_barang ASC"),
    db.query("SELECT * FROM transaksi_stok ORDER BY created_at DESC LIMIT 2000"),
    db.query("SELECT * FROM cycle_count ORDER BY created_at DESC LIMIT 500"),
    db.query("SELECT nama_kategori FROM master_kategori ORDER BY nama_kategori ASC"),
    db.query("SELECT nama_satuan FROM master_satuan ORDER BY nama_satuan ASC"),
    db.query("SELECT no_transfer_request, no_surat_jalan FROM surat_jalan"),
    db.query("SELECT * FROM picking_list ORDER BY created_at DESC"),
    db.query("SELECT * FROM log_aktivitas_gudang ORDER BY created_seq DESC LIMIT 300"),
    db.query("SELECT * FROM detail_picking_list ORDER BY id ASC")
  ]);

  const barangList = barangRes.rows.map(r => {
    const stokAwal = r.stok_awal !== null && r.stok_awal !== undefined ? Number(r.stok_awal) : 0;
    const stokMasuk = Number(r.stok_masuk) || 0;
    const stokKeluar = Number(r.stok_keluar) || 0;
    const stokReturn = Number(r.stok_return) || 0;
    const stokWaste = Number(r.stok_waste) || 0;
    const totalStok = Number(r.total_stok) || 0;
    const stokPusat = Math.max(0, totalStok - stokReturn - stokWaste);
    const stokMin = Number(r.stok_min) || 0;
    let statusStok = "Aman";
    if (stokPusat <= 0) statusStok = "Habis";
    else if (stokPusat <= stokMin) statusStok = "Mendekati Minimum";

    return {
      kodeBarang: String(r.kode_barang || ""),
      namaBarang: String(r.nama_barang || ""),
      kategori: String(r.kategori || "Lain-lain"),
      satuan: String(r.satuan || "Pcs"),
      stokMin,
      stokAwal,
      stokMasuk,
      stokKeluar,
      stokReturn,
      stokWaste,
      totalStok,
      stokPusat,
      valuasiPusat: 0,
      valuasiReturn: 0,
      valuasiWaste: 0,
      valuasiTotal: 0,
      status: String(r.status || "Aktif"),
      statusStok,
      catatan: String(r.catatan || ""),
      picBarang: String(r.pic_barang || ""),
      lokasiRak: String(r.lokasi_rak || ""),
      vendor: String(r.vendor || ""),
      leadTimeDays: (r.lead_time_days !== null && r.lead_time_days !== undefined && r.lead_time_days !== "") ? Number(r.lead_time_days) : null
    };
  });

  const mutasiKeluarPerBarang = {};
  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

  const transaksiList = trxRes.rows.map(r => {
    const tglStr = h.normalizeDateTimeString(r.tanggal);
    const jenis = String(r.jenis_transaksi || "");
    const kode = String(r.kode_barang || "");
    const qty = Number(r.jumlah) || 0;
    if (jenis === "Keluar" && tglStr) {
      const tDate = new Date(tglStr.replace(" ", "T"));
      if (!isNaN(tDate.getTime()) && tDate >= thirtyDaysAgo) {
        mutasiKeluarPerBarang[kode] = (mutasiKeluarPerBarang[kode] || 0) + qty;
      }
    }
    return {
      idTransaksi: String(r.id_transaksi || ""),
      tanggal: tglStr,
      jenisTransaksi: jenis,
      kodeBarang: kode,
      namaBarang: String(r.nama_barang || ""),
      gudangAsal: String(r.gudang_asal || "-"),
      gudangTujuan: String(r.gudang_tujuan || "-"),
      jumlah: qty,
      keterangan: String(r.keterangan || ""),
      petugas: String(r.petugas || "")
    };
  });

  const cycleCountList = ccRes.rows.map(r => ({
    idOpname: String(r.id_opname || ""),
    tanggal: h.normalizeDateTimeString(r.tanggal),
    gudang: String(r.gudang || "Gudang Pusat"),
    kodeBarang: String(r.kode_barang || ""),
    namaBarang: String(r.nama_barang || ""),
    stokSistem: Number(r.stok_sistem) || 0,
    stokFisik: Number(r.stok_fisik) || 0,
    selisih: Number(r.selisih) || 0,
    nilaiSelisihRp: Number(r.nilai_selisih_rp) || 0,
    statusPenyesuaian: String(r.status_penyesuaian || ""),
    catatan: String(r.catatan || "")
  }));

  const sjMapInit = {};
  sjRes.rows.forEach(r => {
    const tr = String(r.no_transfer_request || "").trim().toUpperCase();
    const sj = String(r.no_surat_jalan || "").trim();
    if (tr && sj && !sjMapInit[tr]) sjMapInit[tr] = sj;
  });

  const pickingList = pickRes.rows.map(r => {
    const trKey = String(r.no_transfer_request || "").trim().toUpperCase();
    return {
      noTransferRequest: String(r.no_transfer_request || ""),
      noSuratJalan: sjMapInit[trKey] || "",
      tanggal: h.normalizeDateTimeString(r.tanggal),
      project: String(r.project || ""),
      originBranch: String(r.origin_branch || ""),
      destinationBranch: String(r.destination_branch || ""),
      additionalInfo: String(r.additional_info || ""),
      totalProduk: Number(r.total_produk) || 0,
      progressPersen: Number(r.progress_persen) || 0,
      fulfillmentPersen: Number(r.fulfillment_persen) || 0,
      totalShortage: Number(r.total_shortage) || 0,
      statusPicking: String(r.status_picking || "Pending"),
      picPicking: String(r.pic_picking || "-"),
      createdAt: h.normalizeDateTimeString(r.created_at),
      updatedAt: h.normalizeDateTimeString(r.updated_at),
      picPacking: String(r.pic_packing || "-"),
      waktuPicking: h.normalizeDateTimeString(r.waktu_picking),
      waktuPacking: h.normalizeDateTimeString(r.waktu_packing),
      picChecker: String(r.pic_checker || "-"),
      waktuChecker: h.normalizeDateTimeString(r.waktu_checker),
      lokasiGudang: String(r.lokasi_gudang || r.origin_branch || "Gudang Pusat"),
      statusPotongStok: String(r.status_potong_stok || (String(r.status_picking || "") === "Finish" ? "SUDAH_DIPOTONG" : "BELUM_DIPOTONG"))
    };
  });

  const logAktivitasList = logRes.rows.map(r => ({
    idLog: String(r.id_log || ""),
    timestamp: h.normalizeDateTimeString(r.timestamp),
    noTransaksi: String(r.no_transaksi || ""),
    tahap: String(r.tahap || ""),
    aksi: String(r.aksi || ""),
    petugas: String(r.petugas || "System"),
    lokasiGudang: String(r.lokasi_gudang || "Gudang Pusat"),
    statusSebelumnya: String(r.status_lama || "-"),
    statusBaru: String(r.status_baru || "-"),
    catatan: String(r.catatan || "")
  }));

  const detailPickingList = detRes.rows.map(r => {
    const qtySiapVal = Number(r.qty_disiapkan) || 0;
    const qtyDikemasVal = r.qty_dikemas !== null && r.qty_dikemas !== undefined ? Number(r.qty_dikemas) : null;
    const qtyLolosVal = r.qty_lolos_checker !== null && r.qty_lolos_checker !== undefined
      ? Number(r.qty_lolos_checker)
      : (qtyDikemasVal !== null ? qtyDikemasVal : qtySiapVal);
    return {
      noTransferRequest: String(r.no_transfer_request || ""),
      kodeBarang: String(r.kode_barang || ""),
      namaBarang: String(r.nama_barang || ""),
      satuan: String(r.satuan || "Pcs"),
      qtyPermintaan: Number(r.qty_permintaan) || 0,
      qtyDisiapkan: qtySiapVal,
      progressPersen: Number(r.progress_persen) || 0,
      statusItem: String(r.status_item || "Pending"),
      readyStock: Number(r.ready_stock) || 0,
      qtyMaksimal: Number(r.qty_maksimal) || 0,
      shortage: Number(r.shortage) || 0,
      fulfillment: Number(r.fulfillment_persen) || 0,
      qtyDikemas: qtyDikemasVal,
      qtyLolosChecker: qtyLolosVal
    };
  });

  let totalFisikPusat = 0, totalFisikReturn = 0, totalFisikWaste = 0;
  const peringatanStok = [];
  barangList.forEach(item => {
    if (item.status === "Aktif") {
      totalFisikPusat += item.stokPusat;
      totalFisikReturn += item.stokReturn;
      totalFisikWaste += item.stokWaste;
      if (item.stokPusat <= item.stokMin) peringatanStok.push(item);
    }
  });
  peringatanStok.sort((a, b) => (a.stokPusat - a.stokMin) - (b.stokPusat - b.stokMin));

  const analisisStok = barangList.map(item => {
    const qtyKeluar = mutasiKeluarPerBarang[item.kodeBarang] || 0;
    let kategoriPerputaran = "Slow Moving";
    if (qtyKeluar >= 20) kategoriPerputaran = "Fast Moving";
    else if (qtyKeluar >= 5) kategoriPerputaran = "Medium Moving";
    return {
      kodeBarang: item.kodeBarang,
      namaBarang: item.namaBarang,
      kategori: item.kategori,
      stokPusat: item.stokPusat,
      stokReturn: item.stokReturn,
      stokWaste: item.stokWaste,
      totalStok: item.totalStok,
      totalKeluar: qtyKeluar,
      kategoriPerputaran,
      valuasiTotal: 0
    };
  });

  const isSemuaGudang = h.hasWarehouseAccess(sessionUser, "Semua Gudang") ||
    (Array.isArray(sessionUser.warehouseAccess) && sessionUser.warehouseAccess.indexOf("Semua Gudang") !== -1);

  const filteredTransaksiList = isSemuaGudang ? transaksiList : transaksiList.filter(t => {
    const a = String(t.gudangAsal || "").trim();
    const b = String(t.gudangTujuan || "").trim();
    return (h.VALID_WAREHOUSES_LIST.indexOf(a) !== -1 && h.hasWarehouseAccess(sessionUser, a)) ||
           (h.VALID_WAREHOUSES_LIST.indexOf(b) !== -1 && h.hasWarehouseAccess(sessionUser, b));
  });

  const filteredCycleCountList = isSemuaGudang ? cycleCountList : cycleCountList.filter(c => h.hasWarehouseAccess(sessionUser, c.gudang || "Gudang Pusat"));
  const filteredPickingList = isSemuaGudang ? pickingList : pickingList.filter(p => h.hasWarehouseAccess(sessionUser, String(p.lokasiGudang || p.originBranch || "Gudang Pusat").trim()));

  const kategoriList = katRes.rows.map(r => r.nama_kategori).filter(Boolean);
  const satuanList = satRes.rows.map(r => r.nama_satuan).filter(Boolean);

  return {
    success: true,
    currentUser: sessionUser,
    barangList,
    transaksiList: filteredTransaksiList,
    cycleCountList: filteredCycleCountList,
    pickingList: filteredPickingList,
    detailPickingList,
    logAktivitasList,
    kategoriList: kategoriList.length > 0 ? kategoriList : ["Bahan Baku", "Kemasan", "Perlengkapan", "Lain-lain"],
    satuanList: satuanList.length > 0 ? satuanList : ["Pcs", "Pack", "Botol", "Dus", "Kg"],
    userList: await auth.getUserListForLogin(),
    metrics: {
      totalSku: barangList.length,
      totalFisik: totalFisikPusat + totalFisikReturn + totalFisikWaste,
      totalValuasi: 0,
      stokPerGudang: {
        pusat: totalFisikPusat,
        return: totalFisikReturn,
        waste: totalFisikWaste,
        total: totalFisikPusat + totalFisikReturn + totalFisikWaste
      },
      valuasiPerGudang: { pusat: 0, return: 0, waste: 0, total: 0 },
      peringatanStok,
      totalPeringatan: peringatanStok.length,
      analisisStok
    }
  };
}

async function saveBarang(data, sessionToken) {
  const isNew = !(data && String(data.kodeBarang || "").trim());
  const permCheck = await h.assertMenuPermission(sessionToken, "master", isNew ? "create" : "update");
  if (!permCheck.ok) return { success: false, message: permCheck.message };

  const namaBarang = String(data.namaBarang || "").trim();
  if (!namaBarang) throw new Error("Nama Barang wajib diisi!");

  const kategori = String(data.kategori || "Lain-lain").trim();
  const satuan = String(data.satuan || "Pcs").trim();
  const stokMin = Number(data.stokMin) || 0;
  const stokReturn = Number(data.stokReturn) || 0;
  const stokWaste = Number(data.stokWaste) || 0;
  const status = String(data.status || "Aktif").trim();
  const catatan = String(data.catatan || "").trim();
  const picBarang = String(data.picBarang || "").trim();
  const lokasiRak = String(data.lokasiRak || "").trim();
  const vendor = String(data.vendor || "").trim();
  const rawLt = data.leadTimeDays;
  const leadTimeDays = (rawLt !== undefined && rawLt !== null && String(rawLt).trim() !== "")
    ? Math.max(0, Math.min(365, Math.round(Number(rawLt) || 0)))
    : null;

  return db.withTransaction(async (client) => {
    let kodeBarang = String(data.kodeBarang || "").trim();
    if (!kodeBarang) {
      const res = await client.query("SELECT kode_barang FROM master_barang");
      let maxNum = 0;
      res.rows.forEach(r => {
        const m = String(r.kode_barang || "").match(/^BRG-(\d+)$/i);
        if (m) {
          const n = parseInt(m[1], 10);
          if (n > maxNum) maxNum = n;
        }
      });
      kodeBarang = `BRG-${String(maxNum + 1).padStart(3, "0")}`;
    }

    const existing = await client.query("SELECT * FROM master_barang WHERE kode_barang = $1 FOR UPDATE", [kodeBarang]);
    let stokAwal, stokMasuk, stokKeluar, totalStok;
    if (existing.rowCount === 0) {
      stokAwal = data.stokAwal !== undefined && data.stokAwal !== "" ? (Number(data.stokAwal) || 0) : (Number(data.stokPusat) || 0);
      stokMasuk = 0;
      stokKeluar = 0;
      totalStok = Math.max(0, stokAwal + stokReturn + stokWaste);
    } else {
      const eRow = existing.rows[0];
      stokAwal = Number(eRow.stok_awal) || 0;
      stokMasuk = Number(eRow.stok_masuk) || 0;
      stokKeluar = Number(eRow.stok_keluar) || 0;
      if (data.stokPusat !== undefined && data.stokPusat !== "") {
        const sPusat = Math.max(0, Number(data.stokPusat) || 0);
        totalStok = Math.max(0, sPusat + stokReturn + stokWaste);
      } else {
        totalStok = Math.max(0, Number(eRow.total_stok) || 0);
      }
    }

    await client.query(
      `INSERT INTO master_barang
        (kode_barang, nama_barang, kategori, satuan, stok_min, stok_awal, stok_masuk, stok_keluar, stok_return, stok_waste, total_stok, status, catatan, pic_barang, lokasi_rak, vendor, lead_time_days, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,NOW())
       ON CONFLICT (kode_barang) DO UPDATE SET
         nama_barang = EXCLUDED.nama_barang,
         kategori = EXCLUDED.kategori,
         satuan = EXCLUDED.satuan,
         stok_min = EXCLUDED.stok_min,
         stok_awal = EXCLUDED.stok_awal,
         stok_return = EXCLUDED.stok_return,
         stok_waste = EXCLUDED.stok_waste,
         total_stok = EXCLUDED.total_stok,
         status = 'Aktif',
         catatan = EXCLUDED.catatan,
         pic_barang = EXCLUDED.pic_barang,
         lokasi_rak = EXCLUDED.lokasi_rak,
         vendor = EXCLUDED.vendor,
         lead_time_days = EXCLUDED.lead_time_days,
         updated_at = NOW()`,
      [kodeBarang, namaBarang, kategori, satuan, stokMin, stokAwal, stokMasuk, stokKeluar, stokReturn, stokWaste, totalStok, status, catatan, picBarang, lokasiRak, vendor, leadTimeDays]
    );

    return {
      success: true,
      kodeBarang,
      message: `Data barang [${kodeBarang}] ${namaBarang} berhasil disimpan!`
    };
  });
}

async function deleteBarang(kodeBarang, sessionToken) {
  const permCheck = await h.assertMenuPermission(sessionToken, "master", "delete");
  if (!permCheck.ok) return { success: false, message: permCheck.message };

  const res = await db.query(
    "UPDATE master_barang SET status = 'Nonaktif', updated_at = NOW() WHERE kode_barang = $1 RETURNING kode_barang",
    [String(kodeBarang || "").trim()]
  );
  if (res.rowCount === 0) throw new Error("Barang tidak ditemukan.");
  return { success: true, message: `Barang [${kodeBarang}] berhasil dinonaktifkan.` };
}

async function bulkImportMasterBarang(items, sessionToken) {
  const permCheck = await h.assertMenuPermission(sessionToken, "master", "create");
  if (!permCheck.ok) return { success: false, message: permCheck.message };
  if (!Array.isArray(items) || items.length === 0) {
    return { success: false, message: "Daftar barang untuk diimpor kosong." };
  }

  return db.withTransaction(async (client) => {
    const existingRes = await client.query("SELECT kode_barang FROM master_barang");
    const usedCodes = new Set(existingRes.rows.map(r => String(r.kode_barang || "").trim().toUpperCase()));
    let autoSeq = 1;
    const nextAutoCode = () => {
      while (usedCodes.has("AUTO-" + String(autoSeq).padStart(4, "0"))) autoSeq++;
      const c = "AUTO-" + String(autoSeq).padStart(4, "0");
      usedCodes.add(c);
      autoSeq++;
      return c;
    };

    const katSet = new Set();
    const satSet = new Set();
    let importedCount = 0;

    for (const raw of items) {
      const nama = String(raw.namaBarang || "").trim();
      if (!nama) continue;
      let kode = String(raw.kodeBarang || "").trim();
      if (!kode) kode = nextAutoCode();
      else usedCodes.add(kode.toUpperCase());

      const kategori = String(raw.kategori || "Lain-lain").trim() || "Lain-lain";
      const satuan = String(raw.satuan || "Pcs").trim() || "Pcs";
      const stokAwal = Math.max(0, Number(raw.stokAwal) || 0);
      const stokMin = Math.max(0, Number(raw.stokMin) || 0);
      const catatan = String(raw.catatan || "").trim();
      const picBarang = String(raw.picBarang || "").trim();
      const lokasiRak = String(raw.lokasiRak || "").trim();

      katSet.add(kategori);
      satSet.add(satuan);

      await client.query(
        `INSERT INTO master_barang
          (kode_barang, nama_barang, kategori, satuan, stok_min, stok_awal, stok_masuk, stok_keluar, stok_return, stok_waste, total_stok, status, catatan, pic_barang, lokasi_rak, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,0,0,0,0,$6,'Aktif',$7,$8,$9,NOW())
         ON CONFLICT (kode_barang) DO UPDATE SET
           nama_barang = EXCLUDED.nama_barang,
           kategori = EXCLUDED.kategori,
           satuan = EXCLUDED.satuan,
           stok_awal = EXCLUDED.stok_awal,
           total_stok = EXCLUDED.total_stok,
           status = 'Aktif',
           catatan = CASE WHEN EXCLUDED.catatan <> '' THEN EXCLUDED.catatan ELSE master_barang.catatan END,
           lokasi_rak = CASE WHEN EXCLUDED.lokasi_rak <> '' THEN EXCLUDED.lokasi_rak ELSE master_barang.lokasi_rak END,
           updated_at = NOW()`,
        [kode, nama, kategori, satuan, stokMin, stokAwal, catatan, picBarang, lokasiRak]
      );
      importedCount++;
    }

    for (const k of katSet) {
      await client.query("INSERT INTO master_kategori (nama_kategori) VALUES ($1) ON CONFLICT DO NOTHING", [k]);
    }
    for (const s of satSet) {
      await client.query("INSERT INTO master_satuan (nama_satuan) VALUES ($1) ON CONFLICT DO NOTHING", [s]);
    }

    return {
      success: true,
      importedCount,
      message: `Berhasil mengimpor ${importedCount} produk ke Master Data Barang!`
    };
  });
}

async function saveTransaksi(trxData, sessionToken) {
  const jenis = String((trxData && trxData.jenisTransaksi) || "").trim();
  const permMenu = jenis === "Masuk" ? "inbound" : (jenis === "Keluar" ? "picking" : "transaksi");
  const permCheck = await h.assertMenuPermission(sessionToken, permMenu, "create");
  if (!permCheck.ok) return { success: false, message: permCheck.message };
  if (permCheck.user) {
    const whCheck = h.assertWarehouseAccess(permCheck.user, [trxData.gudangAsal, trxData.gudangTujuan]);
    if (!whCheck.ok) return { success: false, message: whCheck.message };
  }
  return db.withTransaction(client => h.saveTransaksiCore(client, trxData));
}

async function deleteTransaksi(idTransaksi, sessionToken) {
  const idTarget = String(idTransaksi || "").trim().toUpperCase();
  if (!idTarget) throw new Error("ID Transaksi tidak valid.");

  return db.withTransaction(async (client) => {
    const tRes = await client.query("SELECT * FROM transaksi_stok WHERE UPPER(id_transaksi) = $1 FOR UPDATE", [idTarget]);
    if (tRes.rowCount === 0) throw new Error(`Transaksi [${idTarget}] tidak ditemukan atau sudah dihapus.`);

    const t = tRes.rows[0];
    const jenis = String(t.jenis_transaksi || "").trim();
    const permMenu = jenis === "Masuk" ? "inbound" : (jenis === "Keluar" ? "picking" : "transaksi");
    const permCheck = await h.assertMenuPermission(sessionToken, permMenu, "delete");
    if (!permCheck.ok) throw new Error(permCheck.message);
    const kodeBarang = String(t.kode_barang || "").trim();
    const namaBarang = String(t.nama_barang || "").trim();
    const gudangAsal = String(t.gudang_asal || "-").trim();
    const gudangTujuan = String(t.gudang_tujuan || "-").trim();
    const qty = Number(t.jumlah) || 0;

    let stokSetelahRollback = null;
    if (kodeBarang && qty > 0) {
      const bRes = await client.query("SELECT * FROM master_barang WHERE kode_barang = $1 FOR UPDATE", [kodeBarang]);
      if (bRes.rowCount > 0) {
        const b = bRes.rows[0];
        let stokMasuk = Number(b.stok_masuk) || 0;
        let stokKeluar = Number(b.stok_keluar) || 0;
        let stokReturn = Number(b.stok_return) || 0;
        let stokWaste = Number(b.stok_waste) || 0;
        let stokPusat = Math.max(0, (Number(b.total_stok) || 0) - stokReturn - stokWaste);

        if (jenis === "Masuk") {
          stokMasuk = Math.max(0, stokMasuk - qty);
          if (gudangTujuan === "Gudang Return") stokReturn = Math.max(0, stokReturn - qty);
          else if (gudangTujuan === "Gudang Waste") stokWaste = Math.max(0, stokWaste - qty);
          else stokPusat = Math.max(0, stokPusat - qty);
        } else if (jenis === "Keluar") {
          stokKeluar = Math.max(0, stokKeluar - qty);
          if (gudangAsal === "Gudang Return") stokReturn += qty;
          else if (gudangAsal === "Gudang Waste") stokWaste += qty;
          else stokPusat += qty;
        } else if (jenis === "Return") {
          stokReturn = Math.max(0, stokReturn - qty);
          if (gudangAsal === "Gudang Pusat") stokPusat += qty;
        } else if (jenis === "Waste") {
          stokWaste = Math.max(0, stokWaste - qty);
          if (gudangAsal === "Gudang Pusat") stokPusat += qty;
          else if (gudangAsal === "Gudang Return") stokReturn += qty;
        } else if (jenis === "Transfer") {
          if (gudangTujuan === "Gudang Pusat") stokPusat = Math.max(0, stokPusat - qty);
          else if (gudangTujuan === "Gudang Return") stokReturn = Math.max(0, stokReturn - qty);
          else if (gudangTujuan === "Gudang Waste") stokWaste = Math.max(0, stokWaste - qty);

          if (gudangAsal === "Gudang Pusat") stokPusat += qty;
          else if (gudangAsal === "Gudang Return") stokReturn += qty;
          else if (gudangAsal === "Gudang Waste") stokWaste += qty;
        }

        const totalStokBaru = Math.max(0, stokPusat + stokReturn + stokWaste);
        stokSetelahRollback = totalStokBaru;
        await client.query(
          `UPDATE master_barang
           SET stok_masuk = $1, stok_keluar = $2, stok_return = $3, stok_waste = $4, total_stok = $5, updated_at = NOW()
           WHERE kode_barang = $6`,
          [stokMasuk, stokKeluar, stokReturn, stokWaste, totalStokBaru, kodeBarang]
        );
      }
    }

    await client.query("DELETE FROM transaksi_stok WHERE UPPER(id_transaksi) = $1", [idTarget]);
    return {
      success: true,
      idTransaksi: idTarget,
      kodeBarang,
      stokBaru: stokSetelahRollback,
      message: `Transaksi [${idTarget}] (${jenis} ${qty}x ${namaBarang}) dihapus & stok berhasil di-rollback.`
    };
  });
}

async function saveCycleCount(ccData, sessionToken) {
  const permCheck = await h.assertMenuPermission(sessionToken, "cyclecount", "create");
  if (!permCheck.ok) return { success: false, message: permCheck.message };
  if (permCheck.user) {
    const whCheck = h.assertWarehouseAccess(permCheck.user, ccData && ccData.gudang ? ccData.gudang : "Gudang Pusat");
    if (!whCheck.ok) return { success: false, message: whCheck.message };
  }

  const gudang = String(ccData.gudang || "Gudang Pusat").trim();
  const kodeBarang = String(ccData.kodeBarang || "").trim();
  const stokFisik = Number(ccData.stokFisik);
  const applyAdjustment = Boolean(ccData.applyAdjustment);
  const catatan = String(ccData.catatan || "").trim();

  if (!kodeBarang) throw new Error("Pilih barang untuk cycle count.");
  if (isNaN(stokFisik) || stokFisik < 0) throw new Error("Stok fisik harus berupa angka >= 0.");

  return db.withTransaction(async (client) => {
    const bRes = await client.query("SELECT * FROM master_barang WHERE kode_barang = $1 FOR UPDATE", [kodeBarang]);
    if (bRes.rowCount === 0) throw new Error("Barang tidak ditemukan di Master.");
    const b = bRes.rows[0];
    const namaBarang = String(b.nama_barang || "");
    const stokReturn = Number(b.stok_return) || 0;
    const stokWaste = Number(b.stok_waste) || 0;
    const totalStok = Number(b.total_stok) || 0;
    const stokPusat = Math.max(0, totalStok - stokReturn - stokWaste);

    let stokSistem = stokPusat;
    if (gudang === "Gudang Return") stokSistem = stokReturn;
    else if (gudang === "Gudang Waste") stokSistem = stokWaste;

    const selisih = stokFisik - stokSistem;
    let statusPenyesuaian = "Dicatat Saja";
    if (applyAdjustment && selisih !== 0) {
      let nPusat = stokPusat, nRet = stokReturn, nWst = stokWaste;
      if (gudang === "Gudang Return") nRet = stokFisik;
      else if (gudang === "Gudang Waste") nWst = stokFisik;
      else nPusat = stokFisik;

      const totalBaru = Math.max(0, nPusat + nRet + nWst);
      await client.query(
        "UPDATE master_barang SET stok_return = $1, stok_waste = $2, total_stok = $3, updated_at = NOW() WHERE kode_barang = $4",
        [nRet, nWst, totalBaru, kodeBarang]
      );

      const adjYyyymm = h.formatYmdTz(new Date()).slice(0, 6);
      const cntRes = await client.query(
        `INSERT INTO app_counters (counter_key, counter_value) VALUES ($1, 1)
         ON CONFLICT (counter_key) DO UPDATE SET counter_value = app_counters.counter_value + 1
         RETURNING counter_value`,
        ["TRX_ADJ_" + adjYyyymm]
      );
      const idTrx = `ADJ-${adjYyyymm}-${String(cntRes.rows[0].counter_value).padStart(3, "0")}`;
      await client.query(
        `INSERT INTO transaksi_stok
          (id_transaksi, tanggal, jenis_transaksi, kode_barang, nama_barang, gudang_asal, gudang_tujuan, jumlah, keterangan, petugas)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [idTrx, h.formatDateTimeTz(new Date(), "Asia/Jakarta", false), "Penyesuaian", kodeBarang, namaBarang, gudang, gudang, Math.abs(selisih), `Auto-Adjust Opname: ${catatan || (selisih > 0 ? "Surplus" : "Defisit")}`, "System Opname"]
      );
      statusPenyesuaian = "Telah Disesuaikan";
    } else if (selisih === 0) {
      statusPenyesuaian = "Sesuai (Klop)";
    }

    const now = new Date();
    const yyyymm = h.formatYmdTz(now).slice(0, 6);
    const ccCnt = await client.query(
      `INSERT INTO app_counters (counter_key, counter_value) VALUES ($1, 1)
       ON CONFLICT (counter_key) DO UPDATE SET counter_value = app_counters.counter_value + 1
       RETURNING counter_value`,
      ["CC_" + yyyymm]
    );
    const idOpname = `CC-${yyyymm}-${String(ccCnt.rows[0].counter_value).padStart(3, "0")}`;
    await client.query(
      `INSERT INTO cycle_count
        (id_opname, tanggal, gudang, kode_barang, nama_barang, stok_sistem, stok_fisik, selisih, nilai_selisih_rp, status_penyesuaian, catatan)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [idOpname, h.formatDateTimeTz(now, "Asia/Jakarta", false), gudang, kodeBarang, namaBarang, stokSistem, stokFisik, selisih, 0, statusPenyesuaian, catatan]
    );

    return {
      success: true,
      idOpname,
      selisih,
      statusPenyesuaian,
      message: `Cycle Count [${idOpname}] tersimpan (${statusPenyesuaian}). Selisih: ${selisih} unit.`
    };
  });
}

async function updateBarangLokasiRak(kodeBarang, lokasiRak, sessionToken) {
  const permCheck = await h.assertMenuPermission(sessionToken, "master", "update");
  if (!permCheck.ok) return { success: false, message: permCheck.message };

  const kode = String(kodeBarang || "").trim();
  const rak = String(lokasiRak || "").trim();
  if (!kode) return { success: false, message: "Kode barang tidak valid." };

  const res = await db.query(
    "UPDATE master_barang SET lokasi_rak = $1, updated_at = NOW() WHERE UPPER(kode_barang) = UPPER($2) RETURNING kode_barang, nama_barang, lokasi_rak",
    [rak, kode]
  );
  if (res.rowCount === 0) {
    return { success: false, message: `Barang [${kode}] tidak ditemukan.` };
  }
  const row = res.rows[0];
  return {
    success: true,
    kodeBarang: row.kode_barang,
    lokasiRak: row.lokasi_rak,
    message: `Lokasi rak [${row.nama_barang}] diperbarui ke "${row.lokasi_rak || "Belum Diatur"}".`
  };
}

async function updateBarangLeadTime(kodeBarang, leadTimeDays, vendor, sessionToken) {
  const permCheck = await h.assertMenuPermission(sessionToken, "master", "update");
  if (!permCheck.ok) return { success: false, message: permCheck.message };

  const kode = String(kodeBarang || "").trim();
  if (!kode) return { success: false, message: "Kode barang tidak valid." };

  const ltVal = (leadTimeDays !== undefined && leadTimeDays !== null && String(leadTimeDays).trim() !== "")
    ? Math.max(0, Math.min(365, Math.round(Number(leadTimeDays) || 0)))
    : null;
  const vendorVal = (vendor !== undefined && vendor !== null) ? String(vendor).trim() : null;

  await db.query("ALTER TABLE master_barang ADD COLUMN IF NOT EXISTS vendor VARCHAR(160) NOT NULL DEFAULT ''");
  await db.query("ALTER TABLE master_barang ADD COLUMN IF NOT EXISTS lead_time_days INTEGER");

  const res = vendorVal !== null
    ? await db.query(
        "UPDATE master_barang SET lead_time_days = $1, vendor = $2, updated_at = NOW() WHERE UPPER(kode_barang) = UPPER($3) RETURNING kode_barang, nama_barang, vendor, lead_time_days",
        [ltVal, vendorVal, kode]
      )
    : await db.query(
        "UPDATE master_barang SET lead_time_days = $1, updated_at = NOW() WHERE UPPER(kode_barang) = UPPER($2) RETURNING kode_barang, nama_barang, vendor, lead_time_days",
        [ltVal, kode]
      );
  if (res.rowCount === 0) {
    return { success: false, message: `Barang [${kode}] tidak ditemukan.` };
  }
  const row = res.rows[0];
  return {
    success: true,
    kodeBarang: row.kode_barang,
    vendor: String(row.vendor || ""),
    leadTimeDays: (row.lead_time_days !== null && row.lead_time_days !== undefined) ? Number(row.lead_time_days) : null,
    message: `Lead time [${row.nama_barang}] diperbarui ke ${row.lead_time_days !== null ? row.lead_time_days + " hari" : "Default"}.`
  };
}

module.exports = {
  getInitialData,
  saveBarang,
  deleteBarang,
  bulkImportMasterBarang,
  updateBarangLokasiRak,
  updateBarangLeadTime,
  saveTransaksi,
  deleteTransaksi,
  saveCycleCount
};
