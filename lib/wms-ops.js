const db = require("./db");
const h = require("./helpers");
const wmap = require("./wms-map");

async function getPickingListData(sessionToken) {
  const sessionUser = await h.getSessionUserCore(sessionToken);
  if (!sessionUser || !sessionUser.username) {
    return {
      success: false,
      authRequired: true,
      message: "Sesi login tidak valid atau telah berakhir. Silakan login terlebih dahulu."
    };
  }
  await db.ensureSchemaAndSeed();

  const [sjRes, pickRes, logRes, detRes] = await Promise.all([
    db.query("SELECT no_transfer_request, no_surat_jalan FROM surat_jalan"),
    db.query("SELECT * FROM picking_list ORDER BY created_at DESC"),
    db.query("SELECT * FROM log_aktivitas_gudang ORDER BY created_seq DESC LIMIT 300"),
    db.query("SELECT * FROM detail_picking_list ORDER BY id ASC")
  ]);

  const sjMap = {};
  sjRes.rows.forEach(r => {
    const tr = String(r.no_transfer_request || "").trim().toUpperCase();
    const sj = String(r.no_surat_jalan || "").trim();
    if (tr && sj && !sjMap[tr]) sjMap[tr] = sj;
  });

  const pickingList = pickRes.rows.map(r => {
    const trKey = String(r.no_transfer_request || "").trim().toUpperCase();
    return {
      noTransferRequest: String(r.no_transfer_request || ""),
      noSuratJalan: sjMap[trKey] || "",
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

  return { success: true, pickingList, detailPickingList, logAktivitasList };
}

async function getNameToBarangMap(client) {
  const res = await client.query("SELECT * FROM master_barang");
  const map = {};
  res.rows.forEach(r => {
    const kode = String(r.kode_barang || "").trim();
    const nama = String(r.nama_barang || "").trim();
    const stokReturn = Number(r.stok_return) || 0;
    const stokWaste = Number(r.stok_waste) || 0;
    const totalStok = Number(r.total_stok) || 0;
    const readyStock = Math.max(0, totalStok - stokReturn - stokWaste);
    if (nama) map[nama.toLowerCase()] = { kode, nama, readyStock, picBarang: String(r.pic_barang || "") };
  });
  return map;
}

async function saveImportPickingList(header, items) {
  const noTR = String(header.noTransferRequest || "").trim();
  if (!noTR) throw new Error("No Transfer Request wajib diisi.");
  if (!Array.isArray(items) || items.length === 0) throw new Error("Daftar item produk kosong.");

  return db.withTransaction(async (client) => {
    const dup = await client.query("SELECT no_transfer_request FROM picking_list WHERE UPPER(no_transfer_request) = UPPER($1)", [noTR]);
    if (dup.rowCount > 0) throw new Error(`No Transfer Request [${noTR}] sudah pernah diimport sebelumnya!`);

    const nameMap = await getNameToBarangMap(client);
    const nowStr = h.formatDateTimeTz(new Date(), "Asia/Jakarta", true);

    await client.query(
      `INSERT INTO picking_list
        (no_transfer_request, tanggal, project, origin_branch, destination_branch, additional_info,
         total_produk, progress_persen, status_picking, pic_picking, created_at, updated_at,
         fulfillment_persen, total_shortage, pic_packing, waktu_picking, waktu_packing, pic_checker, waktu_checker, lokasi_gudang, status_potong_stok)
       VALUES ($1,$2,$3,$4,$5,$6,$7,0,'Pending',$8,$9,$9,0,0,'-','-','-','-','-',$10,'BELUM_DIPOTONG')`,
      [noTR, header.tanggal || "-", header.project || "-", header.originBranch || "-", header.destinationBranch || "-",
       header.additionalInfo || "-", items.length, header.picPicking || "-", nowStr, header.originBranch || "Gudang Pusat"]
    );

    for (const itm of items) {
      const nama = String(itm.namaBarang || "").trim();
      const info = nameMap[nama.toLowerCase()] || {};
      const kode = itm.kodeBarang || info.kode || "";
      const satuan = String(itm.satuan || "Pcs").trim();
      const qtyMinta = Number(itm.qtyPermintaan) || 0;
      await client.query(
        `INSERT INTO detail_picking_list
          (no_transfer_request, kode_barang, nama_barang, satuan, qty_permintaan, qty_disiapkan, progress_persen, status_item)
         VALUES ($1,$2,$3,$4,$5,0,0,'Pending')`,
        [noTR, kode, nama, satuan, qtyMinta]
      );
    }

    return { success: true, noTransferRequest: noTR, totalProduk: items.length, message: `Picking List [${noTR}] (${items.length} produk) berhasil disimpan!` };
  });
}

async function saveImportPickingListV3(header, items) {
  const noTR = String(header.noTransferRequest || "").trim();
  if (!noTR) throw new Error("No Transfer Request wajib diisi.");
  if (!Array.isArray(items) || items.length === 0) throw new Error("Daftar item produk kosong.");

  return db.withTransaction(async (client) => {
    const dup = await client.query("SELECT no_transfer_request FROM picking_list WHERE UPPER(no_transfer_request) = UPPER($1)", [noTR]);
    if (dup.rowCount > 0) throw new Error(`No Transfer Request [${noTR}] sudah pernah diimport sebelumnya!`);

    const nameMap = await getNameToBarangMap(client);
    const nowStr = h.formatDateTimeTz(new Date(), "Asia/Jakarta", true);

    await client.query(
      `INSERT INTO picking_list
        (no_transfer_request, tanggal, project, origin_branch, destination_branch, additional_info,
         total_produk, progress_persen, status_picking, pic_picking, created_at, updated_at,
         fulfillment_persen, total_shortage, pic_packing, waktu_picking, waktu_packing, pic_checker, waktu_checker, lokasi_gudang, status_potong_stok)
       VALUES ($1,$2,$3,$4,$5,$6,$7,0,'Pending',$8,$9,$9,0,0,'-','-','-','-','-',$10,'BELUM_DIPOTONG')`,
      [noTR, header.tanggal || "-", header.project || "-", header.originBranch || "-", header.destinationBranch || "-",
       header.additionalInfo || "-", items.length, header.picPicking || "-", nowStr, header.originBranch || "Gudang Pusat"]
    );

    let totalShortageAll = 0;
    for (const itm of items) {
      const nama = String(itm.namaBarang || "").trim();
      const info = nameMap[nama.toLowerCase()] || {};
      const kode = itm.kodeBarang || info.kode || "";
      const satuan = String(itm.satuan || "Pcs").trim();
      const qtyMinta = Number(itm.qtyPermintaan) || 0;
      const readyStock = info.readyStock || 0;
      const qtyMaks = Math.min(qtyMinta, readyStock);
      const shortage = Math.max(0, qtyMinta - qtyMaks);
      totalShortageAll += shortage;
      const fulfillPct = qtyMinta > 0 ? Math.round((qtyMaks / qtyMinta) * 100) : 100;
      const statusAwal = readyStock <= 0 ? "Stok Kosong" : "Pending";

      await client.query(
        `INSERT INTO detail_picking_list
          (no_transfer_request, kode_barang, nama_barang, satuan, qty_permintaan, qty_disiapkan, progress_persen, status_item, ready_stock, qty_maksimal, shortage, fulfillment_persen)
         VALUES ($1,$2,$3,$4,$5,0,0,$6,$7,$8,$9,$10)`,
        [noTR, kode, nama, satuan, qtyMinta, statusAwal, readyStock, qtyMaks, shortage, fulfillPct]
      );
    }

    await client.query("UPDATE picking_list SET total_shortage = $1 WHERE no_transfer_request = $2", [totalShortageAll, noTR]);
    return {
      success: true,
      noTransferRequest: noTR,
      totalProduk: items.length,
      totalShortage: totalShortageAll,
      message: `Picking List [${noTR}] berhasil diimpor dengan validasi stok (Total Shortage: ${totalShortageAll} unit).`
    };
  });
}

async function saveImportExcelOrders(orderRows, importedBy, sessionToken) {
  const permCheck = await h.assertMenuPermission(sessionToken, "picking", "create");
  if (!permCheck.ok) return { success: false, message: permCheck.message };
  if (!Array.isArray(orderRows) || orderRows.length === 0) {
    return { success: false, message: "Data pesanan Excel kosong." };
  }

  return db.withTransaction(async (client) => {
    const existingRes = await client.query("SELECT no_transfer_request FROM picking_list");
    const existingTRs = new Set(existingRes.rows.map(r => String(r.no_transfer_request || "").trim().toUpperCase()));
    const nameMap = await getNameToBarangMap(client);

    const groupedOrders = {};
    let skippedDup = 0;
    orderRows.forEach(row => {
      const noTR = String(row.transactionNumber || row.noTransferRequest || "").trim();
      if (!noTR) return;
      const trUpper = noTR.toUpperCase();
      if (existingTRs.has(trUpper)) { skippedDup++; return; }
      if (!groupedOrders[trUpper]) {
        groupedOrders[trUpper] = {
          noTR,
          trxDate: String(row.transactionDate || row.tanggal || "-").trim(),
          reqDate: String(row.requiredDate || row.project || "-").trim(),
          origin: String(row.origin || row.originBranch || "Gudang Pusat").trim(),
          destination: String(row.destination || row.destinationBranch || "-").trim(),
          items: []
        };
      }
      groupedOrders[trUpper].items.push({
        namaBarang: String(row.productName || row.namaBarang || "").trim(),
        satuan: String(row.unit || row.satuan || "Pcs").trim(),
        qty: Number(row.qty !== undefined ? row.qty : row.qtyPermintaan) || 0
      });
    });

    const trKeys = Object.keys(groupedOrders);
    if (trKeys.length === 0) {
      return {
        success: false,
        message: skippedDup > 0 ? "Semua nomor transaksi pada file Excel sudah pernah diimpor." : "Tidak ada data transaksi valid."
      };
    }

    const nowStr = h.formatDateTimeTz(new Date(), "Asia/Jakarta", true);
    let importedCount = 0;
    let totalItemsImported = 0;
    let skippedUnregisteredCount = 0;
    const unregisteredSamples = [];

    for (const trKey of trKeys) {
      const order = groupedOrders[trKey];
      let validItemCountTR = 0;
      let totalShortageTR = 0;

      for (const itm of order.items) {
        const masterInfo = nameMap[itm.namaBarang.toLowerCase()];
        if (!masterInfo || !masterInfo.kode) {
          skippedUnregisteredCount++;
          if (itm.namaBarang && !unregisteredSamples.includes(itm.namaBarang)) unregisteredSamples.push(itm.namaBarang);
          continue;
        }
        const readyStock = masterInfo.readyStock || 0;
        const qtyMinta = Math.max(0, itm.qty);
        const qtyMaks = Math.min(qtyMinta, readyStock);
        const shortage = Math.max(0, qtyMinta - qtyMaks);
        const fulfill = qtyMinta > 0 ? Math.round((qtyMaks / qtyMinta) * 100) : 100;
        totalShortageTR += shortage;
        validItemCountTR++;
        totalItemsImported++;

        await client.query(
          `INSERT INTO detail_picking_list
            (no_transfer_request, kode_barang, nama_barang, satuan, qty_permintaan, qty_disiapkan, progress_persen, status_item, ready_stock, qty_maksimal, shortage, fulfillment_persen)
           VALUES ($1,$2,$3,$4,$5,0,0,'Pending',$6,$7,$8,$9)`,
          [order.noTR, masterInfo.kode, masterInfo.nama || itm.namaBarang, itm.satuan, qtyMinta, readyStock, qtyMaks, shortage, fulfill]
        );
      }

      if (validItemCountTR === 0) continue;

      await client.query(
        `INSERT INTO picking_list
          (no_transfer_request, tanggal, project, origin_branch, destination_branch, additional_info,
           total_produk, progress_persen, status_picking, pic_picking, created_at, updated_at,
           fulfillment_persen, total_shortage, pic_packing, waktu_picking, waktu_packing, pic_checker, waktu_checker, lokasi_gudang, status_potong_stok)
         VALUES ($1,$2,$3,$4,$5,$6,$7,0,'Picking',$8,$9,$9,0,$10,'-','-','-','-','-',$11,'BELUM_DIPOTONG')`,
        [order.noTR, order.trxDate, order.reqDate, order.origin, order.destination, `Import Excel (${validItemCountTR} SKU)`,
         validItemCountTR, importedBy || "Admin", nowStr, totalShortageTR, order.origin || "Gudang Pusat"]
      );

      await h.appendLogAktivitas(client, {
        noTransaksi: order.noTR,
        tahap: "Admin Input",
        aksi: "Order Masuk ke Daftar Picking",
        petugas: importedBy || "Admin",
        lokasiGudang: order.origin || "Gudang Pusat",
        statusSebelumnya: "-",
        statusBaru: "Picking",
        catatan: `Tujuan: ${order.destination || "-"} (${validItemCountTR} item valid)`
      });
      importedCount++;
    }

    if (totalItemsImported === 0) {
      return { success: false, message: "Tidak ada produk yang terdaftar di Master Data Barang untuk diproses ke Picking." };
    }

    let skipMsg = skippedUnregisteredCount > 0 ? ` (${skippedUnregisteredCount} baris produk belum terdaftar di Master Data dikecualikan)` : "";
    if (skippedDup > 0) skipMsg += ` (${skippedDup} baris TR duplikat dilewati)`;

    return {
      success: true,
      importedCount,
      totalItems: totalItemsImported,
      skippedUnregisteredCount,
      unregisteredSamples: unregisteredSamples.slice(0, 10),
      message: `Berhasil mengimpor ${importedCount} No. Transaksi (${totalItemsImported} SKU valid) ke Daftar Picking!${skipMsg}`
    };
  });
}

async function updatePickingProgress(noTransferRequest, itemsUpdate, picPicking) {
  const noTR = String(noTransferRequest || "").trim();
  if (!noTR) throw new Error("No Transfer Request tidak valid.");

  return db.withTransaction(async (client) => {
    const updateMap = {};
    (itemsUpdate || []).forEach(u => {
      updateMap[String(u.namaBarang || "").trim().toLowerCase()] = Math.max(0, Number(u.qtyDisiapkan) || 0);
    });

    const detRes = await client.query("SELECT * FROM detail_picking_list WHERE UPPER(no_transfer_request) = UPPER($1) FOR UPDATE", [noTR]);
    let sumMinta = 0, sumSiap = 0;

    for (const d of detRes.rows) {
      const nama = String(d.nama_barang || "").trim().toLowerCase();
      const qtyMinta = Number(d.qty_permintaan) || 0;
      let qtySiap = updateMap.hasOwnProperty(nama) ? updateMap[nama] : (Number(d.qty_disiapkan) || 0);
      qtySiap = Math.min(qtySiap, qtyMinta);
      const pct = qtyMinta > 0 ? Math.min(100, Math.round((qtySiap / qtyMinta) * 100)) : 100;
      let st = "Pending";
      if (qtySiap >= qtyMinta && qtyMinta > 0) st = "Completed";
      else if (qtySiap > 0) st = "Partial";

      await client.query(
        "UPDATE detail_picking_list SET qty_disiapkan = $1, progress_persen = $2, status_item = $3 WHERE id = $4",
        [qtySiap, pct, st, d.id]
      );
      sumMinta += qtyMinta;
      sumSiap += qtySiap;
    }

    const totalPct = sumMinta > 0 ? Math.min(100, Math.round((sumSiap / sumMinta) * 100)) : 0;
    let statusHeader = "Pending";
    if (totalPct >= 100 && sumMinta > 0) statusHeader = "Completed";
    else if (sumSiap > 0) statusHeader = "In Progress";

    const nowStr = h.formatDateTimeTz(new Date(), "Asia/Jakarta", true);
    await client.query(
      "UPDATE picking_list SET progress_persen = $1, status_picking = $2, pic_picking = $3, updated_at = $4 WHERE UPPER(no_transfer_request) = UPPER($5)",
      [totalPct, statusHeader, picPicking || "-", nowStr, noTR]
    );
    await wmap.syncAutoEmployeeActivityTx(client, {
      noTransferRequest: noTR,
      employeeId: picPicking || "-",
      activityStatus: "Aktif Picking",
      processedItems: (itemsUpdate || []).map(u => ({ kodeBarang: u.kodeBarang || "", namaBarang: u.namaBarang || "", qty: Number(u.qtyDisiapkan) || 0 }))
    });

    return { success: true, noTransferRequest: noTR, progressPersen: totalPct, statusPicking: statusHeader, message: `Progress Picking [${noTR}] tersimpan (${totalPct}% - ${statusHeader}).` };
  });
}

async function updatePickingProgressV3(noTransferRequest, itemsUpdate, picPicking) {
  const noTR = String(noTransferRequest || "").trim();
  if (!noTR) throw new Error("No Transfer Request tidak valid.");

  return db.withTransaction(async (client) => {
    const updateMap = {};
    (itemsUpdate || []).forEach(u => {
      updateMap[String(u.namaBarang || "").trim().toLowerCase()] = Math.max(0, Number(u.qtyDisiapkan) || 0);
    });

    const detRes = await client.query("SELECT * FROM detail_picking_list WHERE UPPER(no_transfer_request) = UPPER($1) FOR UPDATE", [noTR]);
    const nameMap = await getNameToBarangMap(client);
    let sumMinta = 0, sumSiap = 0, sumMaks = 0, sumShortage = 0;

    for (const d of detRes.rows) {
      const nama = String(d.nama_barang || "").trim();
      const nKey = nama.toLowerCase();
      const qtyMinta = Number(d.qty_permintaan) || 0;
      const readyStock = nameMap[nKey] ? nameMap[nKey].readyStock : (Number(d.ready_stock) || 0);
      const qtyMaks = Math.min(qtyMinta, readyStock);
      const shortage = Math.max(0, qtyMinta - qtyMaks);
      const fulfillPct = qtyMinta > 0 ? Math.round((qtyMaks / qtyMinta) * 100) : 100;

      let qtySiap = updateMap.hasOwnProperty(nKey) ? updateMap[nKey] : (Number(d.qty_disiapkan) || 0);
      if (qtySiap > qtyMaks) throw new Error(`Keamanan Picking: Qty Disiapkan [${nama}] (${qtySiap}) melebihi stok siap (${qtyMaks})!`);

      const pct = qtyMinta > 0 ? Math.min(100, Math.round((qtySiap / qtyMinta) * 100)) : 100;
      let st = "Pending";
      if (readyStock <= 0 && qtySiap === 0) st = "Stok Kosong";
      else if (qtySiap >= qtyMinta && qtyMinta > 0) st = "Completed";
      else if (qtySiap >= qtyMaks && qtyMaks > 0 && shortage > 0) st = "Partial (Max Stok)";
      else if (qtySiap > 0) st = "Partial";

      await client.query(
        `UPDATE detail_picking_list
         SET qty_disiapkan = $1, progress_persen = $2, status_item = $3, ready_stock = $4, qty_maksimal = $5, shortage = $6, fulfillment_persen = $7
         WHERE id = $8`,
        [qtySiap, pct, st, readyStock, qtyMaks, shortage, fulfillPct, d.id]
      );
      sumMinta += qtyMinta;
      sumSiap += qtySiap;
      sumMaks += qtyMaks;
      sumShortage += shortage;
    }

    const totalPct = sumMinta > 0 ? Math.min(100, Math.round((sumSiap / sumMinta) * 100)) : 0;
    const totalFulfill = sumMinta > 0 ? Math.min(100, Math.round((sumMaks / sumMinta) * 100)) : 100;
    let statusHeader = "Pending";
    if (sumSiap >= sumMinta && sumMinta > 0) statusHeader = "Completed";
    else if (sumSiap >= sumMaks && sumMaks > 0 && sumShortage > 0) statusHeader = "Partial (Ready)";
    else if (sumSiap > 0) statusHeader = "In Progress";

    const nowStr = h.formatDateTimeTz(new Date(), "Asia/Jakarta", true);
    await client.query(
      `UPDATE picking_list
       SET progress_persen = $1, status_picking = $2, pic_picking = $3, updated_at = $4, fulfillment_persen = $5, total_shortage = $6
       WHERE UPPER(no_transfer_request) = UPPER($7)`,
      [totalPct, statusHeader, picPicking || "-", nowStr, totalFulfill, sumShortage, noTR]
    );
    await wmap.syncAutoEmployeeActivityTx(client, {
      noTransferRequest: noTR,
      employeeId: picPicking || "-",
      activityStatus: "Aktif Picking",
      processedItems: (itemsUpdate || []).map(u => ({ kodeBarang: u.kodeBarang || "", namaBarang: u.namaBarang || "", qty: Number(u.qtyDisiapkan) || 0 }))
    });

    return { success: true, noTransferRequest: noTR, progressPersen: totalPct, fulfillmentPersen: totalFulfill, totalShortage: sumShortage, statusPicking: statusHeader, message: `Progress Picking [${noTR}] tersimpan aman (${totalPct}% - ${statusHeader}).` };
  });
}

async function getPickingWorkspaceData(noTransferRequest) {
  const noTR = String(noTransferRequest || "").trim();
  const res = await db.query("SELECT * FROM detail_picking_list WHERE UPPER(no_transfer_request) = UPPER($1) ORDER BY id ASC", [noTR]);
  const items = res.rows.map(r => ({
    kodeBarang: r.kode_barang || "",
    namaBarang: r.nama_barang || "",
    satuan: r.satuan || "Pcs",
    qtyPermintaan: Number(r.qty_permintaan) || 0,
    qtyDisiapkan: Number(r.qty_disiapkan) || 0,
    progressPersen: Number(r.progress_persen) || 0,
    statusItem: r.status_item || "Pending",
    readyStock: Number(r.ready_stock) || 0,
    qtyMaksimal: Number(r.qty_maksimal) || 0,
    shortage: Number(r.shortage) || 0,
    fulfillment: Number(r.fulfillment_persen) || 0
  }));
  return { success: true, noTransferRequest: noTR, items };
}

async function saveBatchPickingProgress(batchItems, trNumbers, picPicking, moveToPacking, sessionToken) {
  const permCheck = await h.assertMenuPermission(sessionToken, "picking", "update");
  if (!permCheck.ok) return { success: false, message: permCheck.message };
  if (!Array.isArray(batchItems) || !Array.isArray(trNumbers) || trNumbers.length === 0) {
    return { success: false, message: "Data Picking Gabungan tidak valid." };
  }

  return db.withTransaction(async (client) => {
    const trSet = new Set(trNumbers.map(t => String(t || "").trim().toUpperCase()));
    const remainingMap = {};
    batchItems.forEach(item => {
      const k = String(item.namaBarang || "").trim().toLowerCase() + "||" + String(item.satuan || "").trim().toLowerCase();
      remainingMap[k] = Math.max(0, Number(item.totalPicked) || 0);
    });

    const detRes = await client.query("SELECT * FROM detail_picking_list ORDER BY id ASC FOR UPDATE");
    const trStats = {};
    const trAllocatedItems = {};
    for (const d of detRes.rows) {
      const tr = String(d.no_transfer_request || "").trim().toUpperCase();
      if (!trSet.has(tr)) continue;
      if (!trStats[tr]) trStats[tr] = { minta: 0, siap: 0, shortage: 0 };
      if (!trAllocatedItems[tr]) trAllocatedItems[tr] = [];

      const key = String(d.nama_barang || "").trim().toLowerCase() + "||" + String(d.satuan || "").trim().toLowerCase();
      const qtyMinta = Number(d.qty_permintaan) || 0;
      const availPicked = remainingMap.hasOwnProperty(key) ? remainingMap[key] : (Number(d.qty_disiapkan) || 0);
      const allocated = Math.min(qtyMinta, availPicked);
      if (remainingMap.hasOwnProperty(key)) remainingMap[key] = Math.max(0, availPicked - allocated);

      const shortage = Math.max(0, qtyMinta - allocated);
      const pct = qtyMinta > 0 ? Math.round((allocated / qtyMinta) * 100) : 100;
      const stItem = allocated === 0 ? "Shortage (Kosong)" : (shortage > 0 ? "Partial (Ready)" : "Ready (Picked)");

      await client.query(
        "UPDATE detail_picking_list SET qty_disiapkan = $1, progress_persen = $2, status_item = $3, shortage = $4 WHERE id = $5",
        [allocated, pct, stItem, shortage, d.id]
      );
      trStats[tr].minta += qtyMinta;
      trStats[tr].siap += allocated;
      trStats[tr].shortage += shortage;
      if (allocated > 0) {
        trAllocatedItems[tr].push({
          kodeBarang: d.kode_barang || "",
          namaBarang: d.nama_barang || "",
          qty: allocated
        });
      }
    }

    const nowStr = h.formatDateTimeTz(new Date(), "Asia/Jakarta", true);
    const picVal = String(picPicking || "").trim() || "Tim Gudang";
    const pickRes = await client.query("SELECT * FROM picking_list FOR UPDATE");
    let updatedTRs = 0;

    for (const p of pickRes.rows) {
      const tr = String(p.no_transfer_request || "").trim().toUpperCase();
      if (!trSet.has(tr)) continue;
      const st = trStats[tr] || { minta: 0, siap: 0, shortage: 0 };
      const oldStatus = String(p.status_picking || "Picking");
      const newStatus = moveToPacking ? "Packing" : oldStatus;
      const pct = st.minta > 0 ? Math.min(100, Math.round((st.siap / st.minta) * 100)) : 0;

      await client.query(
        `UPDATE picking_list
         SET progress_persen = $1, status_picking = $2, pic_picking = $3, updated_at = $4, waktu_picking = $4, total_shortage = $5
         WHERE no_transfer_request = $6`,
        [pct, newStatus, picVal, nowStr, st.shortage, p.no_transfer_request]
      );

      await h.appendLogAktivitas(client, {
        noTransaksi: p.no_transfer_request,
        tahap: moveToPacking ? "Picking \u2192 Packing" : "Picking (Simpan)",
        aksi: moveToPacking ? "Selesai Picking & Teruskan ke Packing" : "Simpan Progress Picking Gabungan",
        petugas: picVal,
        lokasiGudang: String(p.lokasi_gudang || p.origin_branch || "Gudang Pusat"),
        statusSebelumnya: oldStatus,
        statusBaru: newStatus,
        catatan: `Minta: ${st.minta} | Ready: ${st.siap} | Shortage: ${st.shortage} (${trNumbers.length} TR digabung)`
      });
      await wmap.syncAutoEmployeeActivityTx(client, {
        noTransferRequest: p.no_transfer_request,
        employeeId: picVal,
        activityStatus: moveToPacking ? "Aktif Packing" : "Aktif Picking",
        processedItems: trAllocatedItems[tr] || []
      });
      updatedTRs++;
    }

    if (moveToPacking) {
      await client.query(
        "DELETE FROM employee_live_activities WHERE UPPER(no_transfer_request) = 'ALL'"
      );
    }

    return {
      success: true,
      updatedTRs,
      message: moveToPacking
        ? `Picking ${updatedTRs} TR selesai! Hanya barang dengan Qty Picking > 0 yang diteruskan ke Packing.`
        : `Progress Picking untuk ${updatedTRs} TR berhasil disimpan.`
    };
  });
}

async function savePackingProgress(noTR, packedItems, picPacking, finalizeToChecker, sessionToken) {
  const trTarget = String(noTR || "").trim().toUpperCase();
  if (!trTarget) return { success: false, message: "No TR tidak valid." };

  return db.withTransaction(async (client) => {
    let sessionUser = null;
    if (sessionToken) sessionUser = await h.getSessionUserCore(sessionToken);
    const isAdmin = !sessionUser || String(sessionUser.role || "").toLowerCase() === "admin";
    if (sessionUser && !isAdmin) {
      const perms = sessionUser.permissions || {};
      if (perms.picking && !perms.picking.update) {
        return { success: false, message: "Akses ditolak: Anda tidak memiliki izin Edit pada Operasional Gudang." };
      }
    }
    const actorPicName = sessionUser
      ? (sessionUser.namaPicBarang && sessionUser.namaPicBarang !== "-" ? sessionUser.namaPicBarang : sessionUser.namaLengkap)
      : String(picPacking || "").trim();

    const bRes = await client.query("SELECT kode_barang, nama_barang, pic_barang FROM master_barang");
    const picByKode = {}, picByNama = {};
    bRes.rows.forEach(r => {
      const p = String(r.pic_barang || "").trim();
      if (r.kode_barang) picByKode[String(r.kode_barang).trim().toUpperCase()] = p;
      if (r.nama_barang) picByNama[String(r.nama_barang).trim().toLowerCase()] = p;
    });

    const packedByName = {}, packedByKode = {};
    (packedItems || []).forEach(itm => {
      const qVal = Number(itm.qtyDikemas !== undefined ? itm.qtyDikemas : (itm.qtyDisiapkan !== undefined ? itm.qtyDisiapkan : itm.qty)) || 0;
      const nKey = String(itm.namaBarang || "").trim().toLowerCase();
      const kKey = String(itm.kodeBarang || "").trim().toUpperCase();
      if (nKey) packedByName[nKey] = Math.max(0, qVal);
      if (kKey) packedByKode[kKey] = Math.max(0, qVal);
    });

    const detRes = await client.query("SELECT * FROM detail_picking_list WHERE UPPER(no_transfer_request) = $1 FOR UPDATE", [trTarget]);
    let sumMinta = 0, sumSiap = 0, sumShortage = 0, sumDikemas = 0;
    let totalPackedItems = 0, lockedSkipped = 0;

    for (const d of detRes.rows) {
      const kode = String(d.kode_barang || "").trim();
      const nama = String(d.nama_barang || "").trim();
      const nKey = nama.toLowerCase();
      const kKey = kode.toUpperCase();
      const qtyMinta = Number(d.qty_permintaan) || 0;
      const qtySiap = Number(d.qty_disiapkan) || 0;
      const shortage = Math.max(0, qtyMinta - qtySiap);

      sumMinta += qtyMinta;
      sumSiap += qtySiap;
      sumShortage += shortage;

      if (qtySiap <= 0) {
        await client.query("UPDATE detail_picking_list SET qty_dikemas = 0 WHERE id = $1", [d.id]);
        continue;
      }

      const skuPic = (kKey && picByKode[kKey]) ? picByKode[kKey] : (picByNama[nKey] || "");
      const hasIncoming = packedByName.hasOwnProperty(nKey) || (kKey && packedByKode.hasOwnProperty(kKey));
      const canEditSku = isAdmin || (skuPic && actorPicName && skuPic.toLowerCase() === actorPicName.toLowerCase());

      let qtyDikemas = d.qty_dikemas !== null && d.qty_dikemas !== undefined ? Number(d.qty_dikemas) : 0;
      if (hasIncoming) {
        if (canEditSku) {
          const reqVal = packedByName.hasOwnProperty(nKey) ? packedByName[nKey] : packedByKode[kKey];
          qtyDikemas = Math.max(0, Math.min(qtySiap, qtyMinta, reqVal));
          await client.query("UPDATE detail_picking_list SET qty_dikemas = $1 WHERE id = $2", [qtyDikemas, d.id]);
        } else {
          lockedSkipped++;
        }
      }

      if (qtyDikemas > 0) totalPackedItems++;
      sumDikemas += qtyDikemas;
    }

    const nowStr = h.formatDateTimeTz(new Date(), "Asia/Jakarta", true);
    const picVal = actorPicName || String(picPacking || "").trim() || "Tim Packing";
    const pickRes = await client.query("SELECT * FROM picking_list WHERE UPPER(no_transfer_request) = $1 FOR UPDATE", [trTarget]);
    let oldStatus = "Packing", originBranch = "Gudang Pusat";
    if (pickRes.rowCount > 0) {
      oldStatus = String(pickRes.rows[0].status_picking || "Packing");
      originBranch = String(pickRes.rows[0].lokasi_gudang || pickRes.rows[0].origin_branch || "Gudang Pusat");
      const newStatus = finalizeToChecker ? "Checker" : oldStatus;
      await client.query(
        "UPDATE picking_list SET status_picking = $1, pic_packing = $2, waktu_packing = $3, updated_at = $3 WHERE no_transfer_request = $4",
        [newStatus, picVal, nowStr, pickRes.rows[0].no_transfer_request]
      );
    }

    await h.appendLogAktivitas(client, {
      noTransaksi: noTR,
      tahap: finalizeToChecker ? "Packing \u2192 Checker" : "Packing (Simpan PIC)",
      aksi: finalizeToChecker ? "Selesai Packing & Kirim ke Checker" : "Simpan Progress Packing PIC",
      petugas: picVal,
      lokasiGudang: originBranch,
      statusSebelumnya: oldStatus,
      statusBaru: finalizeToChecker ? "Checker" : oldStatus,
      catatan: `Minta: ${sumMinta} | Ready: ${sumSiap} | Shortage: ${sumShortage} | Masuk Packing: ${sumDikemas} (${totalPackedItems} SKU)`
    });
    await wmap.syncAutoEmployeeActivityTx(client, {
      noTransferRequest: noTR,
      employeeId: picVal,
      activityStatus: finalizeToChecker ? "Aktif Checker" : "Aktif Packing",
      processedItems: (packedItems || []).map(p => ({ kodeBarang: p.kodeBarang || "", namaBarang: p.namaBarang || "", qty: Number(p.qtyDikemas) || 0 }))
    });

    return {
      success: true,
      noTransferRequest: noTR,
      lockedSkipped,
      message: finalizeToChecker
        ? `Packing [${noTR}] selesai! ${totalPackedItems} SKU (${sumDikemas} pcs) diteruskan ke Checker.`
        : `Packing PIC [${picVal}] untuk [${noTR}] tersimpan (${sumDikemas} pcs).`
    };
  });
}

async function generateSuratJalan(suratJalanData, sessionToken) {
  const permCheck = await h.assertMenuPermission(sessionToken, "picking", "update");
  if (!permCheck.ok) return { success: false, message: permCheck.message };

  const noTR = String(suratJalanData.noTransferRequest || "").trim();
  if (!noTR) return { success: false, message: "No Transfer Request tidak valid." };
  const trTarget = noTR.toUpperCase();

  return db.withTransaction(async (client) => {
    // ANTI-DOUBLE-DEDUCTION GUARD (3 LAPIS ATOMIK DI POSTGRESQL DENGAN FOR UPDATE)
    const pickRes = await client.query("SELECT * FROM picking_list WHERE UPPER(no_transfer_request) = $1 FOR UPDATE", [trTarget]);
    let pickingOrigin = suratJalanData.origin || "Gudang Pusat";
    let pickingDest = suratJalanData.destination || "-";
    let currentPickingStatus = "";
    let currentStatusPotong = "";
    let exactNoTR = noTR;

    if (pickRes.rowCount > 0) {
      const p = pickRes.rows[0];
      exactNoTR = p.no_transfer_request;
      currentPickingStatus = String(p.status_picking || "").trim();
      currentStatusPotong = String(p.status_potong_stok || "").trim().toUpperCase();
      pickingOrigin = String(p.lokasi_gudang || p.origin_branch || pickingOrigin);
      pickingDest = String(p.destination_branch || pickingDest);
    }

    const sjCheck = await client.query("SELECT no_surat_jalan FROM surat_jalan WHERE UPPER(no_transfer_request) = $1 FOR UPDATE", [trTarget]);
    const existingSJNo = sjCheck.rowCount > 0 ? String(sjCheck.rows[0].no_surat_jalan || "").trim() : "";

    const propKey = "SJ_DEDUCTED_" + trTarget;
    const propRes = await client.query("SELECT counter_value FROM app_counters WHERE counter_key = $1 FOR UPDATE", [propKey]);
    const propDeducted = propRes.rowCount > 0 && propRes.rows[0].counter_value > 0;

    if (currentStatusPotong === "SUDAH_DIPOTONG" || propDeducted || currentPickingStatus === "Finish" || existingSJNo) {
      return {
        success: false,
        alreadyDeducted: true,
        alreadyFinished: true,
        statusPotongStok: "SUDAH_DIPOTONG",
        noSuratJalan: existingSJNo,
        message: "Stok untuk order [" + noTR + "] sudah dipotong sebelumnya" + (existingSJNo ? " (" + existingSJNo + ")" : "") + ". Pengurangan stok tidak boleh dilakukan dua kali."
      };
    }

    const tz = String(suratJalanData.clientTimezone || "").trim() || "Asia/Jakarta";
    const now = new Date();
    const rawClientYmd = String(suratJalanData.clientDateYmd || "").trim();
    const ymd = /^\d{8}$/.test(rawClientYmd) ? rawClientYmd : h.formatYmdTz(now, tz);
    const kodeGudang = h.resolveKodeGudangSJ(pickingOrigin);
    const sjPrefix = `SJ-${kodeGudang}-${ymd}-`;

    // Counter permanen atomik per tanggal & kode gudang
    const sjExistPrefix = await client.query("SELECT no_surat_jalan FROM surat_jalan WHERE no_surat_jalan LIKE $1", [sjPrefix + "%"]);
    let maxExistingSeq = 0;
    sjExistPrefix.rows.forEach(r => {
      const m = String(r.no_surat_jalan || "").match(/(\d+)$/);
      if (m) {
        const val = parseInt(m[1], 10);
        if (val > maxExistingSeq) maxExistingSeq = val;
      }
    });

    const cntKey = "SJ_COUNTER_" + kodeGudang + "_" + ymd;
    const cntRow = await client.query("SELECT counter_value FROM app_counters WHERE counter_key = $1 FOR UPDATE", [cntKey]);
    const prevSeq = cntRow.rowCount > 0 ? Number(cntRow.rows[0].counter_value) : 0;
    const nextSeq = Math.max(prevSeq, maxExistingSeq) + 1;
    await client.query(
      `INSERT INTO app_counters (counter_key, counter_value) VALUES ($1, $2)
       ON CONFLICT (counter_key) DO UPDATE SET counter_value = EXCLUDED.counter_value`,
      [cntKey, nextSeq]
    );

    const noSJ = sjPrefix + String(nextSeq).padStart(3, "0");
    const nowStr = h.formatDateTimeTz(now, tz, true);
    const localDateDash = `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;

    const lolosByName = {}, lolosByKode = {};
    (suratJalanData.items || []).forEach(itm => {
      const qVal = Number(itm.qtyLolosChecker !== undefined ? itm.qtyLolosChecker : (itm.qtyDisiapkan !== undefined ? itm.qtyDisiapkan : itm.qty)) || 0;
      const nKey = String(itm.namaBarang || "").trim().toLowerCase();
      const kKey = String(itm.kodeBarang || "").trim().toUpperCase();
      if (nKey) lolosByName[nKey] = Math.max(0, qVal);
      if (kKey) lolosByKode[kKey] = Math.max(0, qVal);
    });

    const detRes = await client.query("SELECT * FROM detail_picking_list WHERE UPPER(no_transfer_request) = $1 FOR UPDATE", [trTarget]);
    let sumMinta = 0, sumSiap = 0, sumShortage = 0, sumDikemas = 0, sumLolos = 0;
    const itemsToDeduct = [];
    const detailUpdates = [];

    for (const d of detRes.rows) {
      const kode = String(d.kode_barang || "").trim();
      const nama = String(d.nama_barang || "").trim();
      const nKey = nama.toLowerCase();
      const kKey = kode.toUpperCase();
      const qtyMinta = Number(d.qty_permintaan) || 0;
      const qtySiap = Number(d.qty_disiapkan) || 0;
      const qtyDikemas = d.qty_dikemas !== null && d.qty_dikemas !== undefined ? (Number(d.qty_dikemas) || 0) : qtySiap;
      const shortage = Math.max(0, qtyMinta - qtySiap);

      let qtyLolos = 0;
      if (qtyDikemas > 0) {
        if (lolosByName.hasOwnProperty(nKey)) qtyLolos = lolosByName[nKey];
        else if (kKey && lolosByKode.hasOwnProperty(kKey)) qtyLolos = lolosByKode[kKey];
        else qtyLolos = qtyDikemas;
        qtyLolos = Math.max(0, Math.min(qtyDikemas, qtyLolos));
      }

      detailUpdates.push({ id: d.id, qtyLolos });
      sumMinta += qtyMinta;
      sumSiap += qtySiap;
      sumShortage += shortage;
      sumDikemas += qtyDikemas;
      sumLolos += qtyLolos;
      if (kode && qtyLolos > 0) itemsToDeduct.push({ kodeBarang: kode, namaBarang: nama, qtyKirim: qtyLolos });
    }

    const totalQtyKirim = sumLolos;
    const checkerPic = String(suratJalanData.checkerName || "").trim() || "Checker";

    // Pre-validasi stok atomik untuk seluruh item
    if (itemsToDeduct.length > 0) {
      const reqPerKode = {};
      itemsToDeduct.forEach(itm => { reqPerKode[itm.kodeBarang] = (reqPerKode[itm.kodeBarang] || 0) + itm.qtyKirim; });
      const bRes = await client.query("SELECT * FROM master_barang WHERE kode_barang = ANY($1::varchar[]) FOR UPDATE", [Object.keys(reqPerKode)]);
      const stockMap = {};
      bRes.rows.forEach(r => {
        const sRet = Number(r.stok_return) || 0;
        const sWst = Number(r.stok_waste) || 0;
        const sTot = Number(r.total_stok) || 0;
        stockMap[r.kode_barang] = {
          nama: String(r.nama_barang || r.kode_barang),
          pusat: Math.max(0, sTot - sRet - sWst),
          ret: sRet,
          wst: sWst
        };
      });

      const validationErrors = [];
      Object.keys(reqPerKode).forEach(kode => {
        const need = reqPerKode[kode];
        const info = stockMap[kode];
        if (!info) { validationErrors.push(`Barang [${kode}] tidak ditemukan`); return; }
        const avail = pickingOrigin === "Gudang Return" ? info.ret : (pickingOrigin === "Gudang Waste" ? info.wst : info.pusat);
        if (avail < need) validationErrors.push(`${info.nama} (tersedia ${avail}, butuh ${need})`);
      });
      if (validationErrors.length > 0) {
        return {
          success: false,
          statusPotongStok: "BELUM_DIPOTONG",
          message: "Pemotongan stok dibatalkan agar tidak terjadi pengurangan parsial: " + validationErrors.slice(0, 3).join("; ")
        };
      }
    }

    for (const upd of detailUpdates) {
      await client.query("UPDATE detail_picking_list SET qty_lolos_checker = $1 WHERE id = $2", [upd.qtyLolos, upd.id]);
    }

    let trxSuccess = 0, totalStokSebelum = 0, totalStokSesudah = 0;
    const stokSnapshots = [];
    for (const itm of itemsToDeduct) {
      const resTrx = await h.saveTransaksiCore(client, {
        jenisTransaksi: "Keluar",
        kodeBarang: itm.kodeBarang,
        gudangAsal: pickingOrigin,
        gudangTujuan: pickingDest,
        jumlah: itm.qtyKirim,
        keterangan: "Surat Jalan " + noSJ + " (TR: " + exactNoTR + ")",
        petugas: checkerPic
      });
      trxSuccess++;
      totalStokSebelum += Number(resTrx.totalStokSebelum) || 0;
      totalStokSesudah += Number(resTrx.totalStokSesudah) || 0;
      stokSnapshots.push(`${itm.namaBarang}: ${resTrx.totalStokSebelum}->${resTrx.totalStokSesudah}`);
    }

    await client.query(
      `INSERT INTO app_counters (counter_key, counter_value) VALUES ($1, 1)
       ON CONFLICT (counter_key) DO UPDATE SET counter_value = 1`,
      [propKey]
    );

    await client.query(
      `INSERT INTO surat_jalan
        (no_surat_jalan, no_transfer_request, tanggal_kirim, origin_branch, destination_branch, pic_checker, driver_name, receiver_name, total_qty, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [noSJ, exactNoTR, suratJalanData.tanggalKirim || localDateDash, pickingOrigin, pickingDest, checkerPic, suratJalanData.driverName || "-", suratJalanData.receiverName || "-", totalQtyKirim, nowStr]
    );

    if (pickRes.rowCount > 0) {
      await client.query(
        `UPDATE picking_list
         SET status_picking = 'Finish', pic_picking = $1, pic_checker = $1, waktu_checker = $2, updated_at = $2, status_potong_stok = 'SUDAH_DIPOTONG'
         WHERE no_transfer_request = $3`,
        [checkerPic, nowStr, exactNoTR]
      );
    }

    const stokRingkas = stokSnapshots.length > 0
      ? ` | Stok: ${totalStokSebelum} -> ${totalStokSesudah} [${stokSnapshots.slice(0, 4).join("; ")}${stokSnapshots.length > 4 ? "; ..." : ""}]`
      : " | Stok: Tidak ada pengurangan";

    await h.appendLogAktivitas(client, {
      noTransaksi: exactNoTR,
      tahap: (currentPickingStatus || "Checker") + " \u2192 Finish",
      aksi: "Konfirmasi Checker & Surat Jalan " + noSJ,
      petugas: checkerPic,
      lokasiGudang: pickingOrigin,
      statusSebelumnya: currentPickingStatus || "Checker",
      statusBaru: "Finish",
      catatan: `Tujuan: ${pickingDest} | Minta: ${sumMinta} | Picking: ${sumSiap} | Shortage: ${sumShortage} | Packing: ${sumDikemas} | Lolos Checker: ${sumLolos}${stokRingkas} | SJ: ${noSJ}`
    });
    await wmap.syncAutoEmployeeActivityTx(client, {
      noTransferRequest: exactNoTR,
      employeeId: checkerPic,
      activityStatus: "Selesai",
      processedItems: itemsToDeduct.map(it => ({ kodeBarang: it.kodeBarang || "", namaBarang: it.namaBarang || "", qty: Number(it.qty) || 0 }))
    });

    return {
      success: true,
      statusPotongStok: "SUDAH_DIPOTONG",
      message: `Konfirmasi Checker selesai! Surat Jalan [${noSJ}] disimpan & stok dikurangi 1x (${trxSuccess} item, total ${totalQtyKirim} unit).`,
      noSuratJalan: noSJ,
      noTransferRequest: exactNoTR,
      totalQty: totalQtyKirim,
      trxSuccess
    };
  });
}

async function deletePickingList(noTransferRequest, sessionToken) {
  const permCheck = await h.assertMenuPermission(sessionToken, "picking", "delete");
  if (!permCheck.ok) return { success: false, message: permCheck.message };

  const noTR = String(noTransferRequest || "").trim();
  await db.withTransaction(async (client) => {
    await client.query("DELETE FROM detail_picking_list WHERE UPPER(no_transfer_request) = UPPER($1)", [noTR]);
    await client.query("DELETE FROM picking_list WHERE UPPER(no_transfer_request) = UPPER($1)", [noTR]);
    await client.query("DELETE FROM employee_live_activities WHERE UPPER(no_transfer_request) = UPPER($1)", [noTR]);
  });
  return { success: true, message: `Picking List [${noTR}] berhasil dihapus.` };
}

async function deleteMultiplePickingLists(trNumbers, sessionToken) {
  const permCheck = await h.assertMenuPermission(sessionToken, "picking", "delete");
  if (!permCheck.ok) return { success: false, message: permCheck.message };
  if (!Array.isArray(trNumbers) || trNumbers.length === 0) {
    return { success: false, message: "Tidak ada nomor transaksi yang dipilih untuk dihapus." };
  }
  const cleanTrs = trNumbers.map(t => String(t || "").trim().toUpperCase()).filter(Boolean);
  if (cleanTrs.length === 0) return { success: false, message: "Daftar nomor transaksi tidak valid." };

  let deletedHeaderCount = 0, deletedDetailCount = 0;
  await db.withTransaction(async (client) => {
    const dRes = await client.query("DELETE FROM detail_picking_list WHERE UPPER(no_transfer_request) = ANY($1::text[])", [cleanTrs]);
    const hRes = await client.query("DELETE FROM picking_list WHERE UPPER(no_transfer_request) = ANY($1::text[])", [cleanTrs]);
    await client.query("DELETE FROM employee_live_activities WHERE UPPER(no_transfer_request) = ANY($1::text[])", [cleanTrs]);
    deletedDetailCount = dRes.rowCount || 0;
    deletedHeaderCount = hRes.rowCount || 0;
  });

  return {
    success: true,
    deletedCount: deletedHeaderCount,
    deletedDetails: deletedDetailCount,
    message: `Berhasil menghapus ${deletedHeaderCount} transaksi beserta ${deletedDetailCount} item produk terkait.`
  };
}

async function updateOrderStatusFlow(noTR, newStatus, pic, note) {
  const tr = String(noTR || "").trim();
  const nextStatus = String(newStatus || "").trim();
  const picName = String(pic || "").trim() || "Petugas";
  const catatan = String(note || "").trim();
  if (!tr) return { success: false, message: "No Transaksi tidak valid." };
  const allowed = ["Picking", "Packing", "Checker", "Finish"];
  if (!allowed.includes(nextStatus)) {
    return { success: false, message: `Status [${nextStatus}] tidak valid.` };
  }
  const nowStr = h.formatDateTimeTz(new Date(), "Asia/Makassar", false);

  return db.withTransaction(async (client) => {
    const res = await client.query(
      "SELECT no_transfer_request, status_picking, lokasi_gudang FROM picking_list WHERE UPPER(no_transfer_request) = UPPER($1) FOR UPDATE",
      [tr]
    );
    if (res.rowCount === 0) {
      return { success: false, message: `Order [${tr}] tidak ditemukan.` };
    }
    const row = res.rows[0];
    const oldStatus = String(row.status_picking || "Picking");

    if (nextStatus === "Packing") {
      await client.query(
        `UPDATE picking_list
         SET status_picking = 'Packing',
             pic_packing = CASE WHEN pic_packing = '-' OR pic_packing = '' THEN $1 ELSE pic_packing END,
             updated_at = $2
         WHERE UPPER(no_transfer_request) = UPPER($3)`,
        [picName, nowStr, row.no_transfer_request]
      );
    } else if (nextStatus === "Checker") {
      await client.query(
        `UPDATE picking_list
         SET status_picking = 'Checker',
             pic_checker = $1,
             waktu_checker = $2,
             updated_at = $2
         WHERE UPPER(no_transfer_request) = UPPER($3)`,
        [picName, nowStr, row.no_transfer_request]
      );
    } else {
      await client.query(
        `UPDATE picking_list
         SET status_picking = $1, updated_at = $2
         WHERE UPPER(no_transfer_request) = UPPER($3)`,
        [nextStatus, nowStr, row.no_transfer_request]
      );
    }

    await client.query(
      `INSERT INTO log_aktivitas_gudang
        (id_log, timestamp, no_transaksi, tahap, aksi, petugas, lokasi_gudang, status_lama, status_baru, catatan)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        "LOG-" + Date.now() + "-" + Math.floor(Math.random() * 1000),
        nowStr,
        row.no_transfer_request,
        nextStatus,
        "UPDATE_STATUS_FLOW",
        picName,
        String(row.lokasi_gudang || "Gudang Pusat"),
        oldStatus,
        nextStatus,
        catatan || `Perubahan status ${oldStatus} -> ${nextStatus}`
      ]
    );

    return {
      success: true,
      noTransferRequest: row.no_transfer_request,
      statusLama: oldStatus,
      statusBaru: nextStatus,
      message: `Status [${row.no_transfer_request}] diubah ke ${nextStatus}.`
    };
  });
}

module.exports = {
  getPickingListData,
  saveImportPickingList,
  saveImportPickingListV3,
  saveImportExcelOrders,
  updatePickingProgress,
  updatePickingProgressV3,
  getPickingWorkspaceData,
  saveBatchPickingProgress,
  savePackingProgress,
  updateOrderStatusFlow,
  generateSuratJalan,
  deletePickingList,
  deleteMultiplePickingLists
};
