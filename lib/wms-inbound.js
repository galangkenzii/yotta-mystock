const db = require("./db");
const h = require("./helpers");

function isPurchasingRole(user) {
  return String(user && user.role || "").trim().toLowerCase() === "purchasing";
}

function isAdminRole(user) {
  return String(user && user.role || "").trim().toLowerCase() === "admin";
}

function canProcessInboundWarehouse(user) {
  const role = String(user && user.role || "").trim().toLowerCase();
  if (role === "purchasing") return false;
  if (role === "admin") return true;
  const perms = (user && user.permissions) || {};
  return Boolean(perms.inbound && (perms.inbound.create || perms.inbound.update));
}

function canImportPurchaseOrder(user) {
  const role = String(user && user.role || "").trim().toLowerCase();
  if (role === "admin" || role === "purchasing") return true;
  const perms = (user && user.permissions) || {};
  return Boolean(perms.inbound && perms.inbound.create);
}

let _inbExtReady = false;
async function ensureInboundExtendedSchema() {
  if (_inbExtReady) return;
  await db.ensureSchemaAndSeed();
  await db.query(`ALTER TABLE inbound_transactions ADD COLUMN IF NOT EXISTS driver_phone VARCHAR(40) NOT NULL DEFAULT ''`);
  await db.query(`ALTER TABLE inbound_transactions ADD COLUMN IF NOT EXISTS vehicle_plate VARCHAR(40) NOT NULL DEFAULT ''`);
  await db.query(`ALTER TABLE inbound_transactions ADD COLUMN IF NOT EXISTS surat_jalan_list JSONB NOT NULL DEFAULT '[]'::jsonb`);
  _inbExtReady = true;
}

function normalizeSuratJalanList(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  }
  return [];
}

