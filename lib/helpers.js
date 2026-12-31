const db = require("./db");

const SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000;
const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000;
const RESET_CODE_EXPIRY_MS = 15 * 60 * 1000;

const MENU_PERMISSION_SCHEMA = {
  overview: ["view"],
  inbound: ["view", "create", "update", "delete"],
  warehousemap: ["view", "create", "update", "delete"],
  master: ["view", "create", "update", "delete"],
  transaksi: ["view", "create", "update", "delete"],
  cyclecount: ["view", "create", "update", "delete"],
  analisis: ["view"],
  picking: ["view", "create", "update", "delete"]
};

const VALID_WAREHOUSES_LIST = ["Semua Gudang", "Gudang Pusat", "Gudang Return", "Gudang Waste"];

function formatDateTimeTz(dateInput, tz = "Asia/Jakarta", withSeconds = true) {
  const d = dateInput ? new Date(dateInput) : new Date();
  if (isNaN(d.getTime())) return String(dateInput || "");
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  }).formatToParts(d);
  const map = {};
  parts.forEach(p => { map[p.type] = p.value; });
  const hh = map.hour === "24" ? "00" : map.hour;
  return `${map.year}-${map.month}-${map.day} ${hh}:${map.minute}${withSeconds ? ":" + map.second : ""}`;
}

function formatYmdTz(dateInput, tz = "Asia/Jakarta") {
  const d = dateInput ? new Date(dateInput) : new Date();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(d);
  const map = {};
  parts.forEach(p => { map[p.type] = p.value; });
  return `${map.year}${map.month}${map.day}`;
}

function normalizeDateTimeString(val) {
  if (val === null || val === undefined || val === "") return "";
  if (val instanceof Date && !isNaN(val.getTime())) {
    return formatDateTimeTz(val, "Asia/Jakarta", false);
  }
  return String(val).trim();
}

function getDefaultPermissionsForRole(role) {
  const isDemo = String(role || "").trim().toLowerCase() === "demo";
  const perms = {};
  Object.keys(MENU_PERMISSION_SCHEMA).forEach(menu => {
    perms[menu] = {};
    MENU_PERMISSION_SCHEMA[menu].forEach(act => {
      perms[menu][act] = isDemo ? (act === "view") : true;
    });
  });
  return perms;
}

function parsePermissionsJson(role, rawJson) {
  if (String(role || "").trim().toLowerCase() === "admin") {
    return getDefaultPermissionsForRole("Admin");
  }
  const base = getDefaultPermissionsForRole(role);
  const raw = String(rawJson || "").trim();
  if (!raw) return base;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return base;
    const normalized = {};
    Object.keys(MENU_PERMISSION_SCHEMA).forEach(menu => {
      normalized[menu] = {};
      const src = parsed[menu] && typeof parsed[menu] === "object" ? parsed[menu] : {};
      MENU_PERMISSION_SCHEMA[menu].forEach(act => {
        normalized[menu][act] = Boolean(src[act]);
      });
    });
    return normalized;
  } catch (e) {
    return base;
  }
}

function parseWarehouseAccess(role, rawWh) {
  if (String(role || "").trim().toLowerCase() === "admin") {
    return ["Semua Gudang"];
  }
  let arr = [];
  if (Array.isArray(rawWh)) {
    arr = rawWh;
  } else {
    const raw = String(rawWh || "").trim();
    if (!raw) return ["Semua Gudang"];
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) arr = parsed;
      else arr = raw.split(",");
    } catch (e) {
      arr = raw.split(",");
    }
  }
  const cleaned = arr
    .map(w => String(w || "").trim())
    .filter(w => VALID_WAREHOUSES_LIST.indexOf(w) !== -1);
  if (cleaned.length === 0 || cleaned.indexOf("Semua Gudang") !== -1) {
    return ["Semua Gudang"];
  }
  return Array.from(new Set(cleaned));
}

function hasWarehouseAccess(sessionUser, warehouseName) {
  if (!sessionUser) return true;
  if (String(sessionUser.role || "").trim().toLowerCase() === "admin") return true;
  const whList = Array.isArray(sessionUser.warehouseAccess) && sessionUser.warehouseAccess.length > 0
    ? sessionUser.warehouseAccess
    : ["Semua Gudang"];
  if (whList.indexOf("Semua Gudang") !== -1) return true;
  const target = String(warehouseName || "").trim();
  if (!target || target === "-") return true;
  if (VALID_WAREHOUSES_LIST.indexOf(target) === -1) return true;
  return whList.indexOf(target) !== -1;
}

