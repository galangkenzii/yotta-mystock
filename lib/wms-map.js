const db = require("./db");
const h = require("./helpers");

const HEARTBEAT_ONLINE_WINDOW_MS = 3 * 60 * 1000; // 3 menit tanpa heartbeat = Offline

function isAdminOrSupervisor(user) {
  const role = String(user && user.role || "").trim().toLowerCase();
  return role === "admin" || role === "supervisor" || role === "spv";
}

/**
 * Dipanggil otomatis dari wms-ops.js saat karyawan memproses barang di Picking, Packing, Checker, atau Outbound/Finish.
 * Tidak pernah dipanggil saat login.
 */
async function syncAutoEmployeeActivityTx(client, opts) {
  const noTR = String(opts.noTransferRequest || "").trim();
  if (!noTR) return;

  const actorRaw = String(opts.employeeId || "").trim();
  if (!actorRaw || actorRaw === "-" || actorRaw.toLowerCase() === "system") return;

  const activityStatus = String(opts.activityStatus || "Aktif Picking").trim();
  const processedItems = Array.isArray(opts.processedItems) ? opts.processedItems : [];
  const nowStr = h.formatDateTimeTz(new Date(), "Asia/Jakarta", false);

  // 1. Resolve karyawan dari master_user (mendukung username, nama lengkap, nama PIC, atau nama depan)
  const uRes = await client.query(
    `SELECT username, nama_lengkap FROM master_user
     WHERE LOWER(username) = LOWER($1)
        OR LOWER(nama_lengkap) = LOWER($1)
        OR LOWER(nama_pic_barang) = LOWER($1)
        OR LOWER(nama_lengkap) LIKE LOWER($1 || ' %')
     ORDER BY CASE WHEN LOWER(username) = LOWER($1) THEN 0 WHEN LOWER(nama_lengkap) = LOWER($1) THEN 1 ELSE 2 END
     LIMIT 1`,
    [actorRaw]
  );
  const employeeId = uRes.rowCount > 0 ? String(uRes.rows[0].username) : actorRaw;
  const employeeName = uRes.rowCount > 0 ? String(uRes.rows[0].nama_lengkap || employeeId) : actorRaw;

  // 2. Ambil outlet tujuan dari picking_list (atau 'Picking Gabungan' jika noTR = 'All')
  const isBatchAll = noTR.toUpperCase() === "ALL";
  const pRes = isBatchAll
    ? { rowCount: 0, rows: [] }
    : await client.query(
        "SELECT no_transfer_request, destination_branch FROM picking_list WHERE UPPER(no_transfer_request) = UPPER($1) LIMIT 1",
        [noTR]
      );
  const exactTR = isBatchAll ? "All" : (pRes.rowCount > 0 ? String(pRes.rows[0].no_transfer_request) : noTR);
  const outletName = isBatchAll ? "Picking Gabungan (Semua Outlet)" : (pRes.rowCount > 0 ? String(pRes.rows[0].destination_branch || "-") : "-");

  // 3. Ambil referensi lokasi_rak dari Master Inventory (master_barang) - JANGAN mengarang lokasi
  const mbRes = await client.query("SELECT kode_barang, nama_barang, lokasi_rak FROM master_barang");
  const rackByCode = {};
  const rackByName = {};
  mbRes.rows.forEach(r => {
    const k = String(r.kode_barang || "").trim().toUpperCase();
    const n = String(r.nama_barang || "").trim().toLowerCase();
    const rak = String(r.lokasi_rak || "").trim();
    if (k) rackByCode[k] = { kode: r.kode_barang, nama: r.nama_barang, rak };
    if (n) rackByName[n] = { kode: r.kode_barang, nama: r.nama_barang, rak };
  });

  const enrichedItems = processedItems
    .filter(it => it && (opts.includeZeroQtyItem || Number(it.qty) > 0 || activityStatus !== "Aktif Picking"))
    .map(it => {
      const k = String(it.kodeBarang || "").trim().toUpperCase();
      const n = String(it.namaBarang || "").trim().toLowerCase();
      const mb = (k && rackByCode[k]) || (n && rackByName[n]) || null;
      return {
        kodeBarang: (mb && mb.kode) || String(it.kodeBarang || ""),
        namaBarang: (mb && mb.nama) || String(it.namaBarang || ""),
        lokasiRak: mb ? mb.rak : "",
        qty: Number(it.qty) || 0
      };
    });

  const firstItem = enrichedItems[0] || null;
  const lastItem = enrichedItems[enrichedItems.length - 1] || firstItem;
  const totalProcessedQty = enrichedItems.reduce((s, it) => s + it.qty, 0);

  // 4. Cek aktivitas karyawan pada order ini
  const exRes = await client.query(
    "SELECT * FROM employee_live_activities WHERE LOWER(employee_id) = LOWER($1) AND UPPER(no_transfer_request) = UPPER($2) LIMIT 1",
    [employeeId, exactTR]
  );

  const isDone = activityStatus === "Selesai";
  const currentKode = lastItem ? lastItem.kodeBarang : (exRes.rowCount > 0 ? exRes.rows[0].current_kode_barang : "");
  const currentNama = lastItem ? lastItem.namaBarang : (exRes.rowCount > 0 ? exRes.rows[0].current_nama_barang : "");
  const currentRack = lastItem ? lastItem.lokasiRak : (exRes.rowCount > 0 ? exRes.rows[0].current_rack : "");

  if (exRes.rowCount === 0) {
    await client.query(
      `INSERT INTO employee_live_activities
        (employee_id, employee_name, no_transfer_request, outlet_name, activity_status,
         first_kode_barang, first_nama_barang, current_kode_barang, current_nama_barang, current_rack,
         processed_qty, started_at, completed_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [
        employeeId, employeeName, exactTR, outletName, activityStatus,
        firstItem ? firstItem.kodeBarang : "", firstItem ? firstItem.namaBarang : "",
        currentKode, currentNama, currentRack,
        totalProcessedQty, nowStr, isDone ? nowStr : "", nowStr
      ]
    );
  } else {
    const prev = exRes.rows[0];
    await client.query(
      `UPDATE employee_live_activities
       SET employee_name = $1,
           outlet_name = $2,
           activity_status = $3,
           first_kode_barang = CASE WHEN first_kode_barang = '' THEN $4 ELSE first_kode_barang END,
           first_nama_barang = CASE WHEN first_nama_barang = '' THEN $5 ELSE first_nama_barang END,
           current_kode_barang = CASE WHEN $6 <> '' THEN $6 ELSE current_kode_barang END,
           current_nama_barang = CASE WHEN $7 <> '' THEN $7 ELSE current_nama_barang END,
           current_rack = CASE WHEN $8 <> '' THEN $8 ELSE current_rack END,
           processed_qty = CASE WHEN $9 > 0 THEN $9 ELSE processed_qty END,
           completed_at = CASE WHEN $10 <> '' THEN $10 ELSE completed_at END,
           updated_at = $11
       WHERE id = $12`,
      [
        employeeName, outletName, activityStatus,
        firstItem ? firstItem.kodeBarang : "", firstItem ? firstItem.namaBarang : "",
        currentKode, currentNama, currentRack,
        totalProcessedQty, isDone ? nowStr : "", nowStr, prev.id
      ]
    );
  }

  // 5. Catat Location History setiap ada item yang diproses atau perpindahan aktivitas/rak
  if (enrichedItems.length > 0) {
    // Ambil log terakhir karyawan agar tidak duplikat identik berturut-turut
    const lastHistRes = await client.query(
      "SELECT kode_barang, lokasi_rak, activity_status FROM employee_location_history WHERE LOWER(employee_id) = LOWER($1) AND UPPER(no_transfer_request) = UPPER($2) ORDER BY id DESC LIMIT 1",
      [employeeId, exactTR]
    );
    let lastSig = lastHistRes.rowCount > 0
      ? `${lastHistRes.rows[0].kode_barang}|${lastHistRes.rows[0].lokasi_rak}|${lastHistRes.rows[0].activity_status}`
      : "";

    for (const it of enrichedItems) {
      const sig = `${it.kodeBarang}|${it.lokasiRak}|${activityStatus}`;
      if (sig !== lastSig) {
        await client.query(
          `INSERT INTO employee_location_history
            (employee_id, employee_name, no_transfer_request, kode_barang, nama_barang, lokasi_rak, activity_status, qty_processed, timestamp)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [employeeId, employeeName, exactTR, it.kodeBarang, it.namaBarang, it.lokasiRak, activityStatus, it.qty, nowStr]
        );
        lastSig = sig;
      }
    }
  } else {
    await client.query(
      `INSERT INTO employee_location_history
        (employee_id, employee_name, no_transfer_request, kode_barang, nama_barang, lokasi_rak, activity_status, qty_processed, timestamp)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [employeeId, employeeName, exactTR, currentKode, currentNama, currentRack, activityStatus, totalProcessedQty, nowStr]
    );
  }
}

async function getWarehouseMapData(sessionToken, filters = {}) {
  const sessionUser = await h.getSessionUserCore(sessionToken);
  if (!sessionUser || !sessionUser.username) {
    return { success: false, authRequired: true, message: "Sesi login tidak valid atau telah berakhir." };
  }
  const perms = sessionUser.permissions || {};
  if (!isAdminOrSupervisor(sessionUser) && (!perms.warehousemap || !perms.warehousemap.view)) {
    return { success: false, message: "Anda tidak memiliki izin mengakses Warehouse Map." };
  }

  await db.ensureSchemaAndSeed();

  const [usersRes, sessionsRes, actRes, pickRes, detRes, brgRes, histRes] = await Promise.all([
    db.query("SELECT username, nama_lengkap, role, nama_pic_barang, status FROM master_user WHERE LOWER(status) = 'aktif' ORDER BY nama_lengkap ASC"),
    db.query("SELECT session_data, last_activity FROM user_sessions WHERE COALESCE(status, 'Aktif') = 'Aktif'"),
    db.query("SELECT * FROM employee_live_activities ORDER BY updated_at DESC, id DESC"),
    db.query("SELECT * FROM picking_list ORDER BY created_at DESC"),
    db.query("SELECT * FROM detail_picking_list ORDER BY id ASC"),
    db.query("SELECT kode_barang, nama_barang, satuan, total_stok, lokasi_rak FROM master_barang ORDER BY kode_barang ASC"),
    db.query("SELECT * FROM employee_location_history ORDER BY id DESC LIMIT 200")
  ]);

  const nowMs = Date.now();
  const onlineHeartbeatByUser = {};
  sessionsRes.rows.forEach(s => {
    const data = s.session_data || {};
    const uname = String(data.username || "").trim().toLowerCase();
    const lastAct = Number(s.last_activity) || 0;
    if (uname && (nowMs - lastAct) <= HEARTBEAT_ONLINE_WINDOW_MS) {
      onlineHeartbeatByUser[uname] = Math.max(onlineHeartbeatByUser[uname] || 0, lastAct);
    }
  });

  const detByTr = {};
  detRes.rows.forEach(d => {
    const tr = String(d.no_transfer_request || "").trim().toUpperCase();
    if (!detByTr[tr]) detByTr[tr] = [];
    detByTr[tr].push(d);
  });

  const orderMap = {};
  const allOrders = pickRes.rows.map(p => {
    const tr = String(p.no_transfer_request || "").trim();
    const trKey = tr.toUpperCase();
    const items = detByTr[trKey] || [];
    const totalItems = items.length || Number(p.total_produk) || 0;
    const statusPicking = String(p.status_picking || "Pending");
    const pickingDoneItems = items.filter(it => Number(it.qty_disiapkan) > 0).length;

    let doneItems = pickingDoneItems;
    if (statusPicking === "Finish") doneItems = totalItems;
    else if (statusPicking === "Checker") doneItems = items.filter(it => Number(it.qty_lolos_checker) > 0 || Number(it.qty_dikemas) > 0).length;
    else if (statusPicking === "Packing") doneItems = items.filter(it => Number(it.qty_dikemas) > 0).length;

    const remainingItems = Math.max(0, totalItems - doneItems);
    const progressPct = totalItems > 0 ? Math.round((doneItems / totalItems) * 100) : Math.round(Number(p.progress_persen) || 0);
    const pickingProgressPct = totalItems > 0 ? Math.round((pickingDoneItems / totalItems) * 100) : Math.round(Number(p.progress_persen) || 0);

    const obj = {
      noTransferRequest: tr,
      tanggal: h.normalizeDateTimeString(p.tanggal),
      destinationBranch: String(p.destination_branch || "-"),
      lokasiGudang: String(p.lokasi_gudang || p.origin_branch || "Gudang Pusat"),
      statusPicking,
      totalItems,
      doneItems,
      remainingItems,
      progressPct,
      pickingDoneItems,
      pickingProgressPct
    };
    orderMap[trKey] = obj;
    return obj;
  });

  // Ringkasan Order Picking List (asli)
  const totalOrders = allOrders.length;
  const notStartedOrders = allOrders.filter(o => o.pickingDoneItems === 0 && (o.statusPicking === "Pending" || o.statusPicking === "Picking")).length;
  const completedPickingOrders = allOrders.filter(o => ["Completed", "Packing", "Checker", "Finish"].includes(o.statusPicking)).length;
  const inProgressOrders = Math.max(0, totalOrders - notStartedOrders - completedPickingOrders);
  const packingOrdersCount = allOrders.filter(o => ["Packing", "Checker", "Finish"].includes(o.statusPicking)).length;
  const checkerOrdersCount = allOrders.filter(o => ["Checker", "Finish"].includes(o.statusPicking)).length;

  // Map master_barang untuk resolusi lokasi_rak secara live
  const liveRackByCode = {};
  const liveRackByName = {};
  brgRes.rows.forEach(b => {
    const k = String(b.kode_barang || "").trim().toUpperCase();
    const n = String(b.nama_barang || "").trim().toLowerCase();
    const r = String(b.lokasi_rak || "").trim();
    if (k) liveRackByCode[k] = { nama: String(b.nama_barang || ""), rak: r };
    if (n) liveRackByName[n] = { kode: String(b.kode_barang || ""), nama: String(b.nama_barang || ""), rak: r };
  });

  // Map nama_lengkap / nama_pic -> username agar employeeId lama tetap cocok ke akun master_user
  const userResolveMap = {};
  usersRes.rows.forEach(u => {
    const un = String(u.username || "").trim();
    const nl = String(u.nama_lengkap || "").trim();
    const np = String(u.nama_pic_barang || "").trim();
    if (un) userResolveMap[un.toLowerCase()] = { username: un, namaLengkap: nl || un };
    if (nl) {
      userResolveMap[nl.toLowerCase()] = { username: un, namaLengkap: nl };
      const firstWord = nl.split(/\s+/)[0];
      if (firstWord && !userResolveMap[firstWord.toLowerCase()]) {
        userResolveMap[firstWord.toLowerCase()] = { username: un, namaLengkap: nl };
      }
    }
    if (np && np !== "-" && !userResolveMap[np.toLowerCase()]) {
      userResolveMap[np.toLowerCase()] = { username: un, namaLengkap: nl || un };
    }
  });

  // Petakan aktivitas karyawan yang benar-benar tercatat
  const activities = actRes.rows.map(a => {
    const trKey = String(a.no_transfer_request || "").trim().toUpperCase();
    const order = orderMap[trKey] || null;
    const isOrderFinished = order && order.statusPicking === "Finish";
    const rawEmpId = String(a.employee_id || "").trim();
    const resolvedEmp = userResolveMap[rawEmpId.toLowerCase()] || null;
    const employeeId = resolvedEmp ? resolvedEmp.username : rawEmpId;
    const employeeName = resolvedEmp ? resolvedEmp.namaLengkap : String(a.employee_name || rawEmpId || "");
    const isUserOnline = Boolean(onlineHeartbeatByUser[employeeId.toLowerCase()]);

    let status = isOrderFinished ? "Selesai" : String(a.activity_status || "Aktif Picking");
    if (status === "Aktif Picking") {
      const updStr = String(a.updated_at || "").trim();
      const updMs = updStr ? Date.parse(updStr.replace(" ", "T") + "+07:00") : 0;
      const isStalePicking = !updMs || (nowMs - updMs) > HEARTBEAT_ONLINE_WINDOW_MS;
      if (!isUserOnline) {
        status = "Offline";
      } else if (isStalePicking) {
        status = "Standby";
      }
    }

    // Jika current_nama_barang kosong (data lama), ambil item terakhir yang diproses dari detail_picking_list
    let curKode = String(a.current_kode_barang || "").trim();
    let curNama = String(a.current_nama_barang || "").trim();
    let firstNama = String(a.first_nama_barang || "").trim();
    if (!curNama) {
      const trItems = (detByTr[trKey] || []).filter(it => Number(it.qty_disiapkan) > 0);
      if (trItems.length > 0) {
        const lastIt = trItems[trItems.length - 1];
        curKode = String(lastIt.kode_barang || "");
        curNama = String(lastIt.nama_barang || "");
        if (!firstNama) firstNama = String(trItems[0].nama_barang || "");
      }
    }

    // Resolve lokasi_rak secara live dari master_barang
    const liveMb = (curKode && liveRackByCode[curKode.toUpperCase()]) || (curNama && liveRackByName[curNama.toLowerCase()]) || null;
    const resolvedRack = (liveMb && liveMb.rak) ? liveMb.rak : String(a.current_rack || "").trim();
    const rackLabel = resolvedRack || "Lokasi Belum Diatur";

    return {
      id: Number(a.id),
      employeeId,
      employeeName,
      noTransferRequest: String(a.no_transfer_request || ""),
      outletName: (order && order.destinationBranch) || String(a.outlet_name || "-"),
      warehouseLocation: (order && order.lokasiGudang) || "Gudang Pusat",
      activityStatus: status,
      firstKodeBarang: String(a.first_kode_barang || ""),
      firstNamaBarang: firstNama || "-",
      currentKodeBarang: curKode,
      currentNamaBarang: curNama || "-",
      currentRack: rackLabel,
      hasMappedRack: Boolean(resolvedRack),
      processedQty: Number(a.processed_qty) || 0,
      startedAt: String(a.started_at || "-"),
      completedAt: String(a.completed_at || ""),
      updatedAt: String(a.updated_at || ""),
      totalItems: order ? order.totalItems : 0,
      doneItems: order ? order.doneItems : 0,
      remainingItems: order ? order.remainingItems : 0,
      progressPct: order ? order.progressPct : 0,
      pickingProgressPct: order ? order.pickingProgressPct : 0
    };
  });

  // Status per Karyawan (Aktif / Standby / Offline)
  const employeesStatus = usersRes.rows.map(u => {
    const uname = String(u.username || "");
    const uKey = uname.toLowerCase();
    const nama = String(u.nama_lengkap || uname);
    const empActs = activities.filter(a => a.employeeId.toLowerCase() === uKey);
    const isOnline = Boolean(onlineHeartbeatByUser[uKey]);
    const activeActs = empActs.filter(a => {
      if (!String(a.activityStatus || "").startsWith("Aktif")) return false;
      if (a.activityStatus === "Aktif Picking" && !isOnline) return false;
      return true;
    });
    const latestAct = activeActs[0] || empActs[0] || null;

    let overallStatus = "Offline";
    if (activeActs.length > 0) {
      overallStatus = activeActs[0].activityStatus;
    } else if (isOnline) {
      overallStatus = "Standby";
    }

    return {
      employeeId: uname,
      employeeName: nama,
      role: String(u.role || "PIC"),
      overallStatus,
      isOnline,
      activeOrderCount: activeActs.length,
      activeOrders: activeActs,
      allOrders: empActs,
      currentRack: activeActs[0] ? activeActs[0].currentRack : (isOnline ? "Standby" : "Offline"),
      currentItem: activeActs[0] ? activeActs[0].currentNamaBarang : "-",
      latestOrderTr: latestAct ? latestAct.noTransferRequest : "-"
    };
  });

  const activeEmployeesCount = employeesStatus.filter(e => e.overallStatus.startsWith("Aktif")).length;
  const standbyEmployeesCount = employeesStatus.filter(e => e.overallStatus === "Standby").length;
  const offlineEmployeesCount = employeesStatus.filter(e => e.overallStatus === "Offline").length;

  // Bangun daftar Rak Gudang berdasarkan Master Inventory (lokasi_rak riil) + Rak standar A-H
  const baseRacks = ["Rak A", "Rak B", "Rak C", "Rak D", "Rak E", "Rak F", "Rak G", "Rak H"];
  const rackSet = new Set(baseRacks);
  brgRes.rows.forEach(b => {
    const r = String(b.lokasi_rak || "").trim();
    if (r) rackSet.add(r);
  });
  activities.forEach(a => {
    if (a.hasMappedRack && a.currentRack) rackSet.add(a.currentRack);
  });
  rackSet.add("Lokasi Belum Diatur");

  const rackZones = Array.from(rackSet).map(rackName => {
    const isUnmapped = rackName === "Lokasi Belum Diatur";
    const itemsInRack = brgRes.rows.filter(b => {
      const r = String(b.lokasi_rak || "").trim();
      return isUnmapped ? !r : r === rackName;
    }).map(b => ({
      kodeBarang: String(b.kode_barang || ""),
      namaBarang: String(b.nama_barang || ""),
      satuan: String(b.satuan || "Pcs"),
      totalStok: Number(b.total_stok) || 0
    }));

    const activeWorkersInRack = activities.filter(a => {
      if (!String(a.activityStatus || "").startsWith("Aktif")) return false;
      if (a.activityStatus === "Aktif Picking" && !onlineHeartbeatByUser[String(a.employeeId || "").toLowerCase()]) return false;
      return a.currentRack === rackName;
    });
    return {
      rackName,
      isUnmapped,
      itemCount: itemsInRack.length,
      totalUnits: itemsInRack.reduce((s, it) => s + it.totalStok, 0),
      sampleItems: itemsInRack.slice(0, 6),
      activeWorkers: activeWorkersInRack
    };
  });

  const locationHistory = histRes.rows.map(r => ({
    id: Number(r.id),
    employeeId: String(r.employee_id || ""),
    employeeName: String(r.employee_name || r.employee_id || ""),
    noTransferRequest: String(r.no_transfer_request || ""),
    kodeBarang: String(r.kode_barang || ""),
    namaBarang: String(r.nama_barang || "-"),
    lokasiRak: String(r.lokasi_rak || "").trim() || "Lokasi Belum Diatur",
    activityStatus: String(r.activity_status || ""),
    qtyProcessed: Number(r.qty_processed) || 0,
    timestamp: String(r.timestamp || "")
  }));

  return {
    success: true,
    kpi: {
      totalOrders,
      inProgressOrders,
      notStartedOrders,
      completedPickingOrders,
      packingOrders: packingOrdersCount,
      checkerOrders: checkerOrdersCount,
      activeEmployees: activeEmployeesCount,
      standbyEmployees: standbyEmployeesCount,
      offlineEmployees: offlineEmployeesCount
    },
    employeesStatus,
    activities,
    rackZones,
    locationHistory
  };
}

async function trackLivePickingActivity(sessionToken, payload = {}) {
  const sessionUser = await h.getSessionUserCore(sessionToken);
  if (!sessionUser || !sessionUser.username) {
    return { success: false, authRequired: true, message: "Sesi login tidak valid." };
  }
  const noTR = String(payload.noTransferRequest || "").trim();
  const kodeBarang = String(payload.kodeBarang || "").trim();
  const namaBarang = String(payload.namaBarang || "").trim();
  const qty = Math.max(0, Number(payload.qty) || 0);
  if (!noTR || (!kodeBarang && !namaBarang)) {
    return { success: false, message: "Nomor order dan SKU wajib diisi." };
  }

  return db.withTransaction(async (client) => {
    await syncAutoEmployeeActivityTx(client, {
      noTransferRequest: noTR,
      employeeId: sessionUser.username,
      activityStatus: "Aktif Picking",
      includeZeroQtyItem: true,
      processedItems: [{ kodeBarang, namaBarang, qty }]
    });
    return { success: true };
  });
}

async function stopLivePickingActivity(sessionToken, payload = {}) {
  const sessionUser = await h.getSessionUserCore(sessionToken);
  if (!sessionUser || !sessionUser.username) {
    return { success: false, authRequired: true };
  }
  const noTR = String(payload.noTransferRequest || "").trim();
  const nowStr = h.formatDateTimeTz(new Date(), "Asia/Jakarta", false);
  if (noTR) {
    await db.query(
      `UPDATE employee_live_activities
       SET activity_status = 'Standby', updated_at = $1
       WHERE LOWER(employee_id) = LOWER($2) AND UPPER(no_transfer_request) = UPPER($3) AND activity_status = 'Aktif Picking'`,
      [nowStr, sessionUser.username, noTR]
    );
  } else {
    await db.query(
      `UPDATE employee_live_activities
       SET activity_status = 'Standby', updated_at = $1
       WHERE LOWER(employee_id) = LOWER($2) AND activity_status = 'Aktif Picking'`,
      [nowStr, sessionUser.username]
    );
  }
  return { success: true };
}

module.exports = {
  syncAutoEmployeeActivityTx,
  trackLivePickingActivity,
  stopLivePickingActivity,
  getWarehouseMapData
};
