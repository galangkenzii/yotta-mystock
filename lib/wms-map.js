const db = require("./db");
const h = require("./helpers");

const SLA_DELAY_MINUTES = 120;
const WAREHOUSE_AREAS = [
  "Rak A", "Rak B", "Rak C", "Rak D", "Rak E", "Rak F", "Rak G", "Rak H",
  "Staging Picking", "Area Packing", "Area Checker", "Loading & Admin"
];

function isAdminOrSupervisor(user) {
  const role = String(user && user.role || "").trim().toLowerCase();
  return role === "admin" || role === "supervisor" || role === "spv";
}

function defaultAreaForActivity(activity, fallbackArea) {
  const act = String(activity || "").trim().toLowerCase();
  if (act === "packing") return "Area Packing";
  if (act === "checker") return "Area Checker";
  if (act === "finish") return "Loading & Admin";
  return fallbackArea || "Staging Picking";
}

function computeDurationMinutes(startedAtStr, completedAtStr) {
  if (!startedAtStr) return 0;
  const startMs = Date.parse(String(startedAtStr).replace(" ", "T") + "+07:00");
  if (isNaN(startMs)) return 0;
  const endMs = completedAtStr
    ? Date.parse(String(completedAtStr).replace(" ", "T") + "+07:00")
    : Date.now();
  if (isNaN(endMs) || endMs < startMs) return 0;
  return Math.floor((endMs - startMs) / 60000);
}

/**
 * Dipanggil otomatis dari dalam transaksi wms-ops.js saat petugas memproses Picking, Packing, Checker, atau Finish.
 */