function assertWarehouseAccess(sessionUser, warehouseNames) {
  if (!sessionUser) return { ok: true };
  const list = Array.isArray(warehouseNames) ? warehouseNames : [warehouseNames];
  for (let i = 0; i < list.length; i++) {
    const wh = String(list[i] || "").trim();
    if (wh && VALID_WAREHOUSES_LIST.indexOf(wh) !== -1 && !hasWarehouseAccess(sessionUser, wh)) {
      return {
        ok: false,
        message: "Akses gudang ditolak: Akun Anda tidak memiliki izin untuk [" + wh + "]."
      };
    }
  }
  return { ok: true };
}

async function getSessionUserCore(sessionToken) {
  const tok = String(sessionToken || "").trim();
  if (!tok) return null;
  await db.ensureSchemaAndSeed();

  const res = await db.query("SELECT session_data, last_activity, status FROM user_sessions WHERE token = $1", [tok]);
  if (res.rowCount === 0) return null;

  const row = res.rows[0];
  const sessionStatus = String(row.status || "Aktif").trim();
  if (sessionStatus !== "Aktif") {
    return null;
  }

  const parsed = row.session_data || {};
  const nowMs = Date.now();
  const lastAct = Number(row.last_activity || parsed.lastActivity || parsed.loginAt) || 0;
  if (!lastAct || (nowMs - lastAct) > SESSION_IDLE_TIMEOUT_MS) {
    await db.query("UPDATE user_sessions SET status = 'Berakhir' WHERE token = $1", [tok]);
    await db.query("UPDATE login_activity_logs SET status = 'Berakhir' WHERE session_token = $1 AND status = 'Aktif'", [tok]);
    return null;
  }

  // Sinkronisasi langsung status, role, permission, dan akses gudang terbaru dari master_user
  const uRes = await db.query("SELECT * FROM master_user WHERE LOWER(username) = LOWER($1)", [String(parsed.username || "")]);
  if (uRes.rowCount > 0) {
    const uRow = uRes.rows[0];
    const st = String(uRow.status || "Aktif").trim();
    if (st.toLowerCase() !== "aktif") {
      await db.query("DELETE FROM user_sessions WHERE token = $1", [tok]);
      return null;
    }
    const rVal = String(uRow.role || "PIC").trim();
    parsed.namaLengkap = String(uRow.nama_lengkap || parsed.namaLengkap).trim();
    parsed.role = rVal;
    parsed.namaPicBarang = String(uRow.nama_pic_barang || parsed.namaPicBarang).trim();
    parsed.email = String(uRow.email || "").trim();
    parsed.status = st;
    parsed.permissions = parsePermissionsJson(rVal, uRow.permissions_json);
    parsed.warehouseAccess = parseWarehouseAccess(rVal, uRow.warehouse_access);
  }

  parsed.lastActivity = nowMs;
  await db.query(
    "UPDATE user_sessions SET session_data = $1, last_activity = $2 WHERE token = $3",
    [JSON.stringify(parsed), nowMs, tok]
  );
  return parsed;
}

async function assertMenuPermission(sessionToken, menuKey, actionKey) {
  if (sessionToken === undefined || sessionToken === null || sessionToken === "") {
    return { ok: true, user: null };
  }
  const user = await getSessionUserCore(sessionToken);
  if (!user) {
    return { ok: false, message: "Sesi login tidak valid atau akun sedang nonaktif." };
  }
  if (String(user.role || "").trim().toLowerCase() === "admin") {
    return { ok: true, user };
  }
  const perms = user.permissions || {};
  const menuPerms = perms[menuKey] || {};
  if (!menuPerms[actionKey]) {
    const actLabels = { view: "Lihat", create: "Tambah", update: "Edit", delete: "Hapus" };
    return {
      ok: false,
      message: "Akses ditolak: Anda tidak memiliki izin [" + (actLabels[actionKey] || actionKey) + "] pada menu tersebut."
    };
  }
  return { ok: true, user };
}