async function getInboundDashboardData(sessionToken) {
  const sessionUser = await h.getSessionUserCore(sessionToken);
  if (!sessionUser || !sessionUser.username) {
    return { success: false, authRequired: true, message: "Sesi login tidak valid atau telah berakhir." };
  }
  const perms = sessionUser.permissions || {};
  if (!isAdminRole(sessionUser) && !isPurchasingRole(sessionUser) && (!perms.inbound || !perms.inbound.view)) {
    return { success: false, message: "Anda tidak memiliki izin mengakses halaman Inbound." };
  }

  await ensureInboundExtendedSchema();

  const [poRes, poiRes, inbRes, inbiRes, auditRes] = await Promise.all([
    db.query("SELECT * FROM purchase_orders ORDER BY created_at DESC, po_ref DESC"),
    db.query("SELECT * FROM purchase_order_items ORDER BY id ASC"),
    db.query("SELECT * FROM inbound_transactions ORDER BY created_at DESC, id DESC"),
    db.query("SELECT * FROM inbound_items ORDER BY id ASC"),
    db.query("SELECT * FROM inbound_audit_logs ORDER BY id DESC LIMIT 150")
  ]);

  const itemsByPo = {};
  poiRes.rows.forEach(r => {
    if (!itemsByPo[r.po_ref]) itemsByPo[r.po_ref] = [];
    itemsByPo[r.po_ref].push({
      id: Number(r.id),
      poRef: String(r.po_ref || ""),
      kodeBarang: String(r.kode_barang || ""),
      namaBarang: String(r.nama_barang || ""),
      satuan: String(r.satuan || "Pcs"),
      qtyPo: Number(r.qty_po) || 0,
      qtyReceived: Number(r.qty_received) || 0,
      outstandingQty: Number(r.outstanding_qty) || 0
    });
  });

  const itemsByInbound = {};
  inbiRes.rows.forEach(r => {
    if (!itemsByInbound[r.inbound_doc_no]) itemsByInbound[r.inbound_doc_no] = [];
    itemsByInbound[r.inbound_doc_no].push({
      id: Number(r.id),
      inboundDocNo: String(r.inbound_doc_no || ""),
      poRef: String(r.po_ref || ""),
      kodeBarang: String(r.kode_barang || ""),
      namaBarang: String(r.nama_barang || ""),
      satuan: String(r.satuan || "Pcs"),
      qtyPo: Number(r.qty_po) || 0,
      qtyActual: Number(r.qty_actual) || 0,
      outstandingQty: Number(r.outstanding_qty) || 0,
      outstanding: Number(r.outstanding_qty) || 0
    });
  });

  const inbByPo = {};
  const inboundList = inbRes.rows.map(r => {
    const obj = {
      id: Number(r.id),
      inboundDocNo: String(r.inbound_doc_no || ""),
      poRef: String(r.po_ref || ""),
      poNumber: String(r.po_number || ""),
      supplierName: String(r.supplier_name || "-"),
      poDate: String(r.po_date || ""),
      inboundDate: String(r.inbound_date || ""),
      totalQtyPo: Number(r.total_qty_po) || 0,
      totalQtyReceived: Number(r.total_qty_received) || 0,
      totalQtyActual: Number(r.total_qty_received) || 0,
      outstandingQty: Number(r.outstanding_qty) || 0,
      totalOutstanding: Number(r.outstanding_qty) || 0,
      receiveStatus: String(r.receive_status || "Open"),
      validationStatus: String(r.validation_status || "Pending Validation"),
      driverName: String(r.driver_name || ""),
      driverPhone: String(r.driver_phone || ""),
      vehiclePlate: String(r.vehicle_plate || ""),
      driverSignatureData: String(r.driver_signature_data || ""),
      driverSignedAt: String(r.driver_signed_at || ""),
      receiverName: String(r.receiver_name || ""),
      receiverSignatureData: String(r.receiver_signature_data || ""),
      receiverSignedAt: String(r.receiver_signed_at || ""),
      suratJalanList: normalizeSuratJalanList(r.surat_jalan_list),
      stockApplied: Boolean(r.stock_applied),
      notes: String(r.notes || ""),
      createdBy: String(r.created_by || ""),
      validatedBy: String(r.validated_by || ""),
      validatedAt: String(r.validated_at || ""),
      items: itemsByInbound[r.inbound_doc_no] || []
    };
    inbByPo[r.po_ref] = obj;
    return obj;
  });

  const poList = poRes.rows.map(r => {
    const inb = inbByPo[r.po_ref] || null;
    return {
      poRef: String(r.po_ref || ""),
      poNumber: String(r.po_number || ""),
      poDate: String(r.po_date || ""),
      supplierName: String(r.supplier_name || "-"),
      totalItems: Number(r.total_items) || 0,
      totalQtyPo: Number(r.total_qty_po) || 0,
      totalQtyReceived: inb ? inb.totalQtyReceived : (Number(r.total_qty_received) || 0),
      outstandingQty: inb ? inb.outstandingQty : (Number(r.outstanding_qty) || 0),
      receiveStatus: inb ? inb.receiveStatus : String(r.receive_status || "Open"),
      validationStatus: inb ? inb.validationStatus : "Pending Validation",
      inboundDocNo: inb ? inb.inboundDocNo : "-",
      inboundDate: inb ? inb.inboundDate : "-",
      importedBy: String(r.imported_by || ""),
      createdAt: String(r.created_at || ""),
      items: itemsByPo[r.po_ref] || [],
      inbound: inb
    };
  });

  const summary = {
    totalPo: poList.length,
    openCount: poList.filter(p => p.receiveStatus === "Open").length,
    partialCount: poList.filter(p => p.receiveStatus === "Partial").length,
    completedCount: poList.filter(p => p.receiveStatus === "Completed").length
  };

  const auditLogs = auditRes.rows.map(l => ({
    id: Number(l.id),
    inboundDocNo: String(l.inbound_doc_no || ""),
    poRef: String(l.po_ref || ""),
    action: String(l.action || ""),
    actor: String(l.actor || ""),
    actorRole: String(l.actor_role || ""),
    details: String(l.details || ""),
    timestamp: String(l.timestamp || "")
  }));

  return {
    success: true,
    canImportPo: canImportPurchaseOrder(sessionUser),
    canProcessInbound: canProcessInboundWarehouse(sessionUser),
    isAdmin: isAdminRole(sessionUser),
    summary,
    poList,
    inboundList,
    auditLogs
  };
}