async function syncOrderTeamActivityTx(client, opts) {
  const noTR = String(opts.noTransferRequest || "").trim();
  if (!noTR) return;

  const actor = String(opts.employeeId || "").trim();
  const activityType = String(opts.activityType || "Picking").trim();
  const warehouseLoc = String(opts.warehouseLocation || "Gudang Pusat").trim();
  const nowStr = h.formatDateTimeTz(new Date(), "Asia/Jakarta", false);

  // Cari tim tempat petugas bergabung (berdasarkan username atau nama_lengkap)
  let teamRows = [];
  if (actor) {
    const tRes = await client.query(
      `SELECT DISTINCT wt.team_id, wt.team_name, wt.default_area
       FROM warehouse_teams wt
       JOIN warehouse_team_members wtm ON wt.team_id = wtm.team_id
       LEFT JOIN master_user mu ON LOWER(mu.username) = LOWER(wtm.username)
       WHERE wt.status = 'Aktif'
         AND (LOWER(wtm.username) = LOWER($1) OR LOWER(COALESCE(mu.nama_lengkap,'')) = LOWER($1))`,
      [actor]
    );
    teamRows = tRes.rows;
  }

  // Cek apakah order sudah memiliki penugasan tim
  const existingRes = await client.query(
    `SELECT * FROM order_team_assignments WHERE UPPER(no_transfer_request) = UPPER($1)`,
    [noTR]
  );

  // Jika belum ada penugasan dan petugas punya tim -> buat penugasan otomatis
  if (existingRes.rowCount === 0 && teamRows.length > 0) {
    for (const tm of teamRows) {
      const area = defaultAreaForActivity(activityType, tm.default_area);
      const status = activityType === "Finish" ? "Selesai" : "Berjalan";
      const completedAt = activityType === "Finish" ? nowStr : "";
      await client.query(
        `INSERT INTO order_team_assignments
          (team_id, no_transfer_request, assigned_by, activity_type, work_area, warehouse_location, work_status, started_at, completed_at, notes, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [tm.team_id, noTR, actor || "System", activityType, area, warehouseLoc, status, nowStr, completedAt, "Otomatis tercatat dari aktivitas " + activityType, nowStr]
      );
      await client.query(
        `INSERT INTO team_activity_audit
          (team_id, no_transfer_request, employee_id, event_type, old_value, new_value, work_area, warehouse_location, timestamp, note)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [tm.team_id, noTR, actor || "System", "ORDER_MULAI", "-", activityType, area, warehouseLoc, nowStr, "Mulai mengerjakan order secara otomatis"]
      );
    }
    return;
  }

  // Jika sudah ada penugasan -> perbarui aktivitas, area, status, dan catat audit bila berubah
  for (const row of existingRes.rows) {
    const oldAct = String(row.activity_type || "");
    const oldArea = String(row.work_area || "");
    const oldStatus = String(row.work_status || "");
    const newArea = defaultAreaForActivity(activityType, oldArea);
    const newStatus = activityType === "Finish" ? "Selesai" : (oldStatus === "Selesai" ? "Berjalan" : oldStatus || "Berjalan");
    const completedAt = activityType === "Finish" ? (row.completed_at || nowStr) : "";

    if (oldAct !== activityType || oldStatus !== newStatus || oldArea !== newArea) {
      await client.query(
        `UPDATE order_team_assignments
         SET activity_type = $1, work_area = $2, warehouse_location = $3, work_status = $4,
             completed_at = $5, updated_at = $6
         WHERE id = $7`,
        [activityType, newArea, warehouseLoc, newStatus, completedAt, nowStr, row.id]
      );

      if (oldAct !== activityType) {
        await client.query(
          `INSERT INTO team_activity_audit
            (team_id, no_transfer_request, employee_id, event_type, old_value, new_value, work_area, warehouse_location, timestamp, note)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [row.team_id, noTR, actor || "System", activityType === "Finish" ? "ORDER_SELESAI" : "UBAH_AKTIVITAS", oldAct, activityType, newArea, warehouseLoc, nowStr, `Tahap order berpindah ke ${activityType}`]
        );
      }
      if (oldArea !== newArea) {
        await client.query(
          `INSERT INTO team_activity_audit
            (team_id, no_transfer_request, employee_id, event_type, old_value, new_value, work_area, warehouse_location, timestamp, note)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [row.team_id, noTR, actor || "System", "PINDAH_AREA", oldArea, newArea, newArea, warehouseLoc, nowStr, `Perpindahan area kerja ke ${newArea}`]
        );
      }
    }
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

  const [teamsRes, membersRes, usersRes, assignRes, pickRes, detRes, sjRes, brgRes, auditRes] = await Promise.all([
    db.query("SELECT * FROM warehouse_teams ORDER BY team_name ASC"),
    db.query("SELECT * FROM warehouse_team_members ORDER BY role_in_team DESC, username ASC"),
    db.query("SELECT username, nama_lengkap, role, nama_pic_barang, status, warehouse_access FROM master_user WHERE LOWER(status) = 'aktif' ORDER BY nama_lengkap ASC"),
    db.query("SELECT * FROM order_team_assignments ORDER BY updated_at DESC, id DESC"),
    db.query("SELECT * FROM picking_list ORDER BY created_at DESC"),
    db.query("SELECT * FROM detail_picking_list ORDER BY id ASC"),
    db.query("SELECT no_transfer_request, no_surat_jalan, tanggal_kirim FROM surat_jalan"),
    db.query("SELECT kode_barang, nama_barang, kategori, satuan, stok_min, total_stok, stok_return, stok_waste FROM master_barang"),
    db.query("SELECT * FROM team_activity_audit ORDER BY id DESC LIMIT 200")
  ]);

  const userMap = {};
  const employees = usersRes.rows.map(u => {
    const obj = {
      username: String(u.username || ""),
      namaLengkap: String(u.nama_lengkap || u.username || ""),
      role: String(u.role || "PIC"),
      namaPicBarang: String(u.nama_pic_barang || "-"),
      warehouseAccess: h.parseWarehouseAccess(u.role, u.warehouse_access)
    };
    userMap[obj.username.toLowerCase()] = obj;
    return obj;
  });

  const membersByTeam = {};
  membersRes.rows.forEach(m => {
    const tid = String(m.team_id || "");
    if (!membersByTeam[tid]) membersByTeam[tid] = [];
    const uInfo = userMap[String(m.username || "").toLowerCase()] || {};
    membersByTeam[tid].push({
      username: String(m.username || ""),
      namaLengkap: uInfo.namaLengkap || String(m.username || ""),
      role: uInfo.role || "PIC",
      roleInTeam: String(m.role_in_team || "Anggota"),
      joinedAt: String(m.joined_at || "")
    });
  });

  const teams = teamsRes.rows.map(t => {
    const leaderU = String(t.leader_username || "");
    const leaderInfo = userMap[leaderU.toLowerCase()] || {};
    return {
      teamId: String(t.team_id || ""),
      teamName: String(t.team_name || ""),
      leaderUsername: leaderU,
      leaderName: leaderInfo.namaLengkap || leaderU || "-",
      defaultArea: String(t.default_area || "Rak A"),
      warehouseLocation: String(t.warehouse_location || "Gudang Pusat"),
      status: String(t.status || "Aktif"),
      members: membersByTeam[String(t.team_id || "")] || [],
      createdAt: String(t.created_at || ""),
      updatedAt: String(t.updated_at || "")
    };
  });
  const teamMap = {};
  teams.forEach(t => { teamMap[t.teamId] = t; });

  const sjMap = {};
  sjRes.rows.forEach(s => {
    sjMap[String(s.no_transfer_request || "").trim().toUpperCase()] = {
      noSuratJalan: String(s.no_surat_jalan || ""),
      tanggalKirim: String(s.tanggal_kirim || "")
    };
  });

  const detByTr = {};
  detRes.rows.forEach(d => {
    const tr = String(d.no_transfer_request || "").trim().toUpperCase();
    if (!detByTr[tr]) detByTr[tr] = [];
    detByTr[tr].push(d);
  });

  // Hitung metrik asli tiap order (1 kali per nomor transaksi)
  const ordersByTr = {};
  const allOrders = pickRes.rows.map(p => {
    const tr = String(p.no_transfer_request || "").trim();
    const trKey = tr.toUpperCase();
    const items = detByTr[trKey] || [];
    const totalItems = items.length || Number(p.total_produk) || 0;
    const statusPicking = String(p.status_picking || "Picking");

    let doneItems = 0;
    if (statusPicking === "Finish") {
      doneItems = totalItems;
    } else if (statusPicking === "Checker") {
      doneItems = items.filter(it => (Number(it.qty_lolos_checker) > 0 || Number(it.qty_dikemas) > 0)).length;
    } else if (statusPicking === "Packing") {
      doneItems = items.filter(it => Number(it.qty_dikemas) > 0).length;
    } else {
      doneItems = items.filter(it => Number(it.qty_disiapkan) > 0).length;
    }

    const remainingItems = Math.max(0, totalItems - doneItems);
    const progressPct = totalItems > 0 ? Math.round((doneItems / totalItems) * 100) : Math.round(Number(p.progress_persen) || 0);
    const totalShortage = Number(p.total_shortage) || 0;
    const sj = sjMap[trKey] || {};

    const obj = {
      noTransferRequest: tr,
      noSuratJalan: sj.noSuratJalan || "",
      tanggal: h.normalizeDateTimeString(p.tanggal),
      originBranch: String(p.origin_branch || "Gudang Pusat"),
      destinationBranch: String(p.destination_branch || "-"),
      lokasiGudang: String(p.lokasi_gudang || p.origin_branch || "Gudang Pusat"),
      statusPicking,
      picPicking: String(p.pic_picking || "-"),
      picPacking: String(p.pic_packing || "-"),
      picChecker: String(p.pic_checker || "-"),
      totalItems,
      doneItems,
      remainingItems,
      progressPct,
      totalShortage,
      createdAt: h.normalizeDateTimeString(p.created_at),
      updatedAt: h.normalizeDateTimeString(p.updated_at)
    };
    ordersByTr[trKey] = obj;
    return obj;
  });

  // Gabungkan penugasan tim dengan order asli
  const assignments = assignRes.rows.map(a => {
    const tr = String(a.no_transfer_request || "").trim();
    const trKey = tr.toUpperCase();
    const order = ordersByTr[trKey] || null;
    const team = teamMap[String(a.team_id || "")] || null;
    const activityType = order ? order.statusPicking : String(a.activity_type || "Picking");
    const durationMin = computeDurationMinutes(a.started_at, a.completed_at);
    const hasIssue = (order && order.totalShortage > 0) || a.work_status === "Kendala" || a.work_status === "Terlambat" || (activityType !== "Finish" && durationMin > SLA_DELAY_MINUTES);
    const effectiveStatus = activityType === "Finish"
      ? "Selesai"
      : (a.work_status === "Kendala" ? "Kendala" : (durationMin > SLA_DELAY_MINUTES || (order && order.totalShortage > 0) ? "Terlambat / Kendala" : (a.work_status || "Berjalan")));

    return {
      id: Number(a.id),
      teamId: String(a.team_id || ""),
      teamName: team ? team.teamName : String(a.team_id || "-"),
      leaderName: team ? team.leaderName : "-",
      members: team ? team.members : [],
      noTransferRequest: tr,
      noSuratJalan: order ? order.noSuratJalan : "",
      transactionDate: order ? order.tanggal : "-",
      destinationBranch: order ? order.destinationBranch : "-",
      warehouseLocation: String(a.warehouse_location || (order ? order.lokasiGudang : "Gudang Pusat")),
      activityType,
      workArea: String(a.work_area || (team ? team.defaultArea : "Rak A")),
      workStatus: effectiveStatus,
      rawWorkStatus: String(a.work_status || "Berjalan"),
      startedAt: String(a.started_at || ""),
      completedAt: String(a.completed_at || ""),
      durationMinutes: durationMin,
      notes: String(a.notes || ""),
      totalItems: order ? order.totalItems : 0,
      doneItems: order ? order.doneItems : 0,
      remainingItems: order ? order.remainingItems : 0,
      progressPct: order ? order.progressPct : 0,
      totalShortage: order ? order.totalShortage : 0,
      picResponsible: activityType === "Packing" ? (order?.picPacking || "-") : (activityType === "Checker" || activityType === "Finish" ? (order?.picChecker || "-") : (order?.picPicking || "-")),
      hasIssue
    };
  });

  // Terapkan filter
  const fTeam = String(filters.teamId || "Semua").trim();
  const fOrder = String(filters.searchOrder || "").trim().toLowerCase();
  const fOutlet = String(filters.outlet || "").trim().toLowerCase();
  const fAct = String(filters.activityType || "Semua").trim();
  const fStatus = String(filters.workStatus || "Semua").trim();
  const fWh = String(filters.warehouse || "Semua Gudang").trim();

  const filteredAssignments = assignments.filter(a => {
    if (!h.isWarehouseMatch(fWh, a.warehouseLocation)) return false;
    if (fTeam !== "Semua" && a.teamId !== fTeam) return false;
    if (fOrder && !a.noTransferRequest.toLowerCase().includes(fOrder) && !a.destinationBranch.toLowerCase().includes(fOrder)) return false;
    if (fOutlet && !a.destinationBranch.toLowerCase().includes(fOutlet)) return false;
    if (fAct !== "Semua" && a.activityType.toLowerCase() !== fAct.toLowerCase()) return false;
    if (fStatus !== "Semua") {
      if (fStatus === "Terlambat / Kendala" && !a.hasIssue) return false;
      else if (fStatus !== "Terlambat / Kendala" && a.workStatus.toLowerCase() !== fStatus.toLowerCase()) return false;
    }
    return true;
  });

  // Hitung KPI Order Unik (agar multi-tim tidak menggandakan jumlah/progres order)
  const uniqueOrderMap = {};
  filteredAssignments.forEach(a => {
    const k = a.noTransferRequest.toUpperCase();
    if (!uniqueOrderMap[k]) uniqueOrderMap[k] = a;
  });
  const uniqueAssignedOrders = Object.values(uniqueOrderMap);

  const kpi = {
    totalActiveTeams: new Set(filteredAssignments.filter(a => a.workStatus !== "Selesai").map(a => a.teamId)).size,
    totalTrackedOrders: uniqueAssignedOrders.length,
    pickingPackingCount: uniqueAssignedOrders.filter(o => o.activityType === "Picking" || o.activityType === "Packing").length,
    checkerFinishCount: uniqueAssignedOrders.filter(o => o.activityType === "Checker" || o.activityType === "Finish").length,
    issueDelayCount: uniqueAssignedOrders.filter(o => o.hasIssue).length,
    unassignedOrdersCount: allOrders.filter(o => o.statusPicking !== "Finish" && !assignments.some(a => a.noTransferRequest.toUpperCase() === o.noTransferRequest.toUpperCase())).length
  };

  // Ringkasan Area Rak & Zona Operasional (untuk visual Map)
  const rackPrefixes = ["Rak A", "Rak B", "Rak C", "Rak D", "Rak E", "Rak F", "Rak G", "Rak H"];
  const allBarang = brgRes.rows.map(b => ({
    kodeBarang: String(b.kode_barang || ""),
    namaBarang: String(b.nama_barang || ""),
    kategori: String(b.kategori || ""),
    satuan: String(b.satuan || "Pcs"),
    stokMin: Number(b.stok_min) || 0,
    totalStok: Number(b.total_stok) || 0
  }));

  const areaZones = WAREHOUSE_AREAS.map((areaName, idx) => {
    const areaAssigns = filteredAssignments.filter(a => a.workArea === areaName);
    const activeTeamsInArea = Array.from(new Set(areaAssigns.filter(a => a.workStatus !== "Selesai").map(a => a.teamId)))
      .map(tid => teamMap[tid]).filter(Boolean);
    const hasAreaIssue = areaAssigns.some(a => a.hasIssue);
    // Distribusikan preview barang per rak secara deterministik dari master_barang riil (tanpa data dummy)
    const isRack = rackPrefixes.includes(areaName);
    const rackItems = isRack && allBarang.length > 0
      ? allBarang.filter((_, bIdx) => (bIdx % rackPrefixes.length) === idx).slice(0, 5)
      : [];
    const totalUnits = rackItems.reduce((s, it) => s + it.totalStok, 0);
    return {
      areaName,
      isRack,
      activeAssignments: areaAssigns,
      activeTeams: activeTeamsInArea,
      hasIssue: hasAreaIssue,
      sampleItems: rackItems,
      totalUnits
    };
  });

  const auditLogs = auditRes.rows.map(l => ({
    id: Number(l.id),
    teamId: String(l.team_id || ""),
    teamName: teamMap[String(l.team_id || "")]?.teamName || String(l.team_id || "-"),
    noTransferRequest: String(l.no_transfer_request || ""),
    employeeId: String(l.employee_id || ""),
    eventType: String(l.event_type || ""),
    oldValue: String(l.old_value || ""),
    newValue: String(l.new_value || ""),
    workArea: String(l.work_area || ""),
    warehouseLocation: String(l.warehouse_location || ""),
    timestamp: String(l.timestamp || ""),
    note: String(l.note || "")
  }));

  return {
    success: true,
    canManageTeams: isAdminOrSupervisor(sessionUser),
    teams,
    employees,
    availableOrders: allOrders,
    assignments: filteredAssignments,
    kpi,
    areaZones,
    auditLogs
  };
}

async function saveWarehouseTeam(sessionToken, payload) {
  const sessionUser = await h.getSessionUserCore(sessionToken);
  if (!sessionUser || !sessionUser.username) {
    return { success: false, authRequired: true, message: "Sesi login tidak valid." };
  }
  if (!isAdminOrSupervisor(sessionUser)) {
    return { success: false, message: "Hanya Admin atau Supervisor yang dapat membentuk atau mengubah tim." };
  }

  const teamName = String(payload.teamName || "").trim();
  const leaderUsername = String(payload.leaderUsername || "").trim();
  const defaultArea = String(payload.defaultArea || "Rak A").trim();
  const warehouseLocation = String(payload.warehouseLocation || "Gudang Pusat").trim();
  const status = String(payload.status || "Aktif").trim();
  const memberUsernames = Array.isArray(payload.memberUsernames)
    ? Array.from(new Set(payload.memberUsernames.map(u => String(u || "").trim()).filter(Boolean)))
    : [];

  if (!teamName) return { success: false, message: "Nama tim wajib diisi." };
  if (leaderUsername && !memberUsernames.includes(leaderUsername)) {
    memberUsernames.unshift(leaderUsername);
  }

  const nowStr = h.formatDateTimeTz(new Date(), "Asia/Jakarta", false);

  return db.withTransaction(async (client) => {
    let teamId = String(payload.teamId || "").trim();
    let oldMembersStr = "-";

    if (!teamId) {
      const cnt = await client.query(
        `INSERT INTO app_counters (counter_key, counter_value) VALUES ('TEAM_SEQ', 1)
         ON CONFLICT (counter_key) DO UPDATE SET counter_value = app_counters.counter_value + 1
         RETURNING counter_value`
      );
      teamId = `TIM-${String(cnt.rows[0].counter_value).padStart(3, "0")}`;
      await client.query(
        `INSERT INTO warehouse_teams (team_id, team_name, leader_username, default_area, warehouse_location, status, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [teamId, teamName, leaderUsername, defaultArea, warehouseLocation, status, nowStr, nowStr]
      );
    } else {
      const prevMem = await client.query("SELECT username FROM warehouse_team_members WHERE team_id = $1 ORDER BY username ASC", [teamId]);
      oldMembersStr = prevMem.rows.map(r => r.username).join(", ") || "-";
      await client.query(
        `UPDATE warehouse_teams
         SET team_name = $1, leader_username = $2, default_area = $3, warehouse_location = $4, status = $5, updated_at = $6
         WHERE team_id = $7`,
        [teamName, leaderUsername, defaultArea, warehouseLocation, status, nowStr, teamId]
      );
      await client.query("DELETE FROM warehouse_team_members WHERE team_id = $1", [teamId]);
    }

    for (const uname of memberUsernames) {
      const roleInTeam = (leaderUsername && uname.toLowerCase() === leaderUsername.toLowerCase()) ? "Ketua" : "Anggota";
      await client.query(
        `INSERT INTO warehouse_team_members (team_id, username, role_in_team, joined_at) VALUES ($1,$2,$3,$4)`,
        [teamId, uname, roleInTeam, nowStr]
      );
    }

    const newMembersStr = memberUsernames.join(", ") || "-";
    await client.query(
      `INSERT INTO team_activity_audit
        (team_id, no_transfer_request, employee_id, event_type, old_value, new_value, work_area, warehouse_location, timestamp, note)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [teamId, "-", sessionUser.username, "UBAH_ANGGOTA", oldMembersStr, newMembersStr, defaultArea, warehouseLocation, nowStr, `Pengaturan tim ${teamName} (Ketua: ${leaderUsername || "-"})`]
    );

    return { success: true, teamId, message: `Tim ${teamName} berhasil disimpan.` };
  });
}

async function deleteWarehouseTeam(sessionToken, teamId) {
  const sessionUser = await h.getSessionUserCore(sessionToken);
  if (!sessionUser || !sessionUser.username) {
    return { success: false, authRequired: true, message: "Sesi login tidak valid." };
  }
  if (!isAdminOrSupervisor(sessionUser)) {
    return { success: false, message: "Hanya Admin atau Supervisor yang dapat menghapus tim." };
  }
  const tid = String(teamId || "").trim();
  if (!tid) return { success: false, message: "Team ID tidak valid." };

  return db.withTransaction(async (client) => {
    await client.query("DELETE FROM warehouse_team_members WHERE team_id = $1", [tid]);
    await client.query("DELETE FROM order_team_assignments WHERE team_id = $1", [tid]);
    await client.query("DELETE FROM warehouse_teams WHERE team_id = $1", [tid]);
    return { success: true, message: "Tim berhasil dihapus." };
  });
}

async function assignTeamToOrder(sessionToken, payload) {
  const sessionUser = await h.getSessionUserCore(sessionToken);
  if (!sessionUser || !sessionUser.username) {
    return { success: false, authRequired: true, message: "Sesi login tidak valid." };
  }
  if (!isAdminOrSupervisor(sessionUser)) {
    return { success: false, message: "Hanya Admin atau Supervisor yang dapat menugaskan tim ke order." };
  }

  const teamId = String(payload.teamId || "").trim();
  const noTR = String(payload.noTransferRequest || "").trim();
  const workArea = String(payload.workArea || "Rak A").trim();
  const workStatus = String(payload.workStatus || "Berjalan").trim();
  const notes = String(payload.notes || "").trim();
  if (!teamId || !noTR) return { success: false, message: "Tim dan Nomor Order wajib dipilih." };

  const nowStr = h.formatDateTimeTz(new Date(), "Asia/Jakarta", false);

  return db.withTransaction(async (client) => {
    const pickRes = await client.query(
      "SELECT no_transfer_request, status_picking, lokasi_gudang FROM picking_list WHERE UPPER(no_transfer_request) = UPPER($1)",
      [noTR]
    );
    if (pickRes.rowCount === 0) {
      return { success: false, message: `Nomor order [${noTR}] tidak ditemukan di database.` };
    }
    const orderRow = pickRes.rows[0];
    const activityType = String(payload.activityType || orderRow.status_picking || "Picking").trim();
    const warehouseLoc = String(orderRow.lokasi_gudang || "Gudang Pusat").trim();
    const completedAt = activityType === "Finish" || workStatus === "Selesai" ? nowStr : "";

    const existing = await client.query(
      "SELECT * FROM order_team_assignments WHERE team_id = $1 AND UPPER(no_transfer_request) = UPPER($2)",
      [teamId, orderRow.no_transfer_request]
    );

    if (existing.rowCount > 0) {
      const prev = existing.rows[0];
      await client.query(
        `UPDATE order_team_assignments
         SET activity_type = $1, work_area = $2, warehouse_location = $3, work_status = $4, notes = $5, completed_at = $6, updated_at = $7
         WHERE id = $8`,
        [activityType, workArea, warehouseLoc, workStatus, notes, completedAt, nowStr, prev.id]
      );
      if (prev.work_area !== workArea) {
        await client.query(
          `INSERT INTO team_activity_audit (team_id, no_transfer_request, employee_id, event_type, old_value, new_value, work_area, warehouse_location, timestamp, note)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [teamId, orderRow.no_transfer_request, sessionUser.username, "PINDAH_AREA", prev.work_area, workArea, workArea, warehouseLoc, nowStr, notes || "Perpindahan area oleh Admin/Supervisor"]
        );
      }
      if (prev.work_status !== workStatus) {
        await client.query(
          `INSERT INTO team_activity_audit (team_id, no_transfer_request, employee_id, event_type, old_value, new_value, work_area, warehouse_location, timestamp, note)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [teamId, orderRow.no_transfer_request, sessionUser.username, "UBAH_STATUS", prev.work_status, workStatus, workArea, warehouseLoc, nowStr, notes || "Perubahan status pekerjaan"]
        );
      }
    } else {
      await client.query(
        `INSERT INTO order_team_assignments
          (team_id, no_transfer_request, assigned_by, activity_type, work_area, warehouse_location, work_status, started_at, completed_at, notes, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [teamId, orderRow.no_transfer_request, sessionUser.username, activityType, workArea, warehouseLoc, workStatus, nowStr, completedAt, notes, nowStr]
      );
      await client.query(
        `INSERT INTO team_activity_audit (team_id, no_transfer_request, employee_id, event_type, old_value, new_value, work_area, warehouse_location, timestamp, note)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [teamId, orderRow.no_transfer_request, sessionUser.username, "ORDER_MULAI", "-", activityType, workArea, warehouseLoc, nowStr, notes || "Penugasan order ke tim"]
      );
    }

    return { success: true, message: `Order ${orderRow.no_transfer_request} berhasil ditugaskan ke tim.` };
  });
}

async function updateOrderTeamStatus(sessionToken, payload) {
  const sessionUser = await h.getSessionUserCore(sessionToken);
  if (!sessionUser || !sessionUser.username) {
    return { success: false, authRequired: true, message: "Sesi login tidak valid." };
  }
  const perms = sessionUser.permissions || {};
  if (!isAdminOrSupervisor(sessionUser) && (!perms.warehousemap || !perms.warehousemap.update)) {
    return { success: false, message: "Anda tidak memiliki izin memperbarui status monitoring tim." };
  }

  const assignmentId = Number(payload.assignmentId) || 0;
  const workArea = String(payload.workArea || "").trim();
  const workStatus = String(payload.workStatus || "").trim();
  const notes = String(payload.notes || "").trim();
  if (!assignmentId) return { success: false, message: "ID Penugasan tidak valid." };

  const nowStr = h.formatDateTimeTz(new Date(), "Asia/Jakarta", false);

  return db.withTransaction(async (client) => {
    const res = await client.query("SELECT * FROM order_team_assignments WHERE id = $1", [assignmentId]);
    if (res.rowCount === 0) return { success: false, message: "Data penugasan tidak ditemukan." };
    const prev = res.rows[0];
    const nextArea = workArea || prev.work_area;
    const nextStatus = workStatus || prev.work_status;
    const completedAt = nextStatus === "Selesai" ? (prev.completed_at || nowStr) : "";

    await client.query(
      `UPDATE order_team_assignments
       SET work_area = $1, work_status = $2, notes = $3, completed_at = $4, updated_at = $5
       WHERE id = $6`,
      [nextArea, nextStatus, notes, completedAt, nowStr, assignmentId]
    );

    if (nextArea !== prev.work_area) {
      await client.query(
        `INSERT INTO team_activity_audit (team_id, no_transfer_request, employee_id, event_type, old_value, new_value, work_area, warehouse_location, timestamp, note)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [prev.team_id, prev.no_transfer_request, sessionUser.username, "PINDAH_AREA", prev.work_area, nextArea, nextArea, prev.warehouse_location, nowStr, notes || "Pindah area kerja"]
      );
    }
    if (nextStatus !== prev.work_status) {
      await client.query(
        `INSERT INTO team_activity_audit (team_id, no_transfer_request, employee_id, event_type, old_value, new_value, work_area, warehouse_location, timestamp, note)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [prev.team_id, prev.no_transfer_request, sessionUser.username, nextStatus === "Selesai" ? "ORDER_SELESAI" : "UBAH_STATUS", prev.work_status, nextStatus, nextArea, prev.warehouse_location, nowStr, notes || "Update status pekerjaan"]
      );
    }

    return { success: true, message: "Status & area tim berhasil diperbarui." };
  });
}

module.exports = {
  syncOrderTeamActivityTx,
  getWarehouseMapData,
  saveWarehouseTeam,
  deleteWarehouseTeam,
  assignTeamToOrder,
  updateOrderTeamStatus
};