function resolveKodeGudangSJ(originName) {
  const s = String(originName || "").trim().toUpperCase();
  if (!s) return "NSD";
  if (s.includes("NSD") || s === "GUDANG PUSAT") return "NSD";
  const cleaned = s.replace(/[^A-Z0-9\s]/g, " ").trim();
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length === 1) return words[0].slice(0, 4);
  if (words.length >= 2) {
    const last = words[words.length - 1];
    if (last.length >= 2 && last.length <= 4) return last;
    return words.map(w => w[0]).join("").slice(0, 4);
  }
  return "NSD";
}

async function appendLogAktivitas(client, logObj) {
  const nowStr = formatDateTimeTz(new Date(), "Asia/Jakarta", true);
  const idLog = "LOG-" + Date.now() + "-" + Math.floor(Math.random() * 1000);
  await client.query(
    `INSERT INTO log_aktivitas_gudang
      (id_log, timestamp, no_transaksi, tahap, aksi, petugas, lokasi_gudang, status_lama, status_baru, catatan)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [
      idLog,
      nowStr,
      String(logObj.noTransaksi || "-"),
      String(logObj.tahap || "-"),
      String(logObj.aksi || "-"),
      String(logObj.petugas || "System"),
      String(logObj.lokasiGudang || "Gudang Pusat"),
      String(logObj.statusSebelumnya || "-"),
      String(logObj.statusBaru || "-"),
      String(logObj.catatan || "")
    ]
  );
}

async function saveTransaksiCore(client, trxData) {
  const jenis = String(trxData.jenisTransaksi || "").trim();
  const kodeBarang = String(trxData.kodeBarang || "").trim();
  const qty = Number(trxData.jumlah) || 0;
  const gudangAsal = String(trxData.gudangAsal || "-").trim();
  const gudangTujuan = String(trxData.gudangTujuan || "-").trim();
  const keterangan = String(trxData.keterangan || "").trim();
  const petugas = String(trxData.petugas || "Owner").trim();

  if (!jenis) throw new Error("Jenis transaksi wajib dipilih.");
  if (!kodeBarang) throw new Error("Pilih barang terlebih dahulu.");
  if (qty <= 0) throw new Error("Jumlah barang harus lebih besar dari 0.");

  const bRes = await client.query("SELECT * FROM master_barang WHERE kode_barang = $1 FOR UPDATE", [kodeBarang]);
  if (bRes.rowCount === 0) {
    throw new Error(`Barang dengan kode [${kodeBarang}] tidak ditemukan.`);
  }
  const b = bRes.rows[0];
  const namaBarang = String(b.nama_barang || "");
  let stokMasuk = Number(b.stok_masuk) || 0;
  let stokKeluar = Number(b.stok_keluar) || 0;
  let stokReturn = Number(b.stok_return) || 0;
  let stokWaste = Number(b.stok_waste) || 0;
  const totalStokLama = Number(b.total_stok) || 0;
  let stokPusat = Math.max(0, totalStokLama - stokReturn - stokWaste);

  let prefix = "TRX";
  if (jenis === "Masuk") prefix = "IN";
  else if (jenis === "Keluar") prefix = "OUT";
  else if (jenis === "Return") prefix = "RET";
  else if (jenis === "Waste") prefix = "WST";
  else if (jenis === "Transfer") prefix = "TRF";
  else if (jenis === "Penyesuaian") prefix = "ADJ";

  if (jenis === "Masuk") {
    stokMasuk += qty;
    if (gudangTujuan === "Gudang Return") stokReturn += qty;
    else if (gudangTujuan === "Gudang Waste") stokWaste += qty;
    else stokPusat += qty;
  } else if (jenis === "Keluar") {
    if (gudangAsal === "Gudang Return") {
      if (stokReturn < qty) throw new Error(`Stok Gudang Return tidak cukup! Tersisa ${stokReturn}, diminta ${qty}.`);
      stokReturn -= qty;
    } else if (gudangAsal === "Gudang Waste") {
      if (stokWaste < qty) throw new Error(`Stok Gudang Waste tidak cukup! Tersisa ${stokWaste}, diminta ${qty}.`);
      stokWaste -= qty;
    } else {
      if (stokPusat < qty) throw new Error(`Stok Gudang Pusat tidak cukup! Tersisa ${stokPusat}, diminta ${qty}.`);
      stokPusat -= qty;
    }
    stokKeluar += qty;
  } else if (jenis === "Return") {
    if (gudangAsal === "Gudang Pusat") {
      if (stokPusat < qty) throw new Error(`Stok Gudang Pusat tidak cukup untuk diretur! Tersisa ${stokPusat}.`);
      stokPusat -= qty;
    }
    stokReturn += qty;
  } else if (jenis === "Waste") {
    if (gudangAsal === "Gudang Pusat") {
      if (stokPusat < qty) throw new Error(`Stok Gudang Pusat tidak cukup untuk dipindah ke Waste! Tersisa ${stokPusat}.`);
      stokPusat -= qty;
    } else if (gudangAsal === "Gudang Return") {
      if (stokReturn < qty) throw new Error(`Stok Gudang Return tidak cukup untuk dipindah ke Waste! Tersisa ${stokReturn}.`);
      stokReturn -= qty;
    }
    stokWaste += qty;
  } else if (jenis === "Transfer") {
    if (gudangAsal === gudangTujuan) throw new Error("Gudang asal dan tujuan tidak boleh sama.");
    if (gudangAsal === "Gudang Pusat") {
      if (stokPusat < qty) throw new Error(`Stok Gudang Pusat tidak cukup! Tersisa ${stokPusat}.`);
      stokPusat -= qty;
    } else if (gudangAsal === "Gudang Return") {
      if (stokReturn < qty) throw new Error(`Stok Gudang Return tidak cukup! Tersisa ${stokReturn}.`);
      stokReturn -= qty;
    } else if (gudangAsal === "Gudang Waste") {
      if (stokWaste < qty) throw new Error(`Stok Gudang Waste tidak cukup! Tersisa ${stokWaste}.`);
      stokWaste -= qty;
    }

    if (gudangTujuan === "Gudang Pusat") stokPusat += qty;
    else if (gudangTujuan === "Gudang Return") stokReturn += qty;
    else if (gudangTujuan === "Gudang Waste") stokWaste += qty;
  }

  const totalStokBaru = Math.max(0, stokPusat + stokReturn + stokWaste);
  const now = new Date();
  const yyyymm = formatYmdTz(now).slice(0, 6);
  const cntRes = await client.query(
    `INSERT INTO app_counters (counter_key, counter_value) VALUES ($1, 1)
     ON CONFLICT (counter_key) DO UPDATE SET counter_value = app_counters.counter_value + 1
     RETURNING counter_value`,
    ["TRX_" + prefix + "_" + yyyymm]
  );
  const nextSeq = cntRes.rows[0].counter_value;
  const idTrx = `${prefix}-${yyyymm}-${String(nextSeq).padStart(3, "0")}`;
  const tanggalFormatted = String(trxData.tanggal || "").trim() || formatDateTimeTz(now, "Asia/Jakarta", false);

  await client.query(
    `UPDATE master_barang
     SET stok_masuk = $1, stok_keluar = $2, stok_return = $3, stok_waste = $4, total_stok = $5, updated_at = NOW()
     WHERE kode_barang = $6`,
    [stokMasuk, stokKeluar, stokReturn, stokWaste, totalStokBaru, kodeBarang]
  );

  await client.query(
    `INSERT INTO transaksi_stok
      (id_transaksi, tanggal, jenis_transaksi, kode_barang, nama_barang, gudang_asal, gudang_tujuan, jumlah, keterangan, petugas)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [idTrx, tanggalFormatted, jenis, kodeBarang, namaBarang, gudangAsal, gudangTujuan, qty, keterangan, petugas]
  );

  return {
    success: true,
    idTransaksi: idTrx,
    kodeBarang,
    namaBarang,
    totalStokSebelum: totalStokLama,
    totalStokSesudah: totalStokBaru,
    message: `Transaksi [${idTrx}] berhasil dicatat! Stok Total ${namaBarang}: ${totalStokLama} → ${totalStokBaru}.`
  };
}

module.exports = {
  SESSION_IDLE_TIMEOUT_MS,
  MAX_FAILED_LOGIN_ATTEMPTS,
  LOCKOUT_DURATION_MS,
  RESET_CODE_EXPIRY_MS,
  MENU_PERMISSION_SCHEMA,
  VALID_WAREHOUSES_LIST,
  formatDateTimeTz,
  formatYmdTz,
  normalizeDateTimeString,
  getDefaultPermissionsForRole,
  parsePermissionsJson,
  parseWarehouseAccess,
  hasWarehouseAccess,
  assertWarehouseAccess,
  getSessionUserCore,
  assertMenuPermission,
  resolveKodeGudangSJ,
  appendLogAktivitas,
  saveTransaksiCore
};