async function importPurchaseOrder(sessionToken, payload = {}) {
  const sessionUser = await h.getSessionUserCore(sessionToken);
  if (!sessionUser || !sessionUser.username) {
    return { success: false, authRequired: true, message: "Sesi login tidak valid." };
  }
  if (!canImportPurchaseOrder(sessionUser)) {
    return { success: false, message: "Hanya Purchasing atau Admin yang dapat mengimpor Purchase Order." };
  }

  const poNumber = String(payload.poNumber || "").trim();
  const poDate = String(payload.poDate || "").trim() || h.formatDateTimeTz(new Date(), "Asia/Makassar", false).slice(0, 10);
  const supplierName = String(payload.supplierName || "").trim();
  const items = Array.isArray(payload.items) ? payload.items : [];

  if (!poNumber) return { success: false, message: "Nomor PO wajib diisi." };
  if (!supplierName) return { success: false, message: "Nama Pemasok wajib diisi." };
  if (items.length === 0) return { success: false, message: "Daftar barang PO kosong." };

  const nowStr = h.formatDateTimeTz(new Date(), "Asia/Makassar", false);

  return db.withTransaction(async (client) => {
    const dupRes = await client.query(
      "SELECT po_ref, po_number FROM purchase_orders WHERE UPPER(po_number) = UPPER($1) LIMIT 1",
      [poNumber]
    );
    if (dupRes.rowCount > 0) {
      return {
        success: false,
        message: `Import ditolak: Nomor PO [${poNumber}] sudah pernah diimpor (${dupRes.rows[0].po_ref}).`
      };
    }

    const mbRes = await client.query("SELECT kode_barang, nama_barang, satuan FROM master_barang");
    const mbByCode = {};
    const mbByName = {};
    mbRes.rows.forEach(b => {
      const k = String(b.kode_barang || "").trim().toUpperCase();
      const n = String(b.nama_barang || "").trim().toLowerCase();
      if (k) mbByCode[k] = b;
      if (n) mbByName[n] = b;
    });

    const unknownItems = [];
    const normalizedItems = [];
    const mergedMap = {};

    for (const raw of items) {
      const kodeRaw = String(raw.kodeBarang || "").trim();
      const namaRaw = String(raw.namaBarang || "").trim();
      const qtyPo = Number(raw.qtyPo) || 0;
      if (!kodeRaw && !namaRaw) continue;
      if (qtyPo <= 0) {
        return { success: false, message: `Kuantitas pesanan untuk [${namaRaw || kodeRaw}] harus lebih dari 0.` };
      }

      const matched = (kodeRaw && mbByCode[kodeRaw.toUpperCase()]) || (namaRaw && mbByName[namaRaw.toLowerCase()]) || null;
      if (!matched) {
        unknownItems.push(`${kodeRaw || "-"} (${namaRaw || "-"})`);
        continue;
      }

      const exactKode = String(matched.kode_barang);
      const exactNama = String(matched.nama_barang);
      const satuan = String(raw.satuan || matched.satuan || "Pcs").trim();

      if (!mergedMap[exactKode]) {
        mergedMap[exactKode] = { kodeBarang: exactKode, namaBarang: exactNama, satuan, qtyPo: 0 };
        normalizedItems.push(mergedMap[exactKode]);
      }
      mergedMap[exactKode].qtyPo += qtyPo;
    }

    if (unknownItems.length > 0) {
      return {
        success: false,
        unknownItems,
        message: `Barang tidak ditemukan di Master Data (${unknownItems.length} item): ${unknownItems.slice(0, 4).join(", ")}${unknownItems.length > 4 ? ", ..." : ""}. Daftarkan ke Master Data terlebih dahulu.`
      };
    }

    if (normalizedItems.length === 0) {
      return { success: false, message: "Tidak ada item barang valid pada file PO." };
    }

    const yyyymm = h.formatYmdTz(new Date(), "Asia/Makassar").slice(0, 6);
    const cntRes = await client.query(
      `INSERT INTO app_counters (counter_key, counter_value) VALUES ($1, 1)
       ON CONFLICT (counter_key) DO UPDATE SET counter_value = app_counters.counter_value + 1
       RETURNING counter_value`,
      ["PO_REF_" + yyyymm]
    );
    const poRef = `REF-PO-${yyyymm}-${String(cntRes.rows[0].counter_value).padStart(3, "0")}`;
    const totalQtyPo = normalizedItems.reduce((s, it) => s + it.qtyPo, 0);

    await client.query(
      `INSERT INTO purchase_orders
        (po_ref, po_number, po_date, supplier_name, total_items, total_qty_po, total_qty_received, outstanding_qty, receive_status, imported_by, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,0,$6,'Open',$7,$8,$8)`,
      [poRef, poNumber, poDate, supplierName, normalizedItems.length, totalQtyPo, sessionUser.username, nowStr]
    );

    for (const it of normalizedItems) {
      await client.query(
        `INSERT INTO purchase_order_items
          (po_ref, kode_barang, nama_barang, satuan, qty_po, qty_received, outstanding_qty)
         VALUES ($1,$2,$3,$4,$5,0,$5)`,
        [poRef, it.kodeBarang, it.namaBarang, it.satuan, it.qtyPo]
      );
    }

    await client.query(
      `INSERT INTO inbound_audit_logs (inbound_doc_no, po_ref, action, actor, actor_role, details, timestamp)
       VALUES ('-', $1, 'IMPORT_PO', $2, $3, $4, $5)`,
      [poRef, sessionUser.username, sessionUser.role, `Import PO [${poNumber}] Pemasok: ${supplierName}, Total Qty PO: ${totalQtyPo}`, nowStr]
    );

    await client.query(`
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
      )
    `);
    await client.query(
      `INSERT INTO wms_notifications
        (event_key, tipe, ref_id, judul, pesan, nama_barang, qty, petugas, waktu_transaksi)
       VALUES ($1,'INBOUND',$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (event_key) DO NOTHING`,
      [
        `PO:${poRef}`,
        poRef,
        `PO Inbound Baru: ${poRef}`,
        `PO [${poNumber}] dari ${supplierName} • ${normalizedItems.length} item (Total ${totalQtyPo}) siap diterima Warehouse.`,
        `${normalizedItems.length} item PO`,
        totalQtyPo,
        sessionUser.namaLengkap || sessionUser.username,
        nowStr
      ]
    );

    return {
      success: true,
      poRef,
      message: `PO [${poNumber}] berhasil diimpor dengan No. Referensi ${poRef}!`
    };
  });
}

async function saveInboundTransaction(sessionToken, payload = {}) {
  const sessionUser = await h.getSessionUserCore(sessionToken);
  if (!sessionUser || !sessionUser.username) {
    return { success: false, authRequired: true, message: "Sesi login tidak valid." };
  }
  if (!canProcessInboundWarehouse(sessionUser)) {
    return { success: false, message: "Akses ditolak: Akun Purchasing atau tanpa izin tidak dapat mengubah penerimaan Inbound." };
  }

  const poRef = String(payload.poRef || "").trim();
  const finalizeValidation = Boolean(payload.finalizeValidation);
  const driverName = String(payload.driverName || "").trim();
  const driverPhone = String(payload.driverPhone || "").trim();
  const vehiclePlate = String(payload.vehiclePlate || "").trim();
  const driverSig = String(payload.driverSignatureData || "").trim();
  const receiverName = String(payload.receiverName || "").trim();
  const receiverSig = String(payload.receiverSignatureData || "").trim();
  const inboundDate = String(payload.inboundDate || "").trim() || h.formatDateTimeTz(new Date(), "Asia/Makassar", false).slice(0, 10);
  const notes = String(payload.notes || "").trim();
  const itemsInput = Array.isArray(payload.items) ? payload.items : [];
  const incomingSjList = Array.isArray(payload.suratJalanList) ? payload.suratJalanList : null;

  if (!poRef) return { success: false, message: "Pilih No. Referensi PO terlebih dahulu." };

  await ensureInboundExtendedSchema();
  const nowStr = h.formatDateTimeTz(new Date(), "Asia/Makassar", false) + " WITA";

  return db.withTransaction(async (client) => {
    const poRes = await client.query("SELECT * FROM purchase_orders WHERE po_ref = $1 FOR UPDATE", [poRef]);
    if (poRes.rowCount === 0) {
      return { success: false, message: `No. Referensi PO [${poRef}] tidak ditemukan.` };
    }
    const po = poRes.rows[0];

    const poiRes = await client.query("SELECT * FROM purchase_order_items WHERE po_ref = $1 ORDER BY id ASC", [poRef]);
    if (poiRes.rowCount === 0) {
      return { success: false, message: "Item PO tidak ditemukan." };
    }

    const existingInbRes = await client.query(
      "SELECT * FROM inbound_transactions WHERE po_ref = $1 FOR UPDATE",
      [poRef]
    );
    const existingInb = existingInbRes.rowCount > 0 ? existingInbRes.rows[0] : null;

    if (existingInb && existingInb.validation_status === "Validated" && existingInb.receive_status === "Completed") {
      return {
        success: false,
        message: `Transaksi Inbound [${existingInb.inbound_doc_no}] sudah selesai penuh (Completed & Validated). Seluruh barang dikunci.`
      };
    }

    const existingItemsRes = existingInb
      ? await client.query("SELECT kode_barang, qty_actual FROM inbound_items WHERE inbound_doc_no = $1", [existingInb.inbound_doc_no])
      : { rows: [] };
    const prevInbMap = {};
    existingItemsRes.rows.forEach(r => {
      prevInbMap[String(r.kode_barang || "").trim().toUpperCase()] = Number(r.qty_actual) || 0;
    });

    const inputMap = {};
    itemsInput.forEach(it => {
      const k = String(it.kodeBarang || "").trim().toUpperCase();
      if (k) inputMap[k] = it;
    });

    let totalQtyPo = 0;
    let totalQtyReceived = 0;
    let totalOutstanding = 0;
    const finalItems = [];
    const deltaItemsForStock = [];

    for (const poi of poiRes.rows) {
      const kode = String(poi.kode_barang || "").trim();
      const kUp = kode.toUpperCase();
      const qtyPo = Number(poi.qty_po) || 0;
      const prevQty = Math.max(Number(poi.qty_received) || 0, prevInbMap[kUp] || 0);
      const remaining = Math.max(0, qtyPo - prevQty);
      const inp = inputMap[kUp];

      let delta = 0;
      let newTotal = prevQty;
      if (inp && inp.qtyReceivedDelta !== undefined && inp.qtyReceivedDelta !== null && String(inp.qtyReceivedDelta).trim() !== "") {
        delta = Number(inp.qtyReceivedDelta);
        if (isNaN(delta) || delta < 0) {
          return { success: false, message: `Terima Baru [${poi.nama_barang}] tidak boleh negatif.` };
        }
        if (delta > remaining) {
          return { success: false, message: `Terima Baru [${poi.nama_barang}] (${delta}) melebihi sisa PO (${remaining}).` };
        }
        newTotal = prevQty + delta;
      } else if (inp && inp.qtyActual !== undefined) {
        const rawAct = Number(inp.qtyActual);
        if (isNaN(rawAct) || rawAct < prevQty) {
          return { success: false, message: `Qty [${poi.nama_barang}] tidak boleh kurang dari jumlah yang sudah diterima sebelumnya (${prevQty}).` };
        }
        if (rawAct > qtyPo) {
          return { success: false, message: `Qty Aktual [${poi.nama_barang}] (${rawAct}) tidak boleh melebihi Qty PO (${qtyPo}).` };
        }
        delta = rawAct - prevQty;
        newTotal = rawAct;
      }

      const outQty = Math.max(0, qtyPo - newTotal);
      totalQtyPo += qtyPo;
      totalQtyReceived += newTotal;
      totalOutstanding += outQty;
      finalItems.push({
        kodeBarang: kode,
        namaBarang: String(poi.nama_barang || ""),
        satuan: String(poi.satuan || "Pcs"),
        qtyPo,
        qtyActual: newTotal,
        outstandingQty: outQty
      });
      if (delta > 0) {
        deltaItemsForStock.push({
          kodeBarang: kode,
          namaBarang: String(poi.nama_barang || ""),
          qtyDelta: delta
        });
      }
    }

    let receiveStatus = "Open";
    if (totalQtyReceived > 0 && totalOutstanding > 0) receiveStatus = "Partial";
    else if (totalQtyReceived > 0 && totalOutstanding === 0) receiveStatus = "Completed";

    if (finalizeValidation) {
      if (totalQtyReceived <= 0) {
        return { success: false, message: "Tidak dapat menyelesaikan Inbound: minimal harus ada 1 barang dengan Qty Aktual > 0." };
      }
      if (!driverName || !driverSig) {
        return { success: false, message: "Tanda tangan digital dan nama Driver wajib dilengkapi sebelum validasi selesai." };
      }
      if (!receiverName || !receiverSig) {
        return { success: false, message: "Tanda tangan digital dan nama Penerima Barang wajib dilengkapi sebelum validasi selesai." };
      }
    }

    let inboundDocNo = existingInb ? existingInb.inbound_doc_no : "";
    if (!inboundDocNo) {
      const yyyymm = h.formatYmdTz(new Date(), "Asia/Makassar").slice(0, 6);
      const cntRes = await client.query(
        `INSERT INTO app_counters (counter_key, counter_value) VALUES ($1, 1)
         ON CONFLICT (counter_key) DO UPDATE SET counter_value = app_counters.counter_value + 1
         RETURNING counter_value`,
        ["INB_DOC_" + yyyymm]
      );
      inboundDocNo = `INB-${yyyymm}-${String(cntRes.rows[0].counter_value).padStart(3, "0")}`;
    }

    const driverSignedAt = driverSig ? (existingInb && existingInb.driver_signature_data === driverSig && existingInb.driver_signed_at ? existingInb.driver_signed_at : nowStr) : "";
    const receiverSignedAt = receiverSig ? (existingInb && existingInb.receiver_signature_data === receiverSig && existingInb.receiver_signed_at ? existingInb.receiver_signed_at : nowStr) : "";
    const validationStatus = finalizeValidation ? "Validated" : "Pending Validation";
    const validatedBy = finalizeValidation ? sessionUser.username : "";
    const validatedAt = finalizeValidation ? nowStr : "";

    const prevSjList = existingInb ? normalizeSuratJalanList(existingInb.surat_jalan_list) : [];
    let finalSjList = prevSjList;
    if (incomingSjList !== null) {
      if (existingInb && incomingSjList.length > 0 && payload.appendSuratJalan) {
        const seenSjIds = new Set(prevSjList.map(s => String(s && s.id || "")));
        const merged = prevSjList.slice();
        incomingSjList.forEach(s => {
          const sid = String(s && s.id || "");
          if (!sid || !seenSjIds.has(sid)) merged.push(s);
        });
        finalSjList = merged;
      } else if (!existingInb) {
        finalSjList = incomingSjList;
      } else if (!payload.appendSuratJalan) {
        finalSjList = incomingSjList;
      }
    }
    const finalDriverPhone = driverPhone || (existingInb ? String(existingInb.driver_phone || "") : "");
    const finalVehiclePlate = vehiclePlate || (existingInb ? String(existingInb.vehicle_plate || "") : "");

    if (!existingInb) {
      await client.query(
        `INSERT INTO inbound_transactions
          (inbound_doc_no, po_ref, po_number, supplier_name, po_date, inbound_date,
           total_qty_po, total_qty_received, outstanding_qty, receive_status, validation_status,
           driver_name, driver_phone, vehicle_plate, driver_signature_data, driver_signed_at,
           receiver_name, receiver_signature_data, receiver_signed_at, surat_jalan_list,
           stock_applied, notes, created_by, validated_by, validated_at, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20::jsonb,FALSE,$21,$22,$23,$24,$25,$25)`,
        [
          inboundDocNo, poRef, po.po_number, po.supplier_name, po.po_date, inboundDate,
          totalQtyPo, totalQtyReceived, totalOutstanding, receiveStatus, validationStatus,
          driverName, finalDriverPhone, finalVehiclePlate, driverSig, driverSignedAt,
          receiverName, receiverSig, receiverSignedAt, JSON.stringify(finalSjList),
          notes, sessionUser.username, validatedBy, validatedAt, nowStr
        ]
      );
    } else {
      await client.query(
        `UPDATE inbound_transactions
         SET inbound_date = $1,
             total_qty_po = $2,
             total_qty_received = $3,
             outstanding_qty = $4,
             receive_status = $5,
             validation_status = $6,
             driver_name = $7,
             driver_phone = $8,
             vehicle_plate = $9,
             driver_signature_data = $10,
             driver_signed_at = $11,
             receiver_name = $12,
             receiver_signature_data = $13,
             receiver_signed_at = $14,
             surat_jalan_list = $15::jsonb,
             notes = $16,
             validated_by = $17,
             validated_at = $18,
             updated_at = $19
         WHERE inbound_doc_no = $20`,
        [
          inboundDate, totalQtyPo, totalQtyReceived, totalOutstanding, receiveStatus, validationStatus,
          driverName, finalDriverPhone, finalVehiclePlate, driverSig, driverSignedAt,
          receiverName, receiverSig, receiverSignedAt, JSON.stringify(finalSjList),
          notes, validatedBy, validatedAt, nowStr, inboundDocNo
        ]
      );
      await client.query("DELETE FROM inbound_items WHERE inbound_doc_no = $1", [inboundDocNo]);
    }

    for (const it of finalItems) {
      await client.query(
        `INSERT INTO inbound_items
          (inbound_doc_no, po_ref, kode_barang, nama_barang, satuan, qty_po, qty_actual, outstanding_qty)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [inboundDocNo, poRef, it.kodeBarang, it.namaBarang, it.satuan, it.qtyPo, it.qtyActual, it.outstandingQty]
      );
      await client.query(
        `UPDATE purchase_order_items
         SET qty_received = $1, outstanding_qty = $2
         WHERE po_ref = $3 AND kode_barang = $4`,
        [it.qtyActual, it.outstandingQty, poRef, it.kodeBarang]
      );
    }

    await client.query(
      `UPDATE purchase_orders
       SET total_qty_received = $1, outstanding_qty = $2, receive_status = $3, updated_at = $4
       WHERE po_ref = $5`,
      [totalQtyReceived, totalOutstanding, receiveStatus, nowStr, poRef]
    );

    // Tambah stok secara idempoten (hanya selisih baru jika sebelumnya sudah stock_applied)
    let stockAppliedNow = false;
    if (finalizeValidation) {
      if (!existingInb || !existingInb.stock_applied) {
        for (const it of finalItems) {
          if (it.qtyActual <= 0) continue;
          await h.saveTransaksiCore(client, {
            jenisTransaksi: "Masuk",
            kodeBarang: it.kodeBarang,
            gudangAsal: "-",
            gudangTujuan: "Gudang Pusat",
            jumlah: it.qtyActual,
            keterangan: `Inbound ${inboundDocNo} | Ref: ${poRef} (PO: ${po.po_number}) | Pemasok: ${po.supplier_name}`,
            petugas: sessionUser.namaLengkap || sessionUser.username
          });
        }
        await client.query("UPDATE inbound_transactions SET stock_applied = TRUE WHERE inbound_doc_no = $1", [inboundDocNo]);
        stockAppliedNow = true;
      } else if (deltaItemsForStock.length > 0) {
        for (const dIt of deltaItemsForStock) {
          await h.saveTransaksiCore(client, {
            jenisTransaksi: "Masuk",
            kodeBarang: dIt.kodeBarang,
            gudangAsal: "-",
            gudangTujuan: "Gudang Pusat",
            jumlah: dIt.qtyDelta,
            keterangan: `Inbound Lanjutan ${inboundDocNo} | Ref: ${poRef} (PO: ${po.po_number}) | Pemasok: ${po.supplier_name}`,
            petugas: sessionUser.namaLengkap || sessionUser.username
          });
        }
        stockAppliedNow = true;
      }
    }

    await client.query(
      `INSERT INTO inbound_audit_logs (inbound_doc_no, po_ref, action, actor, actor_role, details, timestamp)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [
        inboundDocNo,
        poRef,
        finalizeValidation ? "VALIDATE_INBOUND" : "SAVE_DRAFT_INBOUND",
        sessionUser.username,
        sessionUser.role,
        `Status: ${receiveStatus} (${validationStatus}) | Qty Aktual: ${totalQtyReceived}/${totalQtyPo} | Outstanding: ${totalOutstanding}${stockAppliedNow ? " | Stok Gudang Pusat ditambahkan" : ""}`,
        nowStr
      ]
    );

    return {
      success: true,
      inboundDocNo,
      poRef,
      receiveStatus,
      validationStatus,
      message: finalizeValidation
        ? `Inbound [${inboundDocNo}] berhasil divalidasi (${receiveStatus}) & stok Gudang Pusat ditambahkan!`
        : `Draft Inbound [${inboundDocNo}] tersimpan (${receiveStatus} - Pending Validation).`
    };
  });
}

async function correctInboundSignature(sessionToken, payload = {}) {
  const sessionUser = await h.getSessionUserCore(sessionToken);
  if (!sessionUser || !sessionUser.username) {
    return { success: false, authRequired: true, message: "Sesi login tidak valid." };
  }
  if (!isAdminRole(sessionUser)) {
    return { success: false, message: "Hanya Administrator yang dapat melakukan koreksi tanda tangan pada transaksi selesai." };
  }
  const inboundDocNo = String(payload.inboundDocNo || "").trim();
  const reason = String(payload.reason || "").trim();
  const driverName = String(payload.driverName || "").trim();
  const driverSig = String(payload.driverSignatureData || "").trim();
  const receiverName = String(payload.receiverName || "").trim();
  const receiverSig = String(payload.receiverSignatureData || "").trim();

  if (!inboundDocNo) return { success: false, message: "Nomor dokumen Inbound tidak valid." };
  if (!reason) return { success: false, message: "Alasan koreksi tanda tangan wajib diisi untuk audit." };
  if (!driverName || !driverSig || !receiverName || !receiverSig) {
    return { success: false, message: "Kedua tanda tangan dan nama wajib diisi lengkap." };
  }

  const nowStr = h.formatDateTimeTz(new Date(), "Asia/Makassar", false) + " WITA";
  return db.withTransaction(async (client) => {
    const res = await client.query("SELECT * FROM inbound_transactions WHERE inbound_doc_no = $1 FOR UPDATE", [inboundDocNo]);
    if (res.rowCount === 0) return { success: false, message: "Transaksi Inbound tidak ditemukan." };
    const row = res.rows[0];

    await client.query(
      `UPDATE inbound_transactions
       SET driver_name = $1, driver_signature_data = $2, driver_signed_at = $3,
           receiver_name = $4, receiver_signature_data = $5, receiver_signed_at = $3,
           updated_at = $3
       WHERE inbound_doc_no = $6`,
      [driverName, driverSig, nowStr, receiverName, receiverSig, inboundDocNo]
    );
    await client.query(
      `INSERT INTO inbound_audit_logs (inbound_doc_no, po_ref, action, actor, actor_role, details, timestamp)
       VALUES ($1,$2,'CORRECT_SIGNATURE',$3,$4,$5,$6)`,
      [inboundDocNo, row.po_ref, sessionUser.username, sessionUser.role, `Koreksi tanda tangan oleh Admin. Alasan: ${reason}`, nowStr]
    );
    return { success: true, message: `Koreksi tanda tangan [${inboundDocNo}] berhasil disimpan & dicatat di audit log.` };
  });
}

async function addInboundSuratJalan(sessionToken, payload = {}) {
  const sessionUser = await h.getSessionUserCore(sessionToken);
  if (!sessionUser || !sessionUser.username) {
    return { success: false, authRequired: true, message: "Sesi login tidak valid." };
  }
  if (!canProcessInboundWarehouse(sessionUser)) {
    return { success: false, message: "Akses ditolak: Anda tidak memiliki izin menambah Surat Jalan." };
  }
  const inboundDocNo = String(payload.inboundDocNo || "").trim();
  const poRef = String(payload.poRef || "").trim();
  const noSuratJalan = String(payload.noSuratJalan || "").trim();
  const tanggal = String(payload.tanggal || "").trim() || h.formatDateTimeTz(new Date(), "Asia/Makassar", false).slice(0, 10);
  const fotoData = String(payload.fotoData || "").trim();

  if (!inboundDocNo && !poRef) return { success: false, message: "Dokumen Inbound tidak valid." };
  if (!noSuratJalan) return { success: false, message: "Nomor Surat Jalan wajib diisi." };

  await ensureInboundExtendedSchema();
  const nowStr = h.formatDateTimeTz(new Date(), "Asia/Makassar", false) + " WITA";

  return db.withTransaction(async (client) => {
    const res = inboundDocNo
      ? await client.query("SELECT * FROM inbound_transactions WHERE inbound_doc_no = $1 FOR UPDATE", [inboundDocNo])
      : await client.query("SELECT * FROM inbound_transactions WHERE po_ref = $1 FOR UPDATE", [poRef]);
    if (res.rowCount === 0) {
      return { success: false, message: "Dokumen penerimaan Inbound belum dibuat. Simpan penerimaan terlebih dahulu." };
    }
    const row = res.rows[0];
    const sjList = normalizeSuratJalanList(row.surat_jalan_list);
    const newEntry = {
      id: "SJ-" + Date.now() + "-" + Math.floor(Math.random() * 1000),
      noSuratJalan,
      tanggal,
      fotoData,
      uploadedBy: sessionUser.namaLengkap || sessionUser.username,
      uploadedAt: nowStr
    };
    sjList.push(newEntry);

    await client.query(
      "UPDATE inbound_transactions SET surat_jalan_list = $1::jsonb, updated_at = $2 WHERE inbound_doc_no = $3",
      [JSON.stringify(sjList), nowStr, row.inbound_doc_no]
    );
    await client.query(
      `INSERT INTO inbound_audit_logs (inbound_doc_no, po_ref, action, actor, actor_role, details, timestamp)
       VALUES ($1,$2,'ADD_SURAT_JALAN',$3,$4,$5,$6)`,
      [row.inbound_doc_no, row.po_ref, sessionUser.username, sessionUser.role, `Menambah Surat Jalan: ${noSuratJalan}${fotoData ? " (dengan foto)" : ""}`, nowStr]
    );
    return {
      success: true,
      inboundDocNo: row.inbound_doc_no,
      poRef: row.po_ref,
      suratJalanList: sjList,
      message: `Surat Jalan [${noSuratJalan}] berhasil ditambahkan.`
    };
  });
}

async function deleteInboundSuratJalan(sessionToken, payload = {}) {
  const sessionUser = await h.getSessionUserCore(sessionToken);
  if (!sessionUser || !sessionUser.username) {
    return { success: false, authRequired: true, message: "Sesi login tidak valid." };
  }
  if (!canProcessInboundWarehouse(sessionUser)) {
    return { success: false, message: "Akses ditolak: Anda tidak memiliki izin menghapus Surat Jalan." };
  }
  const inboundDocNo = String(payload.inboundDocNo || "").trim();
  const poRef = String(payload.poRef || "").trim();
  const sjId = String(payload.sjId || "").trim();
  if (!sjId) return { success: false, message: "ID Surat Jalan tidak valid." };

  await ensureInboundExtendedSchema();
  const nowStr = h.formatDateTimeTz(new Date(), "Asia/Makassar", false) + " WITA";

  return db.withTransaction(async (client) => {
    const res = inboundDocNo
      ? await client.query("SELECT * FROM inbound_transactions WHERE inbound_doc_no = $1 FOR UPDATE", [inboundDocNo])
      : await client.query("SELECT * FROM inbound_transactions WHERE po_ref = $1 FOR UPDATE", [poRef]);
    if (res.rowCount === 0) return { success: false, message: "Dokumen Inbound tidak ditemukan." };
    const row = res.rows[0];
    const sjList = normalizeSuratJalanList(row.surat_jalan_list);
    const target = sjList.find(s => String(s && s.id || "") === sjId);
    if (!target) return { success: false, message: "Surat Jalan tidak ditemukan." };
    const nextList = sjList.filter(s => String(s && s.id || "") !== sjId);

    await client.query(
      "UPDATE inbound_transactions SET surat_jalan_list = $1::jsonb, updated_at = $2 WHERE inbound_doc_no = $3",
      [JSON.stringify(nextList), nowStr, row.inbound_doc_no]
    );
    await client.query(
      `INSERT INTO inbound_audit_logs (inbound_doc_no, po_ref, action, actor, actor_role, details, timestamp)
       VALUES ($1,$2,'DELETE_SURAT_JALAN',$3,$4,$5,$6)`,
      [row.inbound_doc_no, row.po_ref, sessionUser.username, sessionUser.role, `Menghapus Surat Jalan: ${target.noSuratJalan || sjId}`, nowStr]
    );
    return {
      success: true,
      inboundDocNo: row.inbound_doc_no,
      poRef: row.po_ref,
      suratJalanList: nextList,
      message: `Surat Jalan [${target.noSuratJalan || sjId}] berhasil dihapus.`
    };
  });
}

module.exports = {
  getInboundDashboardData,
  importPurchaseOrder,
  saveInboundTransaction,
  addInboundSuratJalan,
  deleteInboundSuratJalan,
  correctInboundSignature
};
