/**
 * ==============================================================================
 * MY-STOCK: WAREHOUSE MANAGEMENT SYSTEM
 * Berkas: code.gs
 * Fungsi: Controller Backend, Routing Web App, RPC API, & Logika Bisnis
 * Standar: Index-Based Mapping, Incremental Auto-ID with LockService, Anti-Minus
 * ==============================================================================
 */

// Konstanta Indeks Kolom Baku (0-Based Array Index - 13 Kolom MasterBarang v3.5.0 tanpa HargaBeli)
const COL_BARANG = {
  KODE: 0,
  NAMA: 1,
  KATEGORI: 2,
  SATUAN: 3,
  STOK_MIN: 4,
  STOK_AWAL: 5,
  STOK_MASUK: 6,
  STOK_KELUAR: 7,
  STOK_RETURN: 8,
  STOK_WASTE: 9,
  TOTAL_STOK: 10,
  STATUS: 11,
  CATATAN: 12,
  PIC_BARANG: 13
};

const COL_USER = {
  USERNAME: 0,
  NAMA_LENGKAP: 1,
  ROLE: 2,
  NAMA_PIC_BARANG: 3,
  PIN_HASH: 4,
  STATUS: 5,
  EMAIL: 6,
  SALT: 7,
  RESET_TOKEN_HASH: 8,
  RESET_TOKEN_EXPIRES: 9,
  FAILED_ATTEMPTS: 10,
  LOCKED_UNTIL: 11,
  UPDATED_AT: 12,
  PERMISSIONS_JSON: 13,
  WAREHOUSE_ACCESS: 14
};

const SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000;
const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000;
const RESET_CODE_EXPIRY_MS = 15 * 60 * 1000;

const MENU_PERMISSION_SCHEMA = {
  overview: ["view"],
  master: ["view", "create", "update", "delete"],
  transaksi: ["view", "create", "update", "delete"],
  cyclecount: ["view", "create", "update", "delete"],
  analisis: ["view"],
  picking: ["view", "create", "update", "delete"]
};

const VALID_WAREHOUSES_LIST = ["Semua Gudang", "Gudang Pusat", "Gudang Return", "Gudang Waste"];

function getDefaultPermissionsForRole_(role) {
  const perms = {};
  Object.keys(MENU_PERMISSION_SCHEMA).forEach(menu => {
    perms[menu] = {};
    MENU_PERMISSION_SCHEMA[menu].forEach(act => {
      perms[menu][act] = true;
    });
  });
  return perms;
}

function parsePermissionsJson_(role, rawJson) {
  if (String(role || "").trim().toLowerCase() === "admin") {
    return getDefaultPermissionsForRole_("Admin");
  }
  const base = getDefaultPermissionsForRole_(role);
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

function parseWarehouseAccess_(role, rawWh) {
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
    return cleaned.indexOf("Semua Gudang") !== -1 ? ["Semua Gudang"] : ["Semua Gudang"];
  }
  return Array.from(new Set(cleaned));
}

function hasWarehouseAccess_(sessionUser, warehouseName) {
  if (!sessionUser) return true;
  if (String(sessionUser.role || "").trim().toLowerCase() === "admin") return true;
  const whList = Array.isArray(sessionUser.warehouseAccess) && sessionUser.warehouseAccess.length > 0
    ? sessionUser.warehouseAccess
    : ["Semua Gudang"];
  if (whList.indexOf("Semua Gudang") !== -1) return true;
  const target = String(warehouseName || "").trim();
  if (!target || target === "-") return true;
  if (VALID_WAREHOUSES_LIST.indexOf(target) === -1) {
    // Nama cabang/outlet (tujuan/origin non-gudang internal) tidak dibatasi daftar gudang internal
    return true;
  }
  return whList.indexOf(target) !== -1;
}

function assertMenuPermission_(sessionToken, menuKey, actionKey) {
  if (sessionToken === undefined || sessionToken === null || sessionToken === "") {
    return { ok: true, user: null };
  }
  const user = getSessionUser(sessionToken);
  if (!user) {
    return { ok: false, message: "Sesi login tidak valid atau akun sedang nonaktif." };
  }
  if (String(user.role || "").trim().toLowerCase() === "admin") {
    return { ok: true, user: user };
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
  return { ok: true, user: user };
}

function assertWarehouseAccess_(sessionUser, warehouseNames) {
  if (!sessionUser) return { ok: true };
  const list = Array.isArray(warehouseNames) ? warehouseNames : [warehouseNames];
  for (let i = 0; i < list.length; i++) {
    const wh = String(list[i] || "").trim();
    if (wh && VALID_WAREHOUSES_LIST.indexOf(wh) !== -1 && !hasWarehouseAccess_(sessionUser, wh)) {
      return {
        ok: false,
        message: "Akses gudang ditolak: Akun Anda tidak memiliki izin untuk [" + wh + "]."
      };
    }
  }
  return { ok: true };
}

const COL_TRX = {
  ID: 0,
  TANGGAL: 1,
  JENIS: 2,
  KODE_BARANG: 3,
  NAMA_BARANG: 4,
  GUDANG_ASAL: 5,
  GUDANG_TUJUAN: 6,
  JUMLAH: 7,
  KETERANGAN: 8,
  PETUGAS: 9
};

const COL_CC = {
  ID: 0,
  TANGGAL: 1,
  GUDANG: 2,
  KODE_BARANG: 3,
  NAMA_BARANG: 4,
  STOK_SISTEM: 5,
  STOK_FISIK: 6,
  SELISIH: 7,
  NILAI_SELISIH: 8,
  STATUS: 9,
  CATATAN: 10
};

const COL_PICKING = {
  NO_TR: 0,
  TANGGAL: 1,
  PROJECT: 2,
  ORIGIN: 3,
  DESTINATION: 4,
  ADDITIONAL_INFO: 5,
  TOTAL_PRODUK: 6,
  PROGRESS: 7,
  STATUS: 8,
  PIC: 9,
  CREATED_AT: 10,
  UPDATED_AT: 11,
  FULFILLMENT: 12,
  TOTAL_SHORTAGE: 13,
  PIC_PACKING: 14,
  WAKTU_PICKING: 15,
  WAKTU_PACKING: 16,
  PIC_CHECKER: 17,
  WAKTU_CHECKER: 18,
  LOKASI_GUDANG: 19,
  STATUS_POTONG_STOK: 20
};

const COL_LOG_AKTIVITAS = {
  ID: 0,
  TIMESTAMP: 1,
  NO_TR: 2,
  TAHAP: 3,
  AKSI: 4,
  PETUGAS: 5,
  LOKASI: 6,
  STATUS_LAMA: 7,
  STATUS_BARU: 8,
  CATATAN: 9
};

const COL_DETAIL_PICKING = {
  NO_TR: 0,
  KODE_BARANG: 1,
  NAMA_BARANG: 2,
  SATUAN: 3,
  QTY_MINTA: 4,
  QTY_SIAP: 5,
  PROGRESS: 6,
  STATUS: 7,
  READY_STOCK: 8,
  QTY_MAKSIMAL: 9,
  SHORTAGE: 10,
  FULFILLMENT: 11,
  QTY_DIKEMAS: 12,
  QTY_LOLOS_CHECKER: 13
};

/**
 * Entry point Web App Google Apps Script
 */
function doGet(e) {
  return HtmlService.createHtmlOutputFromFile('index')
    .setTitle('My-Stock | Warehouse Management System')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/**
 * Endpoint REST/RPC untuk jembatan Vercel (/api/rpc) -> Google Apps Script
 */
function doPost(e) {
  const jsonOut = function(payload) {
    return ContentService
      .createTextOutput(JSON.stringify(payload))
      .setMimeType(ContentService.MimeType.JSON);
  };

  try {
    const rawBody = (e && e.postData && e.postData.contents) ? e.postData.contents : "{}";
    const req = JSON.parse(rawBody);
    const fnName = String(req.fn || "").trim();
    const args = Array.isArray(req.args) ? req.args : [];

    const ALLOWED_RPC = {
      getInitialData: getInitialData,
      getUserListForLogin: getUserListForLogin,
      loginWithPassword: loginWithPassword,
      getSessionUser: getSessionUser,
      logoutUser: logoutUser,
      requestPasswordReset: requestPasswordReset,
      resetPasswordWithCode: resetPasswordWithCode,
      changeUserPassword: changeUserPassword,
      saveMasterUser: saveMasterUser,
      toggleUserStatus: toggleUserStatus,
      saveUserPermissions: saveUserPermissions,
      saveBarang: saveBarang,
      deleteBarang: deleteBarang,
      saveTransaksi: saveTransaksi,
      deleteTransaksi: deleteTransaksi,
      saveCycleCount: saveCycleCount,
      getPickingListData: getPickingListData,
      saveImportPickingList: saveImportPickingList,
      saveImportPickingListV3: saveImportPickingListV3,
      saveImportExcelOrders: saveImportExcelOrders,
      updatePickingProgress: updatePickingProgress,
      updatePickingProgressV3: updatePickingProgressV3,
      getPickingWorkspaceData: getPickingWorkspaceData,
      saveBatchPickingProgress: saveBatchPickingProgress,
      savePackingProgress: savePackingProgress,
      generateSuratJalan: generateSuratJalan,
      deletePickingList: deletePickingList,
      deleteMultiplePickingLists: deleteMultiplePickingLists
    };

    if (!fnName || !Object.prototype.hasOwnProperty.call(ALLOWED_RPC, fnName)) {
      return jsonOut({ ok: false, error: "Fungsi RPC tidak diizinkan atau tidak ditemukan: " + fnName });
    }

    const result = ALLOWED_RPC[fnName].apply(null, args);
    return jsonOut({ ok: true, data: result });
  } catch (err) {
    return jsonOut({ ok: false, error: (err && err.message) ? err.message : String(err) });
  }
}

/**
 * Helper untuk mengambil spreadsheet aktif dengan fallback aman
 */
function getSpreadsheet() {
  return SpreadsheetApp.getActiveSpreadsheet();
}

/**
 * Helper untuk memformat nilai tanggal menjadi string ISO YYYY-MM-DD HH:mm yang aman
 * Menangani objek Date bawaan Google Sheets maupun string biasa
 */
function normalizeDateTimeString(val) {
  if (!val) return "";
  if (val instanceof Date) {
    if (isNaN(val.getTime())) return "";
    const yyyy = val.getFullYear();
    const mm = String(val.getMonth() + 1).padStart(2, '0');
    const dd = String(val.getDate()).padStart(2, '0');
    const hh = String(val.getHours()).padStart(2, '0');
    const min = String(val.getMinutes()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
  }
  const str = String(val).trim();
  // Jika format ISO / YYYY-MM-DD
  if (/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}/.test(str)) {
    const parts = str.replace('T', ' ').split(' ');
    const dParts = parts[0].split(/[-/.]/).map(Number);
    const yyyy = dParts[0];
    const mm = String(dParts[1]).padStart(2, '0');
    const dd = String(dParts[2]).padStart(2, '0');
    const timePart = parts[1] || "00:00";
    return `${yyyy}-${mm}-${dd} ${timePart.slice(0, 5)}`;
  }
  // Jika format Indonesia DD/MM/YYYY atau DD-MM-YYYY
  if (/^\d{1,2}[-/.]\d{1,2}[-/.]\d{4}/.test(str)) {
    const parts = str.replace('T', ' ').split(' ');
    const dParts = parts[0].split(/[-/.]/).map(Number);
    const dd = String(dParts[0]).padStart(2, '0');
    const mm = String(dParts[1]).padStart(2, '0');
    const yyyy = dParts[2];
    const timePart = parts[1] || "00:00";
    return `${yyyy}-${mm}-${dd} ${timePart.slice(0, 5)}`;
  }
  // Coba parse jika string adalah representasi waktu lain
  const parsed = new Date(str);
  if (!isNaN(parsed.getTime())) {
    const yyyy = parsed.getFullYear();
    const mm = String(parsed.getMonth() + 1).padStart(2, '0');
    const dd = String(parsed.getDate()).padStart(2, '0');
    const hh = String(parsed.getHours()).padStart(2, '0');
    const min = String(parsed.getMinutes()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
  }
  return str;
}

/**
 * Format tanggal YYYY-MM-DD HH:mm
 */
function formatCurrentDateTime() {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const min = String(now.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

/**
 * Format YYYYMM untuk penomoran ID bulanan
 */
function getCurrentPeriod() {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  return `${yyyy}${mm}`;
}

/**
 * Generator Auto-ID Sekuensial Berbasis LockService & MAX Scan
 * Format: PREFIX-YYYYMM-XXX
 */
function generateNextId(sheetName, idColIndex, prefix) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000); // Tunggu maksimal 10 detik
  } catch (e) {
    throw new Error("Sistem sedang sibuk memproses transaksi lain. Silakan coba sesaat lagi.");
  }

  try {
    const ss = getSpreadsheet();
    const sheet = ss.getSheetByName(sheetName);
    if (!sheet) {
      throw new Error(`Sheet ${sheetName} tidak ditemukan.`);
    }

    const lastRow = sheet.getLastRow();
    const period = getCurrentPeriod();
    const patternPrefix = `${prefix}-${period}-`;
    let maxSeq = 0;

    if (lastRow > 1) {
      const idValues = sheet.getRange(2, idColIndex + 1, lastRow - 1, 1).getValues();
      for (let i = 0; i < idValues.length; i++) {
        const idStr = String(idValues[i][0] || "").trim();
        if (idStr.startsWith(patternPrefix)) {
          const seqPart = parseInt(idStr.substring(patternPrefix.length), 10);
          if (!isNaN(seqPart) && seqPart > maxSeq) {
            maxSeq = seqPart;
          }
        }
      }
    }

    const nextSeq = maxSeq + 1;
    const formattedSeq = String(nextSeq).padStart(3, '0');
    return `${patternPrefix}${formattedSeq}`;
  } finally {
    lock.releaseLock();
  }
}

/**
 * Generator Kode Barang Otomatis BRG-XXX
 */
function generateNextProductCode() {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
  } catch (e) {
    throw new Error("Sistem sedang sibuk. Silakan coba lagi.");
  }

  try {
    const ss = getSpreadsheet();
    const sheet = ss.getSheetByName("MasterBarang");
    if (!sheet) return "BRG-001";

    const lastRow = sheet.getLastRow();
    let maxSeq = 0;

    if (lastRow > 1) {
      const codes = sheet.getRange(2, COL_BARANG.KODE + 1, lastRow - 1, 1).getValues();
      for (let i = 0; i < codes.length; i++) {
        const code = String(codes[i][0] || "").trim();
        if (code.startsWith("BRG-")) {
          const num = parseInt(code.replace("BRG-", ""), 10);
          if (!isNaN(num) && num > maxSeq) {
            maxSeq = num;
          }
        }
      }
    }

    return `BRG-${String(maxSeq + 1).padStart(3, '0')}`;
  } finally {
    lock.releaseLock();
  }
}

/**
 * Ambil seluruh data master, riwayat transaksi, dan kalkulasi metrik (Single RPC Call)
 * Digunakan untuk render instan dan client-side caching di frontend.
 */
function getInitialData(sessionToken) {
  const sessionUser = getSessionUser(sessionToken);
  if (!sessionUser || !sessionUser.username) {
    return {
      success: false,
      authRequired: true,
      message: "Sesi login tidak valid atau telah berakhir. Silakan login terlebih dahulu."
    };
  }
  const ss = getSpreadsheet();

  // 1. Ambil Master Barang
  const sheetBarang = ss.getSheetByName("MasterBarang");
  const barangList = [];
  if (sheetBarang && sheetBarang.getLastRow() > 1) {
    const dataBarang = sheetBarang.getRange(2, 1, sheetBarang.getLastRow() - 1, sheetBarang.getLastColumn()).getValues();
    for (let i = 0; i < dataBarang.length; i++) {
      const row = dataBarang[i];
      if (!row[COL_BARANG.KODE]) continue;

      const rawStokAwal = row[COL_BARANG.STOK_AWAL];
      const stokAwal = (rawStokAwal !== "" && rawStokAwal !== null && rawStokAwal !== undefined)
        ? Number(rawStokAwal)
        : null;

      const stokMasuk = Number(row[COL_BARANG.STOK_MASUK]) || 0;
      const stokKeluar = Number(row[COL_BARANG.STOK_KELUAR]) || 0;
      const stokReturn = Number(row[COL_BARANG.STOK_RETURN]) || 0;
      const stokWaste = Number(row[COL_BARANG.STOK_WASTE]) || 0;
      const rawTotalStok = row[COL_BARANG.TOTAL_STOK];
      const totalStok = (rawTotalStok !== "" && rawTotalStok !== null && rawTotalStok !== undefined)
        ? (Number(rawTotalStok) || 0)
        : Math.max(0, (stokAwal || 0) + stokMasuk - stokKeluar + stokReturn - stokWaste);
      // Stok siap pakai (Gudang Pusat efektif) diturunkan dari TotalStok - Return - Waste
      const stokPusat = Math.max(0, totalStok - stokReturn - stokWaste);
      const stokMin = Number(row[COL_BARANG.STOK_MIN]) || 0;

      // Evaluasi status stok
      let statusStok = "Aman";
      if (stokPusat <= 0) {
        statusStok = "Habis";
      } else if (stokPusat <= stokMin) {
        statusStok = "Mendekati Minimum";
      }

      barangList.push({
        kodeBarang: String(row[COL_BARANG.KODE] || ""),
        namaBarang: String(row[COL_BARANG.NAMA] || ""),
        kategori: String(row[COL_BARANG.KATEGORI] || "Lain-lain"),
        satuan: String(row[COL_BARANG.SATUAN] || "Pcs"),
        stokMin: stokMin,
        stokAwal: stokAwal,
        stokMasuk: stokMasuk,
        stokKeluar: stokKeluar,
        stokPusat: stokPusat,
        stokReturn: stokReturn,
        stokWaste: stokWaste,
        totalStok: totalStok,
        status: String(row[COL_BARANG.STATUS] || "Aktif"),
        catatan: String(row[COL_BARANG.CATATAN] || ""),
        picBarang: String(row[COL_BARANG.PIC_BARANG] || "").trim(),
        statusStok: statusStok,
        valuasiPusat: 0,
        valuasiReturn: 0,
        valuasiWaste: 0,
        valuasiTotal: 0
      });
    }
  }

  // 2. Ambil Transaksi Stok
  const sheetTrx = ss.getSheetByName("TransaksiStok");
  const transaksiList = [];
  if (sheetTrx && sheetTrx.getLastRow() > 1) {
    const dataTrx = sheetTrx.getRange(2, 1, sheetTrx.getLastRow() - 1, sheetTrx.getLastColumn()).getValues();
    // Ambil data dari baris paling akhir (terbaru)
    for (let i = dataTrx.length - 1; i >= 0; i--) {
      const row = dataTrx[i];
      if (!row[COL_TRX.ID]) continue;
      transaksiList.push({
        idTransaksi: String(row[COL_TRX.ID] || ""),
        tanggal: normalizeDateTimeString(row[COL_TRX.TANGGAL]),
        jenisTransaksi: String(row[COL_TRX.JENIS] || ""),
        kodeBarang: String(row[COL_TRX.KODE_BARANG] || ""),
        namaBarang: String(row[COL_TRX.NAMA_BARANG] || ""),
        gudangAsal: String(row[COL_TRX.GUDANG_ASAL] || "-"),
        gudangTujuan: String(row[COL_TRX.GUDANG_TUJUAN] || "-"),
        jumlah: Number(row[COL_TRX.JUMLAH]) || 0,
        keterangan: String(row[COL_TRX.KETERANGAN] || ""),
        petugas: String(row[COL_TRX.PETUGAS] || "")
      });
    }
  }

  // 3. Ambil Log Cycle Count
  const sheetCC = ss.getSheetByName("CycleCount");
  const cycleCountList = [];
  if (sheetCC && sheetCC.getLastRow() > 1) {
    const dataCC = sheetCC.getRange(2, 1, sheetCC.getLastRow() - 1, sheetCC.getLastColumn()).getValues();
    for (let i = dataCC.length - 1; i >= 0; i--) {
      const row = dataCC[i];
      if (!row[COL_CC.ID]) continue;
      cycleCountList.push({
        idOpname: String(row[COL_CC.ID] || ""),
        tanggal: normalizeDateTimeString(row[COL_CC.TANGGAL]),
        gudang: String(row[COL_CC.GUDANG] || ""),
        kodeBarang: String(row[COL_CC.KODE_BARANG] || ""),
        namaBarang: String(row[COL_CC.NAMA_BARANG] || ""),
        stokSistem: Number(row[COL_CC.STOK_SISTEM]) || 0,
        stokFisik: Number(row[COL_CC.STOK_FISIK]) || 0,
        selisih: Number(row[COL_CC.SELISIH]) || 0,
        nilaiSelisihRp: Number(row[COL_CC.NILAI_SELISIH]) || 0,
        statusPenyesuaian: String(row[COL_CC.STATUS] || "Draft Audit"),
        catatan: String(row[COL_CC.CATATAN] || "")
      });
    }
  }

  // 4. Ambil Kategori & Satuan
  const sheetKategori = ss.getSheetByName("MasterKategori");
  const kategoriList = [];
  if (sheetKategori && sheetKategori.getLastRow() > 1) {
    const data = sheetKategori.getRange(2, 1, sheetKategori.getLastRow() - 1, 1).getValues();
    data.forEach(r => { if (r[0]) kategoriList.push(String(r[0])); });
  }

  const sheetSatuan = ss.getSheetByName("MasterSatuan");
  const satuanList = [];
  if (sheetSatuan && sheetSatuan.getLastRow() > 1) {
    const data = sheetSatuan.getRange(2, 1, sheetSatuan.getLastRow() - 1, 1).getValues();
    data.forEach(r => { if (r[0]) satuanList.push(String(r[0])); });
  }

  // 4b. Ambil Picking List & Detail Picking List (beserta No Surat Jalan permanen)
  const sjMapInit = buildSuratJalanMap_(ss);
  const sheetPicking = ss.getSheetByName("PickingList");
  const pickingList = [];
  if (sheetPicking && sheetPicking.getLastRow() > 1) {
    const dataPick = sheetPicking.getRange(2, 1, sheetPicking.getLastRow() - 1, sheetPicking.getLastColumn()).getValues();
    for (let i = dataPick.length - 1; i >= 0; i--) {
      const row = dataPick[i];
      if (!row[COL_PICKING.NO_TR]) continue;
      const trKey = String(row[COL_PICKING.NO_TR] || "").trim().toUpperCase();
      pickingList.push({
        noTransferRequest: String(row[COL_PICKING.NO_TR] || ""),
        noSuratJalan: sjMapInit[trKey] || "",
        tanggal: normalizeDateTimeString(row[COL_PICKING.TANGGAL]),
        project: String(row[COL_PICKING.PROJECT] || ""),
        originBranch: String(row[COL_PICKING.ORIGIN] || ""),
        destinationBranch: String(row[COL_PICKING.DESTINATION] || ""),
        additionalInfo: String(row[COL_PICKING.ADDITIONAL_INFO] || ""),
        totalProduk: Number(row[COL_PICKING.TOTAL_PRODUK]) || 0,
        progressPersen: Number(row[COL_PICKING.PROGRESS]) || 0,
        fulfillmentPersen: Number(row[COL_PICKING.FULFILLMENT]) || 0,
        totalShortage: Number(row[COL_PICKING.TOTAL_SHORTAGE]) || 0,
        statusPicking: String(row[COL_PICKING.STATUS] || "Pending"),
        picPicking: String(row[COL_PICKING.PIC] || "-"),
        createdAt: normalizeDateTimeString(row[COL_PICKING.CREATED_AT]),
        updatedAt: normalizeDateTimeString(row[COL_PICKING.UPDATED_AT]),
        picPacking: String(row[COL_PICKING.PIC_PACKING] || "-"),
        waktuPicking: normalizeDateTimeString(row[COL_PICKING.WAKTU_PICKING]),
        waktuPacking: normalizeDateTimeString(row[COL_PICKING.WAKTU_PACKING]),
        picChecker: String(row[COL_PICKING.PIC_CHECKER] || "-"),
        waktuChecker: normalizeDateTimeString(row[COL_PICKING.WAKTU_CHECKER]),
        lokasiGudang: String(row[COL_PICKING.LOKASI_GUDANG] || row[COL_PICKING.ORIGIN] || "Gudang Pusat"),
        statusPotongStok: String(row[COL_PICKING.STATUS_POTONG_STOK] || (String(row[COL_PICKING.STATUS] || "") === "Finish" ? "SUDAH_DIPOTONG" : "BELUM_DIPOTONG"))
      });
    }
  }

  // 4c. Ambil Log Aktivitas Gudang (History Operasional Terbaru)
  const sheetLog = ss.getSheetByName("LogAktivitasGudang");
  const logAktivitasList = [];
  if (sheetLog && sheetLog.getLastRow() > 1) {
    const startRow = Math.max(2, sheetLog.getLastRow() - 299);
    const numRows = sheetLog.getLastRow() - startRow + 1;
    const dataLog = sheetLog.getRange(startRow, 1, numRows, sheetLog.getLastColumn()).getValues();
    for (let i = dataLog.length - 1; i >= 0; i--) {
      const row = dataLog[i];
      if (!row[COL_LOG_AKTIVITAS.ID] && !row[COL_LOG_AKTIVITAS.NO_TR]) continue;
      logAktivitasList.push({
        idLog: String(row[COL_LOG_AKTIVITAS.ID] || ""),
        timestamp: normalizeDateTimeString(row[COL_LOG_AKTIVITAS.TIMESTAMP]),
        noTransaksi: String(row[COL_LOG_AKTIVITAS.NO_TR] || ""),
        tahap: String(row[COL_LOG_AKTIVITAS.TAHAP] || ""),
        aksi: String(row[COL_LOG_AKTIVITAS.AKSI] || ""),
        petugas: String(row[COL_LOG_AKTIVITAS.PETUGAS] || "-"),
        lokasiGudang: String(row[COL_LOG_AKTIVITAS.LOKASI] || "Gudang Pusat"),
        statusSebelumnya: String(row[COL_LOG_AKTIVITAS.STATUS_LAMA] || "-"),
        statusBaru: String(row[COL_LOG_AKTIVITAS.STATUS_BARU] || "-"),
        catatan: String(row[COL_LOG_AKTIVITAS.CATATAN] || "")
      });
    }
  }

  const sheetDetailPick = ss.getSheetByName("DetailPickingList");
  const detailPickingList = [];
  if (sheetDetailPick && sheetDetailPick.getLastRow() > 1) {
    const dataDet = sheetDetailPick.getRange(2, 1, sheetDetailPick.getLastRow() - 1, sheetDetailPick.getLastColumn()).getValues();
    for (let i = 0; i < dataDet.length; i++) {
      const row = dataDet[i];
      if (!row[COL_DETAIL_PICKING.NO_TR]) continue;
      const qtySiapVal = Number(row[COL_DETAIL_PICKING.QTY_SIAP]) || 0;
      const rawDikemas = row[COL_DETAIL_PICKING.QTY_DIKEMAS];
      const rawLolos = row[COL_DETAIL_PICKING.QTY_LOLOS_CHECKER];
      const qtyDikemasVal = (rawDikemas !== "" && rawDikemas !== null && rawDikemas !== undefined) ? (Number(rawDikemas) || 0) : null;
      const qtyLolosVal = (rawLolos !== "" && rawLolos !== null && rawLolos !== undefined) ? (Number(rawLolos) || 0) : (qtyDikemasVal !== null ? qtyDikemasVal : qtySiapVal);
      detailPickingList.push({
        noTransferRequest: String(row[COL_DETAIL_PICKING.NO_TR] || ""),
        kodeBarang: String(row[COL_DETAIL_PICKING.KODE_BARANG] || ""),
        namaBarang: String(row[COL_DETAIL_PICKING.NAMA_BARANG] || ""),
        satuan: String(row[COL_DETAIL_PICKING.SATUAN] || "Pcs"),
        qtyPermintaan: Number(row[COL_DETAIL_PICKING.QTY_MINTA]) || 0,
        qtyDisiapkan: qtySiapVal,
        progressPersen: Number(row[COL_DETAIL_PICKING.PROGRESS]) || 0,
        statusItem: String(row[COL_DETAIL_PICKING.STATUS] || "Pending"),
        readyStock: Number(row[COL_DETAIL_PICKING.READY_STOCK]) || 0,
        qtyMaksimal: Number(row[COL_DETAIL_PICKING.QTY_MAKSIMAL]) || 0,
        shortage: Number(row[COL_DETAIL_PICKING.SHORTAGE]) || 0,
        fulfillment: Number(row[COL_DETAIL_PICKING.FULFILLMENT]) || 0,
        qtyDikemas: qtyDikemasVal,
        qtyLolosChecker: qtyLolosVal
      });
    }
  }

  // 5. Agregasi Metrik & Peringatan Stok
  let totalValuasiPusat = 0;
  let totalValuasiReturn = 0;
  let totalValuasiWaste = 0;
  let totalFisikPusat = 0;
  let totalFisikReturn = 0;
  let totalFisikWaste = 0;

  const peringatanStok = [];

  barangList.forEach(item => {
    if (item.status === "Aktif") {
      totalValuasiPusat += item.valuasiPusat;
      totalValuasiReturn += item.valuasiReturn;
      totalValuasiWaste += item.valuasiWaste;
      totalFisikPusat += item.stokPusat;
      totalFisikReturn += item.stokReturn;
      totalFisikWaste += item.stokWaste;

      if (item.statusStok === "Mendekati Minimum" || item.statusStok === "Habis") {
        peringatanStok.push(item);
      }
    }
  });

  // Urutkan peringatan stok: yang habis (stok = 0) paling atas
  peringatanStok.sort((a, b) => a.stokPusat - b.stokPusat);

  // 6. Analisis Perputaran Barang (30 Hari Terakhir)
  const mutasiKeluarPerBarang = {};
  transaksiList.forEach(trx => {
    if (trx.jenisTransaksi === "Keluar" || (trx.jenisTransaksi === "Transfer" && trx.gudangAsal === "Gudang Pusat")) {
      mutasiKeluarPerBarang[trx.kodeBarang] = (mutasiKeluarPerBarang[trx.kodeBarang] || 0) + trx.jumlah;
    }
  });

  const analisisStok = barangList.map(item => {
    const qtyKeluar = mutasiKeluarPerBarang[item.kodeBarang] || 0;
    let kategoriPerputaran = "Slow Moving";
    if (qtyKeluar >= 20) {
      kategoriPerputaran = "Fast Moving";
    } else if (qtyKeluar >= 5) {
      kategoriPerputaran = "Medium Moving";
    }

    return {
      kodeBarang: item.kodeBarang,
      namaBarang: item.namaBarang,
      kategori: item.kategori,
      stokPusat: item.stokPusat,
      stokReturn: item.stokReturn,
      stokWaste: item.stokWaste,
      totalStok: item.totalStok,
      totalKeluar: qtyKeluar,
      kategoriPerputaran: kategoriPerputaran,
      valuasiTotal: item.valuasiTotal
    };
  });

  const isSemuaGudang = hasWarehouseAccess_(sessionUser, "Semua Gudang") ||
    (Array.isArray(sessionUser.warehouseAccess) && sessionUser.warehouseAccess.indexOf("Semua Gudang") !== -1);

  const filteredTransaksiList = isSemuaGudang ? transaksiList : transaksiList.filter(t => {
    const a = String(t.gudangAsal || "").trim();
    const b = String(t.gudangTujuan || "").trim();
    return (VALID_WAREHOUSES_LIST.indexOf(a) !== -1 && hasWarehouseAccess_(sessionUser, a)) ||
           (VALID_WAREHOUSES_LIST.indexOf(b) !== -1 && hasWarehouseAccess_(sessionUser, b));
  });

  const filteredCycleCountList = isSemuaGudang ? cycleCountList : cycleCountList.filter(c => {
    return hasWarehouseAccess_(sessionUser, c.gudang || "Gudang Pusat");
  });

  const filteredPickingList = isSemuaGudang ? pickingList : pickingList.filter(p => {
    const wh = String(p.lokasiGudang || p.originBranch || "Gudang Pusat").trim();
    return hasWarehouseAccess_(sessionUser, wh);
  });

  return {
    success: true,
    currentUser: sessionUser,
    barangList: barangList,
    transaksiList: filteredTransaksiList,
    cycleCountList: filteredCycleCountList,
    pickingList: filteredPickingList,
    detailPickingList: detailPickingList,
    logAktivitasList: logAktivitasList,
    kategoriList: kategoriList.length > 0 ? kategoriList : ["Bahan Baku", "Kemasan", "Perlengkapan", "Lain-lain"],
    satuanList: satuanList.length > 0 ? satuanList : ["Pcs", "Pack", "Botol", "Dus", "Kg"],
    userList: getUserListForLogin(),
    metrics: {
      totalSku: barangList.length,
      totalFisik: totalFisikPusat + totalFisikReturn + totalFisikWaste,
      totalValuasi: totalValuasiPusat + totalValuasiReturn + totalValuasiWaste,
      stokPerGudang: {
        pusat: totalFisikPusat,
        return: totalFisikReturn,
        waste: totalFisikWaste,
        total: totalFisikPusat + totalFisikReturn + totalFisikWaste
      },
      valuasiPerGudang: {
        pusat: totalValuasiPusat,
        return: totalValuasiReturn,
        waste: totalValuasiWaste,
        total: totalValuasiPusat + totalValuasiReturn + totalValuasiWaste
      },
      peringatanStok: peringatanStok,
      totalPeringatan: peringatanStok.length,
      analisisStok: analisisStok
    }
  };
}

/**
 * Simpan / Update Master Data Barang
 */
function saveBarang(data, sessionToken) {
  const isNewCheck = !(data && String(data.kodeBarang || "").trim());
  const permCheck = assertMenuPermission_(sessionToken, "master", isNewCheck ? "create" : "update");
  if (!permCheck.ok) {
    return { success: false, message: permCheck.message };
  }
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
  } catch (e) {
    throw new Error("Gagal mengunci database untuk penyimpanan. Coba lagi.");
  }

  try {
    const ss = getSpreadsheet();
    const sheet = ss.getSheetByName("MasterBarang");
    if (!sheet) throw new Error("Sheet MasterBarang tidak ditemukan. Jalankan setup terlebih dahulu.");

    let kodeBarang = (data.kodeBarang || "").trim();
    const isNew = !kodeBarang;
    if (isNew) {
      kodeBarang = generateNextProductCode();
    }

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

    const lastRow = sheet.getLastRow();
    let rowIndexToUpdate = -1;

    if (lastRow > 1) {
      const existingCodes = sheet.getRange(2, COL_BARANG.KODE + 1, lastRow - 1, 1).getValues();
      for (let i = 0; i < existingCodes.length; i++) {
        if (String(existingCodes[i][0]).trim() === kodeBarang) {
          rowIndexToUpdate = i + 2;
          break;
        }
      }
    }

    let stokAwal = Number(data.stokAwal);
    let stokMasuk = 0;
    let stokKeluar = 0;
    let totalStok = 0;

    if (rowIndexToUpdate > 0) {
      const existingRow = sheet.getRange(rowIndexToUpdate, 1, 1, Math.max(sheet.getLastColumn(), 13)).getValues()[0];
      const oldAwal = Number(existingRow[COL_BARANG.STOK_AWAL]) || 0;
      stokMasuk = Number(existingRow[COL_BARANG.STOK_MASUK]) || 0;
      stokKeluar = Number(existingRow[COL_BARANG.STOK_KELUAR]) || 0;
      const oldReturn = Number(existingRow[COL_BARANG.STOK_RETURN]) || 0;
      const oldWaste = Number(existingRow[COL_BARANG.STOK_WASTE]) || 0;
      const oldTotal = Number(existingRow[COL_BARANG.TOTAL_STOK]) || 0;
      const oldPusatEfektif = Math.max(0, oldTotal - oldReturn - oldWaste);

      if (isNaN(stokAwal) || data.stokAwal === undefined || data.stokAwal === null || data.stokAwal === "") {
        stokAwal = oldAwal;
      }
      const deltaAwal = stokAwal - oldAwal;
      totalStok = Math.max(0, oldPusatEfektif + deltaAwal) + stokReturn + stokWaste;
    } else {
      if (isNaN(stokAwal) || data.stokAwal === undefined || data.stokAwal === null || data.stokAwal === "") {
        stokAwal = 0;
      }
      totalStok = stokAwal + stokReturn + stokWaste;
    }

    const rowData = [
      kodeBarang, namaBarang, kategori, satuan,
      stokMin, stokAwal, stokMasuk, stokKeluar, stokReturn, stokWaste, totalStok, status, catatan, picBarang
    ];

    if (rowIndexToUpdate > 0) {
      sheet.getRange(rowIndexToUpdate, 1, 1, rowData.length).setValues([rowData]);
    } else {
      sheet.appendRow(rowData);
    }

    return {
      success: true,
      message: isNew ? `Barang baru [${kodeBarang}] berhasil ditambahkan.` : `Data barang [${kodeBarang}] berhasil diperbarui.`,
      kodeBarang: kodeBarang
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Catat Transaksi Stok (Masuk, Keluar, Return, Waste, Transfer)
 * Memperbarui stok MasterBarang secara real-time dan anti-minus!
 */
function saveTransaksi(trxData, sessionToken) {
  const permCheck = assertMenuPermission_(sessionToken, "transaksi", "create");
  if (!permCheck.ok) {
    return { success: false, message: permCheck.message };
  }
  if (permCheck.user) {
    const whCheck = assertWarehouseAccess_(permCheck.user, [trxData.gudangAsal, trxData.gudangTujuan]);
    if (!whCheck.ok) return { success: false, message: whCheck.message };
  }
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
  } catch (e) {
    throw new Error("Database sedang sibuk, silakan ulangi pencatatan transaksi.");
  }

  try {
    const ss = getSpreadsheet();
    const sheetBarang = ss.getSheetByName("MasterBarang");
    const sheetTrx = ss.getSheetByName("TransaksiStok");

    if (!sheetBarang || !sheetTrx) {
      throw new Error("Sheet database tidak lengkap.");
    }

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

    // Cari baris barang di MasterBarang
    const lastRowBarang = sheetBarang.getLastRow();
    if (lastRowBarang < 2) throw new Error("Master barang masih kosong.");

    const codes = sheetBarang.getRange(2, COL_BARANG.KODE + 1, lastRowBarang - 1, 1).getValues();
    let targetRowIndex = -1;
    for (let i = 0; i < codes.length; i++) {
      if (String(codes[i][0]).trim() === kodeBarang) {
        targetRowIndex = i + 2;
        break;
      }
    }

    if (targetRowIndex < 0) {
      throw new Error(`Barang dengan kode [${kodeBarang}] tidak ditemukan.`);
    }

    const currentBarangRow = sheetBarang.getRange(targetRowIndex, 1, 1, sheetBarang.getLastColumn()).getValues()[0];
    const namaBarang = currentBarangRow[COL_BARANG.NAMA];
    let stokMasuk = Number(currentBarangRow[COL_BARANG.STOK_MASUK]) || 0;
    let stokKeluar = Number(currentBarangRow[COL_BARANG.STOK_KELUAR]) || 0;
    let stokReturn = Number(currentBarangRow[COL_BARANG.STOK_RETURN]) || 0;
    let stokWaste = Number(currentBarangRow[COL_BARANG.STOK_WASTE]) || 0;
    const totalStokLama = Number(currentBarangRow[COL_BARANG.TOTAL_STOK]) || 0;
    let stokPusat = Math.max(0, totalStokLama - stokReturn - stokWaste);

    // Tentukan Prefix ID Transaksi
    let prefix = "TRX";
    if (jenis === "Masuk") prefix = "IN";
    else if (jenis === "Keluar") prefix = "OUT";
    else if (jenis === "Return") prefix = "RET";
    else if (jenis === "Waste") prefix = "WST";
    else if (jenis === "Transfer") prefix = "TRF";
    else if (jenis === "Penyesuaian") prefix = "ADJ";

    // Validasi Stok & Mutasi
    if (jenis === "Masuk") {
      // Masuk menambah gudang tujuan (default Gudang Pusat) & kolom fisik StokMasuk
      stokMasuk += qty;
      if (gudangTujuan === "Gudang Return") stokReturn += qty;
      else if (gudangTujuan === "Gudang Waste") stokWaste += qty;
      else stokPusat += qty;
    } else if (jenis === "Keluar") {
      // Keluar mengurangi gudang asal (default Gudang Pusat) & menambah kolom fisik StokKeluar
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
      // Return barang: bisa dari Pusat ke Return, atau langsung masuk ke Return
      if (gudangAsal === "Gudang Pusat") {
        if (stokPusat < qty) throw new Error(`Stok Gudang Pusat tidak cukup untuk diretur! Tersisa ${stokPusat}.`);
        stokPusat -= qty;
      }
      stokReturn += qty;
    } else if (jenis === "Waste") {
      // Waste / Afkir: bisa dari Pusat/Return ke Waste
      if (gudangAsal === "Gudang Pusat") {
        if (stokPusat < qty) throw new Error(`Stok Gudang Pusat tidak cukup untuk dipindah ke Waste! Tersisa ${stokPusat}.`);
        stokPusat -= qty;
      } else if (gudangAsal === "Gudang Return") {
        if (stokReturn < qty) throw new Error(`Stok Gudang Return tidak cukup untuk dipindah ke Waste! Tersisa ${stokReturn}.`);
        stokReturn -= qty;
      }
      stokWaste += qty;
    } else if (jenis === "Transfer") {
      // Transfer antar gudang
      if (gudangAsal === gudangTujuan) {
        throw new Error("Gudang asal dan gudang tujuan tidak boleh sama.");
      }
      // Kurangi asal
      if (gudangAsal === "Gudang Pusat") {
        if (stokPusat < qty) throw new Error(`Stok Gudang Pusat tidak cukup untuk transfer! Tersisa ${stokPusat}.`);
        stokPusat -= qty;
      } else if (gudangAsal === "Gudang Return") {
        if (stokReturn < qty) throw new Error(`Stok Gudang Return tidak cukup untuk transfer! Tersisa ${stokReturn}.`);
        stokReturn -= qty;
      } else if (gudangAsal === "Gudang Waste") {
        if (stokWaste < qty) throw new Error(`Stok Gudang Waste tidak cukup untuk transfer! Tersisa ${stokWaste}.`);
        stokWaste -= qty;
      }

      // Tambah tujuan
      if (gudangTujuan === "Gudang Pusat") stokPusat += qty;
      else if (gudangTujuan === "Gudang Return") stokReturn += qty;
      else if (gudangTujuan === "Gudang Waste") stokWaste += qty;
    }

    const totalStokBaru = stokPusat + stokReturn + stokWaste;

    // Perbarui kolom fisik di sheet MasterBarang
    sheetBarang.getRange(targetRowIndex, COL_BARANG.STOK_MASUK + 1).setValue(stokMasuk);
    sheetBarang.getRange(targetRowIndex, COL_BARANG.STOK_KELUAR + 1).setValue(stokKeluar);
    sheetBarang.getRange(targetRowIndex, COL_BARANG.STOK_RETURN + 1).setValue(stokReturn);
    sheetBarang.getRange(targetRowIndex, COL_BARANG.STOK_WASTE + 1).setValue(stokWaste);
    sheetBarang.getRange(targetRowIndex, COL_BARANG.TOTAL_STOK + 1).setValue(totalStokBaru);

    // Generate ID Transaksi
    const idTransaksi = generateNextId("TransaksiStok", COL_TRX.ID, prefix);
    
    // Ambil tanggal transaksi sebenarnya dari input pengguna (atau fallback waktu saat ini jika kosong)
    let tanggal = "";
    if (trxData && trxData.tanggal) {
      tanggal = normalizeDateTimeString(trxData.tanggal);
    }
    if (!tanggal) {
      tanggal = formatCurrentDateTime();
    }

    const rowTrx = [
      idTransaksi, tanggal, jenis, kodeBarang, namaBarang,
      gudangAsal, gudangTujuan, qty, keterangan, petugas
    ];
    sheetTrx.appendRow(rowTrx);

    return {
      success: true,
      idTransaksi: idTransaksi,
      totalStokSebelum: jenis === "Keluar" ? (totalStokBaru + qty) : totalStokBaru,
      totalStokSesudah: totalStokBaru,
      stokPusatSesudah: stokPusat,
      message: `Transaksi [${idTransaksi}] berhasil disimpan. Stok telah disesuaikan.`
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Simpan Data Cycle Count (Stock Opname) & Auto-Adjust
 */
function saveCycleCount(ccData, sessionToken) {
  const permCheck = assertMenuPermission_(sessionToken, "cyclecount", "create");
  if (!permCheck.ok) {
    return { success: false, message: permCheck.message };
  }
  if (permCheck.user) {
    const whCheck = assertWarehouseAccess_(permCheck.user, ccData && ccData.gudang ? ccData.gudang : "Gudang Pusat");
    if (!whCheck.ok) return { success: false, message: whCheck.message };
  }
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
  } catch (e) {
    throw new Error("Gagal mengunci database untuk Cycle Count. Coba lagi.");
  }

  try {
    const ss = getSpreadsheet();
    const sheetCC = ss.getSheetByName("CycleCount");
    const sheetBarang = ss.getSheetByName("MasterBarang");
    const sheetTrx = ss.getSheetByName("TransaksiStok");

    if (!sheetCC || !sheetBarang || !sheetTrx) {
      throw new Error("Sheet database tidak lengkap.");
    }

    const gudang = String(ccData.gudang || "Gudang Pusat").trim();
    const kodeBarang = String(ccData.kodeBarang || "").trim();
    const stokFisik = Number(ccData.stokFisik);
    const applyAdjustment = Boolean(ccData.applyAdjustment);
    const catatan = String(ccData.catatan || "").trim();

    if (!kodeBarang) throw new Error("Pilih barang untuk cycle count.");
    if (isNaN(stokFisik) || stokFisik < 0) throw new Error("Stok fisik harus berupa angka >= 0.");

    // Cari barang di MasterBarang
    const lastRowBarang = sheetBarang.getLastRow();
    const codes = sheetBarang.getRange(2, COL_BARANG.KODE + 1, lastRowBarang - 1, 1).getValues();
    let targetRowIndex = -1;
    for (let i = 0; i < codes.length; i++) {
      if (String(codes[i][0]).trim() === kodeBarang) {
        targetRowIndex = i + 2;
        break;
      }
    }

    if (targetRowIndex < 0) throw new Error("Barang tidak ditemukan.");

    const rowBarang = sheetBarang.getRange(targetRowIndex, 1, 1, sheetBarang.getLastColumn()).getValues()[0];
    const namaBarang = rowBarang[COL_BARANG.NAMA];
    let stokReturn = Number(rowBarang[COL_BARANG.STOK_RETURN]) || 0;
    let stokWaste = Number(rowBarang[COL_BARANG.STOK_WASTE]) || 0;
    const totalStokLama = Number(rowBarang[COL_BARANG.TOTAL_STOK]) || 0;
    let stokPusat = Math.max(0, totalStokLama - stokReturn - stokWaste);

    let stokSistem = stokPusat;
    let colStokToUpdate = null;

    if (gudang === "Gudang Return") {
      stokSistem = stokReturn;
      colStokToUpdate = COL_BARANG.STOK_RETURN;
    } else if (gudang === "Gudang Waste") {
      stokSistem = stokWaste;
      colStokToUpdate = COL_BARANG.STOK_WASTE;
    }

    const selisih = stokFisik - stokSistem;
    const nilaiSelisihRp = 0;
    const idOpname = generateNextId("CycleCount", COL_CC.ID, "CC");
    const tanggal = formatCurrentDateTime();
    const statusPenyesuaian = applyAdjustment ? "Telah Disesuaikan" : "Draft Audit";

    const rowCC = [
      idOpname, tanggal, gudang, kodeBarang, namaBarang,
      stokSistem, stokFisik, selisih, nilaiSelisihRp, statusPenyesuaian, catatan
    ];
    sheetCC.appendRow(rowCC);

    // Jika opsi Terapkan Penyesuaian aktif, langsung update master barang & log transaksi
    if (applyAdjustment && selisih !== 0) {
      if (gudang === "Gudang Return") stokReturn = stokFisik;
      else if (gudang === "Gudang Waste") stokWaste = stokFisik;
      else stokPusat = stokFisik;

      const totalStokBaru = stokPusat + stokReturn + stokWaste;
      if (colStokToUpdate !== null) {
        sheetBarang.getRange(targetRowIndex, colStokToUpdate + 1).setValue(stokFisik);
      }
      sheetBarang.getRange(targetRowIndex, COL_BARANG.TOTAL_STOK + 1).setValue(totalStokBaru);

      // Log di TransaksiStok
      const idTrx = generateNextId("TransaksiStok", COL_TRX.ID, "ADJ");
      const rowTrx = [
        idTrx, tanggal, "Penyesuaian", kodeBarang, namaBarang,
        selisih < 0 ? gudang : "-",
        selisih > 0 ? gudang : "-",
        Math.abs(selisih),
        `Penyesuaian Cycle Count ${idOpname}. Selisih: ${selisih} unit. ${catatan}`,
        "Opname System"
      ];
      sheetTrx.appendRow(rowTrx);
    }

    return {
      success: true,
      idOpname: idOpname,
      selisih: selisih,
      cycleCountData: {
        idOpname: idOpname,
        gudang: gudang,
        kodeBarang: kodeBarang,
        namaBarang: namaBarang,
        stokSistem: stokSistem,
        stokFisik: stokFisik,
        selisih: selisih,
        statusPenyesuaian: statusPenyesuaian
      },
      message: `Cycle Count [${idOpname}] tersimpan. ${applyAdjustment ? 'Stok sistem telah disesuaikan!' : 'Status: Draft Audit.'}`
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Hapus / Nonaktifkan Barang (Soft Delete)
 */
function deleteBarang(kodeBarang, sessionToken) {
  const permCheck = assertMenuPermission_(sessionToken, "master", "delete");
  if (!permCheck.ok) {
    return { success: false, message: permCheck.message };
  }
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
  } catch (e) {
    throw new Error("Gagal mengunci database.");
  }

  try {
    const ss = getSpreadsheet();
    const sheet = ss.getSheetByName("MasterBarang");
    if (!sheet) throw new Error("Sheet tidak ditemukan.");

    const lastRow = sheet.getLastRow();
    const codes = sheet.getRange(2, COL_BARANG.KODE + 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < codes.length; i++) {
      if (String(codes[i][0]).trim() === kodeBarang) {
        // Set status Nonaktif
        sheet.getRange(i + 2, COL_BARANG.STATUS + 1).setValue("Nonaktif");
        return { success: true, message: `Barang [${kodeBarang}] berhasil dinonaktifkan.` };
      }
    }
    throw new Error("Barang tidak ditemukan.");
  } finally {
    lock.releaseLock();
  }
}

/**
 * ==============================================================================
 * MODUL PICKING LIST & IMPORT PDF TRANSFER REQUEST (MY-STOCK LOGISTICS)
 * ==============================================================================
 */

/**
 * Mengambil Seluruh Data Picking List & Detail Items
 */
function getPickingListData(sessionToken) {
  const sessionUser = getSessionUser(sessionToken);
  if (!sessionUser || !sessionUser.username) {
    return {
      success: false,
      authRequired: true,
      message: "Sesi login tidak valid atau telah berakhir. Silakan login terlebih dahulu."
    };
  }
  const ss = getSpreadsheet();
  const sjMap = buildSuratJalanMap_(ss);
  const sheetPicking = ss.getSheetByName("PickingList");
  const pickingList = [];
  if (sheetPicking && sheetPicking.getLastRow() > 1) {
    const dataPick = sheetPicking.getRange(2, 1, sheetPicking.getLastRow() - 1, sheetPicking.getLastColumn()).getValues();
    for (let i = dataPick.length - 1; i >= 0; i--) {
      const row = dataPick[i];
      if (!row[COL_PICKING.NO_TR]) continue;
      const trKey = String(row[COL_PICKING.NO_TR] || "").trim().toUpperCase();
      pickingList.push({
        noTransferRequest: String(row[COL_PICKING.NO_TR] || ""),
        noSuratJalan: sjMap[trKey] || "",
        tanggal: normalizeDateTimeString(row[COL_PICKING.TANGGAL]),
        project: String(row[COL_PICKING.PROJECT] || ""),
        originBranch: String(row[COL_PICKING.ORIGIN] || ""),
        destinationBranch: String(row[COL_PICKING.DESTINATION] || ""),
        additionalInfo: String(row[COL_PICKING.ADDITIONAL_INFO] || ""),
        totalProduk: Number(row[COL_PICKING.TOTAL_PRODUK]) || 0,
        progressPersen: Number(row[COL_PICKING.PROGRESS]) || 0,
        fulfillmentPersen: Number(row[COL_PICKING.FULFILLMENT]) || 0,
        totalShortage: Number(row[COL_PICKING.TOTAL_SHORTAGE]) || 0,
        statusPicking: String(row[COL_PICKING.STATUS] || "Pending"),
        picPicking: String(row[COL_PICKING.PIC] || "-"),
        createdAt: normalizeDateTimeString(row[COL_PICKING.CREATED_AT]),
        updatedAt: normalizeDateTimeString(row[COL_PICKING.UPDATED_AT]),
        picPacking: String(row[COL_PICKING.PIC_PACKING] || "-"),
        waktuPicking: normalizeDateTimeString(row[COL_PICKING.WAKTU_PICKING]),
        waktuPacking: normalizeDateTimeString(row[COL_PICKING.WAKTU_PACKING]),
        picChecker: String(row[COL_PICKING.PIC_CHECKER] || "-"),
        waktuChecker: normalizeDateTimeString(row[COL_PICKING.WAKTU_CHECKER]),
        lokasiGudang: String(row[COL_PICKING.LOKASI_GUDANG] || row[COL_PICKING.ORIGIN] || "Gudang Pusat"),
        statusPotongStok: String(row[COL_PICKING.STATUS_POTONG_STOK] || (String(row[COL_PICKING.STATUS] || "") === "Finish" ? "SUDAH_DIPOTONG" : "BELUM_DIPOTONG"))
      });
    }
  }

  // 4c. Ambil Log Aktivitas Gudang (History Operasional Terbaru)
  const sheetLog = ss.getSheetByName("LogAktivitasGudang");
  const logAktivitasList = [];
  if (sheetLog && sheetLog.getLastRow() > 1) {
    const startRow = Math.max(2, sheetLog.getLastRow() - 299);
    const numRows = sheetLog.getLastRow() - startRow + 1;
    const dataLog = sheetLog.getRange(startRow, 1, numRows, sheetLog.getLastColumn()).getValues();
    for (let i = dataLog.length - 1; i >= 0; i--) {
      const row = dataLog[i];
      if (!row[COL_LOG_AKTIVITAS.ID] && !row[COL_LOG_AKTIVITAS.NO_TR]) continue;
      logAktivitasList.push({
        idLog: String(row[COL_LOG_AKTIVITAS.ID] || ""),
        timestamp: normalizeDateTimeString(row[COL_LOG_AKTIVITAS.TIMESTAMP]),
        noTransaksi: String(row[COL_LOG_AKTIVITAS.NO_TR] || ""),
        tahap: String(row[COL_LOG_AKTIVITAS.TAHAP] || ""),
        aksi: String(row[COL_LOG_AKTIVITAS.AKSI] || ""),
        petugas: String(row[COL_LOG_AKTIVITAS.PETUGAS] || "-"),
        lokasiGudang: String(row[COL_LOG_AKTIVITAS.LOKASI] || "Gudang Pusat"),
        statusSebelumnya: String(row[COL_LOG_AKTIVITAS.STATUS_LAMA] || "-"),
        statusBaru: String(row[COL_LOG_AKTIVITAS.STATUS_BARU] || "-"),
        catatan: String(row[COL_LOG_AKTIVITAS.CATATAN] || "")
      });
    }
  }

  const sheetDetailPick = ss.getSheetByName("DetailPickingList");
  const detailPickingList = [];
  if (sheetDetailPick && sheetDetailPick.getLastRow() > 1) {
    const dataDet = sheetDetailPick.getRange(2, 1, sheetDetailPick.getLastRow() - 1, sheetDetailPick.getLastColumn()).getValues();
    for (let i = 0; i < dataDet.length; i++) {
      const row = dataDet[i];
      if (!row[COL_DETAIL_PICKING.NO_TR]) continue;
      const qtySiapVal = Number(row[COL_DETAIL_PICKING.QTY_SIAP]) || 0;
      const rawDikemas = row[COL_DETAIL_PICKING.QTY_DIKEMAS];
      const rawLolos = row[COL_DETAIL_PICKING.QTY_LOLOS_CHECKER];
      const qtyDikemasVal = (rawDikemas !== "" && rawDikemas !== null && rawDikemas !== undefined) ? (Number(rawDikemas) || 0) : null;
      const qtyLolosVal = (rawLolos !== "" && rawLolos !== null && rawLolos !== undefined) ? (Number(rawLolos) || 0) : (qtyDikemasVal !== null ? qtyDikemasVal : qtySiapVal);
      detailPickingList.push({
        noTransferRequest: String(row[COL_DETAIL_PICKING.NO_TR] || ""),
        kodeBarang: String(row[COL_DETAIL_PICKING.KODE_BARANG] || ""),
        namaBarang: String(row[COL_DETAIL_PICKING.NAMA_BARANG] || ""),
        satuan: String(row[COL_DETAIL_PICKING.SATUAN] || "Pcs"),
        qtyPermintaan: Number(row[COL_DETAIL_PICKING.QTY_MINTA]) || 0,
        qtyDisiapkan: qtySiapVal,
        progressPersen: Number(row[COL_DETAIL_PICKING.PROGRESS]) || 0,
        statusItem: String(row[COL_DETAIL_PICKING.STATUS] || "Pending"),
        readyStock: Number(row[COL_DETAIL_PICKING.READY_STOCK]) || 0,
        qtyMaksimal: Number(row[COL_DETAIL_PICKING.QTY_MAKSIMAL]) || 0,
        shortage: Number(row[COL_DETAIL_PICKING.SHORTAGE]) || 0,
        fulfillment: Number(row[COL_DETAIL_PICKING.FULFILLMENT]) || 0,
        qtyDikemas: qtyDikemasVal,
        qtyLolosChecker: qtyLolosVal
      });
    }
  }

  return {
    success: true,
    pickingList: pickingList,
    detailPickingList: detailPickingList
  };
}

/**
 * Simpan Hasil Import PDF Transfer Request ke PickingList & DetailPickingList
 * Dilengkapi Anti-Duplikasi Berdasarkan NoTransferRequest
 */
function saveImportPickingList(header, items) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
  } catch (e) {
    throw new Error("Sistem sedang sibuk. Silakan coba beberapa detik lagi.");
  }

  try {
    if (!header || !header.noTransferRequest) {
      return { success: false, message: "Nomor Transfer Request tidak valid." };
    }
    if (!items || items.length === 0) {
      return { success: false, message: "Detail produk kosong. Minimal harus ada 1 produk." };
    }

    const noTR = String(header.noTransferRequest).trim();
    const ss = getSpreadsheet();
    let sheetPicking = ss.getSheetByName("PickingList");
    if (!sheetPicking) {
      setupDatabase();
      sheetPicking = ss.getSheetByName("PickingList");
    }

    // Proteksi Anti-Duplikasi: Cek apakah NoTransferRequest sudah pernah disimpan
    if (sheetPicking.getLastRow() > 1) {
      const existing = sheetPicking.getRange(2, 1, sheetPicking.getLastRow() - 1, 1).getValues();
      for (let i = 0; i < existing.length; i++) {
        if (String(existing[i][0]).trim().toUpperCase() === noTR.toUpperCase()) {
          return {
            success: false,
            message: `Dokumen Transfer Request [${noTR}] sudah pernah diimport sebelumnya. Tidak dapat diimport dua kali!`
          };
        }
      }
    }

    let sheetDetailPick = ss.getSheetByName("DetailPickingList");
    if (!sheetDetailPick) {
      setupDatabase();
      sheetDetailPick = ss.getSheetByName("DetailPickingList");
    }

    // Cocokkan Nama Barang ke MasterBarang untuk melengkapi KodeBarang jika ada
    const sheetBarang = ss.getSheetByName("MasterBarang");
    const nameToCodeMap = {};
    if (sheetBarang && sheetBarang.getLastRow() > 1) {
      const dataBarang = sheetBarang.getRange(2, 1, sheetBarang.getLastRow() - 1, 2).getValues();
      dataBarang.forEach(b => {
        if (b[0] && b[1]) {
          nameToCodeMap[String(b[1]).trim().toLowerCase()] = String(b[0]).trim();
        }
      });
    }

    const nowStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");

    // 1. Simpan Header ke PickingList
    sheetPicking.appendRow([
      noTR,
      header.tanggal || "-",
      header.project || "-",
      header.originBranch || "-",
      header.destinationBranch || "-",
      header.additionalInfo || "-",
      items.length,
      0, // Progress 0%
      "Pending",
      header.picPicking || "-",
      nowStr,
      nowStr,
      0,
      0,
      "-",
      "-",
      "-",
      "-",
      "-",
      header.originBranch || "Gudang Pusat",
      "BELUM_DIPOTONG"
    ]);

    // 2. Simpan Detail Items ke DetailPickingList
    const detailRows = [];
    items.forEach(itm => {
      const nama = String(itm.namaBarang || "").trim();
      const kode = itm.kodeBarang || nameToCodeMap[nama.toLowerCase()] || "";
      const satuan = String(itm.satuan || "Pcs").trim();
      const qtyMinta = Number(itm.qtyPermintaan) || 0;
      detailRows.push([
        noTR,
        kode,
        nama,
        satuan,
        qtyMinta,
        0, // QtyDisiapkan awal 0
        0, // Progress awal 0%
        "Pending"
      ]);
    });

    if (detailRows.length > 0) {
      sheetDetailPick.getRange(sheetDetailPick.getLastRow() + 1, 1, detailRows.length, detailRows[0].length).setValues(detailRows);
    }

    return {
      success: true,
      message: `Dokumen Transfer Request [${noTR}] berhasil diimport sebanyak ${items.length} produk!`,
      noTransferRequest: noTR
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Update Qty Disiapkan, Kalkulasi Persentase per Produk & Overall Progress Bar
 */
function updatePickingProgress(noTransferRequest, itemsUpdate, picPicking) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
  } catch (e) {
    throw new Error("Gagal mengunci database untuk update progress.");
  }

  try {
    const noTR = String(noTransferRequest).trim();
    const ss = getSpreadsheet();
    const sheetDetailPick = ss.getSheetByName("DetailPickingList");
    const sheetPicking = ss.getSheetByName("PickingList");

    if (!sheetDetailPick || !sheetPicking) {
      return { success: false, message: "Sheet Picking List tidak ditemukan." };
    }

    const lastRowDet = sheetDetailPick.getLastRow();
    if (lastRowDet <= 1) {
      return { success: false, message: "Detail item picking masih kosong." };
    }

    const dataDet = sheetDetailPick.getRange(2, 1, lastRowDet - 1, sheetDetailPick.getLastColumn()).getValues();
    const updateMap = {};
    if (Array.isArray(itemsUpdate)) {
      itemsUpdate.forEach(u => {
        updateMap[String(u.namaBarang).trim().toLowerCase()] = Number(u.qtyDisiapkan) || 0;
      });
    }

    let totalPersenSum = 0;
    let matchedCount = 0;

    for (let i = 0; i < dataDet.length; i++) {
      const rowTR = String(dataDet[i][COL_DETAIL_PICKING.NO_TR]).trim();
      if (rowTR.toUpperCase() === noTR.toUpperCase()) {
        matchedCount++;
        const nama = String(dataDet[i][COL_DETAIL_PICKING.NAMA_BARANG]).trim().toLowerCase();
        const qtyMinta = Number(dataDet[i][COL_DETAIL_PICKING.QTY_MINTA]) || 0;
        let qtySiap = updateMap.hasOwnProperty(nama) ? updateMap[nama] : (Number(dataDet[i][COL_DETAIL_PICKING.QTY_SIAP]) || 0);
        if (qtySiap < 0) qtySiap = 0;
        if (qtySiap > qtyMinta) qtySiap = qtyMinta; // Proteksi ketat: Qty disiapkan tidak boleh lebih dari permintaan

        // Hitung progress per produk
        const progress = qtyMinta > 0 ? Math.min(100, Math.round((qtySiap / qtyMinta) * 10000) / 100) : 100;
        const statusItem = progress >= 100 ? "Completed" : (progress > 0 ? "In Progress" : "Pending");

        totalPersenSum += progress;

        const targetRow = i + 2;
        sheetDetailPick.getRange(targetRow, COL_DETAIL_PICKING.QTY_SIAP + 1).setValue(qtySiap);
        sheetDetailPick.getRange(targetRow, COL_DETAIL_PICKING.PROGRESS + 1).setValue(progress);
        sheetDetailPick.getRange(targetRow, COL_DETAIL_PICKING.STATUS + 1).setValue(statusItem);
      }
    }

    // Overall Progress: Rata-rata persentase dari seluruh produk
    const overallProgress = matchedCount > 0 ? Math.round((totalPersenSum / matchedCount) * 100) / 100 : 0;
    let statusPicking = "Pending";
    if (overallProgress >= 100) {
      statusPicking = "Completed";
    } else if (overallProgress > 0) {
      statusPicking = "In Progress";
    }

    // Update Header di sheet PickingList
    const lastRowPick = sheetPicking.getLastRow();
    if (lastRowPick > 1) {
      const dataPick = sheetPicking.getRange(2, 1, lastRowPick - 1, 1).getValues();
      const nowStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
      for (let j = 0; j < dataPick.length; j++) {
        if (String(dataPick[j][0]).trim().toUpperCase() === noTR.toUpperCase()) {
          const hRow = j + 2;
          sheetPicking.getRange(hRow, COL_PICKING.PROGRESS + 1).setValue(overallProgress);
          sheetPicking.getRange(hRow, COL_PICKING.STATUS + 1).setValue(statusPicking);
          if (picPicking) sheetPicking.getRange(hRow, COL_PICKING.PIC + 1).setValue(picPicking);
          sheetPicking.getRange(hRow, COL_PICKING.UPDATED_AT + 1).setValue(nowStr);
          break;
        }
      }
    }

    return {
      success: true,
      message: `Progress Picking [${noTR}] berhasil disimpan (${overallProgress}% - ${statusPicking})!`,
      overallProgress: overallProgress,
      statusPicking: statusPicking
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Hapus Picking List Beserta Seluruh Detail Produknya
 */
function deletePickingList(noTransferRequest, sessionToken) {
  const permCheck = assertMenuPermission_(sessionToken, "picking", "delete");
  if (!permCheck.ok) {
    return { success: false, message: permCheck.message };
  }
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
  } catch (e) {
    throw new Error("Gagal mengunci database.");
  }

  try {
    const noTR = String(noTransferRequest).trim();
    const ss = getSpreadsheet();
    const sheetPicking = ss.getSheetByName("PickingList");
    const sheetDetailPick = ss.getSheetByName("DetailPickingList");

    if (sheetPicking && sheetPicking.getLastRow() > 1) {
      const dataPick = sheetPicking.getRange(2, 1, sheetPicking.getLastRow() - 1, 1).getValues();
      for (let i = dataPick.length - 1; i >= 0; i--) {
        if (String(dataPick[i][0]).trim().toUpperCase() === noTR.toUpperCase()) {
          sheetPicking.deleteRow(i + 2);
        }
      }
    }

    if (sheetDetailPick && sheetDetailPick.getLastRow() > 1) {
      const dataDet = sheetDetailPick.getRange(2, 1, sheetDetailPick.getLastRow() - 1, 1).getValues();
      for (let j = dataDet.length - 1; j >= 0; j--) {
        if (String(dataDet[j][0]).trim().toUpperCase() === noTR.toUpperCase()) {
          sheetDetailPick.deleteRow(j + 2);
        }
      }
    }

    return { success: true, message: `Picking List [${noTR}] berhasil dihapus.` };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Hapus Banyak Picking List Sekaligus Beserta Seluruh Detail Produknya (Batch Delete)
 */
function deleteMultiplePickingLists(trNumbers, sessionToken) {
  const permCheck = assertMenuPermission_(sessionToken, "picking", "delete");
  if (!permCheck.ok) {
    return { success: false, message: permCheck.message };
  }
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
  } catch (e) {
    throw new Error("Gagal mengunci database.");
  }

  try {
    if (!Array.isArray(trNumbers) || trNumbers.length === 0) {
      return { success: false, message: "Tidak ada nomor transaksi yang dipilih untuk dihapus." };
    }

    const trSet = new Set(
      trNumbers
        .map(t => String(t || "").trim().toUpperCase())
        .filter(Boolean)
    );

    if (trSet.size === 0) {
      return { success: false, message: "Daftar nomor transaksi tidak valid." };
    }

    const ss = getSpreadsheet();
    const sheetPicking = ss.getSheetByName("PickingList");
    const sheetDetailPick = ss.getSheetByName("DetailPickingList");
    let deletedHeaders = 0;
    let deletedDetails = 0;

    if (sheetPicking && sheetPicking.getLastRow() > 1) {
      const dataPick = sheetPicking.getRange(2, 1, sheetPicking.getLastRow() - 1, 1).getValues();
      for (let i = dataPick.length - 1; i >= 0; i--) {
        const key = String(dataPick[i][0] || "").trim().toUpperCase();
        if (trSet.has(key)) {
          sheetPicking.deleteRow(i + 2);
          deletedHeaders++;
        }
      }
    }

    if (sheetDetailPick && sheetDetailPick.getLastRow() > 1) {
      const dataDet = sheetDetailPick.getRange(2, 1, sheetDetailPick.getLastRow() - 1, 1).getValues();
      for (let j = dataDet.length - 1; j >= 0; j--) {
        const key = String(dataDet[j][0] || "").trim().toUpperCase();
        if (trSet.has(key)) {
          sheetDetailPick.deleteRow(j + 2);
          deletedDetails++;
        }
      }
    }

    return {
      success: true,
      deletedCount: deletedHeaders,
      deletedDetails: deletedDetails,
      message: `${deletedHeaders} transaksi berhasil dihapus dari Operasional Gudang.`
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Hapus Transaksi & Rollback Stok Otomatis Lintas Gudang (Pusat, Return, Waste)
 */
function deleteTransaksi(idTransaksi, sessionToken) {
  const permCheck = assertMenuPermission_(sessionToken, "transaksi", "delete");
  if (!permCheck.ok) {
    return { success: false, message: permCheck.message };
  }
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
  } catch (e) {
    throw new Error("Gagal mengunci database untuk penghapusan transaksi.");
  }

  try {
    const idTarget = String(idTransaksi || "").trim().toUpperCase();
    if (!idTarget) {
      throw new Error("ID Transaksi tidak valid.");
    }

    const ss = getSpreadsheet();
    const sheetTrx = ss.getSheetByName("TransaksiStok");
    const sheetBarang = ss.getSheetByName("MasterBarang");

    if (!sheetTrx || !sheetBarang) {
      throw new Error("Sheet database TransaksiStok atau MasterBarang tidak ditemukan.");
    }

    const lastRowTrx = sheetTrx.getLastRow();
    if (lastRowTrx <= 1) {
      throw new Error("Data transaksi kosong.");
    }

    // 1. Cari transaksi berdasarkan ID
    const dataTrx = sheetTrx.getRange(2, 1, lastRowTrx - 1, sheetTrx.getLastColumn()).getValues();
    let targetTrxRowIndex = -1;
    let trxRow = null;

    for (let i = 0; i < dataTrx.length; i++) {
      if (String(dataTrx[i][COL_TRX.ID]).trim().toUpperCase() === idTarget) {
        targetTrxRowIndex = i + 2;
        trxRow = dataTrx[i];
        break;
      }
    }

    if (targetTrxRowIndex === -1 || !trxRow) {
      throw new Error(`Transaksi [${idTransaksi}] tidak ditemukan atau sudah dihapus.`);
    }

    const jenis = String(trxRow[COL_TRX.JENIS] || "").trim();
    const kodeBarang = String(trxRow[COL_TRX.KODE_BARANG] || "").trim().toUpperCase();
    const gudangAsal = String(trxRow[COL_TRX.GUDANG_ASAL] || "").trim();
    const gudangTujuan = String(trxRow[COL_TRX.GUDANG_TUJUAN] || "").trim();
    const qty = Number(trxRow[COL_TRX.JUMLAH]) || 0;

    // 2. Cari barang terkait di MasterBarang & lakukan Rollback Stok
    let updatedBarangInfo = null;
    const lastRowBarang = sheetBarang.getLastRow();
    if (lastRowBarang > 1 && kodeBarang) {
      const dataBarang = sheetBarang.getRange(2, 1, lastRowBarang - 1, sheetBarang.getLastColumn()).getValues();
      let targetBarangRow = -1;
      let barangRow = null;

      for (let j = 0; j < dataBarang.length; j++) {
        if (String(dataBarang[j][COL_BARANG.KODE]).trim().toUpperCase() === kodeBarang) {
          targetBarangRow = j + 2;
          barangRow = dataBarang[j];
          break;
        }
      }

      if (targetBarangRow !== -1 && barangRow) {
        let stokMasuk = Number(barangRow[COL_BARANG.STOK_MASUK]) || 0;
        let stokKeluar = Number(barangRow[COL_BARANG.STOK_KELUAR]) || 0;
        let stokReturn = Number(barangRow[COL_BARANG.STOK_RETURN]) || 0;
        let stokWaste = Number(barangRow[COL_BARANG.STOK_WASTE]) || 0;
        const totalStokLama = Number(barangRow[COL_BARANG.TOTAL_STOK]) || 0;
        let stokPusat = Math.max(0, totalStokLama - stokReturn - stokWaste);

        const deductWarehouse = (whName, amount) => {
          if (whName === "Gudang Return") {
            if (stokReturn < amount) throw new Error(`Rollback gagal: Stok Gudang Return saat ini (${stokReturn}) lebih kecil dari jumlah transaksi (${amount}).`);
            stokReturn -= amount;
          } else if (whName === "Gudang Waste") {
            if (stokWaste < amount) throw new Error(`Rollback gagal: Stok Gudang Waste saat ini (${stokWaste}) lebih kecil dari jumlah transaksi (${amount}).`);
            stokWaste -= amount;
          } else if (whName === "Gudang Pusat") {
            if (stokPusat < amount) throw new Error(`Rollback gagal: Stok Gudang Pusat saat ini (${stokPusat}) lebih kecil dari jumlah transaksi (${amount}).`);
            stokPusat -= amount;
          }
        };

        const addWarehouse = (whName, amount) => {
          if (whName === "Gudang Return") stokReturn += amount;
          else if (whName === "Gudang Waste") stokWaste += amount;
          else if (whName === "Gudang Pusat") stokPusat += amount;
        };

        if (jenis === "Masuk") {
          const targetWh = (gudangTujuan === "Gudang Return" || gudangTujuan === "Gudang Waste") ? gudangTujuan : "Gudang Pusat";
          deductWarehouse(targetWh, qty);
          stokMasuk = Math.max(0, stokMasuk - qty);
        } else if (jenis === "Keluar") {
          const sourceWh = (gudangAsal === "Gudang Return" || gudangAsal === "Gudang Waste") ? gudangAsal : "Gudang Pusat";
          addWarehouse(sourceWh, qty);
          stokKeluar = Math.max(0, stokKeluar - qty);
        } else if (jenis === "Return") {
          deductWarehouse("Gudang Return", qty);
          if (gudangAsal === "Gudang Pusat") addWarehouse("Gudang Pusat", qty);
        } else if (jenis === "Waste") {
          deductWarehouse("Gudang Waste", qty);
          if (gudangAsal === "Gudang Pusat" || gudangAsal === "Gudang Return") addWarehouse(gudangAsal, qty);
        } else if (jenis === "Transfer") {
          deductWarehouse(gudangTujuan, qty);
          addWarehouse(gudangAsal, qty);
        } else if (jenis === "Penyesuaian") {
          if (gudangTujuan === "Gudang Pusat" || gudangTujuan === "Gudang Return" || gudangTujuan === "Gudang Waste") {
            deductWarehouse(gudangTujuan, qty);
          } else if (gudangAsal === "Gudang Pusat" || gudangAsal === "Gudang Return" || gudangAsal === "Gudang Waste") {
            addWarehouse(gudangAsal, qty);
          }
        }

        const totalStokBaru = stokPusat + stokReturn + stokWaste;
        sheetBarang.getRange(targetBarangRow, COL_BARANG.STOK_MASUK + 1).setValue(stokMasuk);
        sheetBarang.getRange(targetBarangRow, COL_BARANG.STOK_KELUAR + 1).setValue(stokKeluar);
        sheetBarang.getRange(targetBarangRow, COL_BARANG.STOK_RETURN + 1).setValue(stokReturn);
        sheetBarang.getRange(targetBarangRow, COL_BARANG.STOK_WASTE + 1).setValue(stokWaste);
        sheetBarang.getRange(targetBarangRow, COL_BARANG.TOTAL_STOK + 1).setValue(totalStokBaru);

        updatedBarangInfo = {
          kodeBarang: barangRow[COL_BARANG.KODE],
          stokMasuk: stokMasuk,
          stokKeluar: stokKeluar,
          stokPusat: stokPusat,
          stokReturn: stokReturn,
          stokWaste: stokWaste,
          totalStok: totalStokBaru
        };
      }
    }

    // 3. Hapus baris transaksi dari sheet TransaksiStok
    sheetTrx.deleteRow(targetTrxRowIndex);

    return {
      success: true,
      message: `Transaksi [${idTransaksi}] dihapus & stok berhasil di-rollback otomatis.`,
      updatedBarang: updatedBarangInfo
    };
  } finally {
    lock.releaseLock();
  }
}



/**
 * =========================================================================
 * PICKING LIST v3.0 - PICKING SECURITY, FULFILLMENT & OUTBOUND
 * =========================================================================
 */

/**
 * Hitung Ready Stock aktual per barang dari Master + riwayat Transaksi
 * Formula: stokAwal + totalMasuk - totalKeluar + totalReturn - totalWaste
 */
function getReadyStock(kodeBarang) {
  try {
    const ss = getSpreadsheet();
    const sheetBarang = ss.getSheetByName("MasterBarang");

    if (!sheetBarang) return { readyStock: 0, stokAwal: 0, totalMasuk: 0, totalKeluar: 0, totalReturn: 0, totalWaste: 0 };

    const kode = String(kodeBarang || "").trim().toUpperCase();

    let stokAwal = 0, totalMasuk = 0, totalKeluar = 0, totalReturn = 0, totalWaste = 0, totalStok = 0;
    if (sheetBarang.getLastRow() > 1) {
      const dataBarang = sheetBarang.getRange(2, 1, sheetBarang.getLastRow() - 1, sheetBarang.getLastColumn()).getValues();
      for (let i = 0; i < dataBarang.length; i++) {
        if (String(dataBarang[i][COL_BARANG.KODE] || "").trim().toUpperCase() === kode) {
          stokAwal = Number(dataBarang[i][COL_BARANG.STOK_AWAL]) || 0;
          totalMasuk = Number(dataBarang[i][COL_BARANG.STOK_MASUK]) || 0;
          totalKeluar = Number(dataBarang[i][COL_BARANG.STOK_KELUAR]) || 0;
          totalReturn = Number(dataBarang[i][COL_BARANG.STOK_RETURN]) || 0;
          totalWaste = Number(dataBarang[i][COL_BARANG.STOK_WASTE]) || 0;
          totalStok = Number(dataBarang[i][COL_BARANG.TOTAL_STOK]) || 0;
          break;
        }
      }
    }

    const readyStock = Math.max(0, totalStok - totalReturn - totalWaste);
    return {
      readyStock: readyStock,
      stokAwal: stokAwal,
      totalMasuk: totalMasuk,
      totalKeluar: totalKeluar,
      totalReturn: totalReturn,
      totalWaste: totalWaste
    };
  } catch (e) {
    return { readyStock: 0, stokAwal: 0, totalMasuk: 0, totalKeluar: 0, totalReturn: 0, totalWaste: 0 };
  }
}

/**
 * Simpan Import Picking List v3.0 - dengan Picking Security (Ready Stock check)
 * Override saveImportPickingList yang lama dengan versi baru yang menyimpan kolom tambahan
 */
function saveImportPickingListV3(header, items) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
  } catch (e) {
    throw new Error("Sistem sedang sibuk. Silakan coba beberapa detik lagi.");
  }

  try {
    if (!header || !header.noTransferRequest) {
      return { success: false, message: "Nomor Transfer Request tidak valid." };
    }
    if (!items || items.length === 0) {
      return { success: false, message: "Detail produk kosong. Minimal harus ada 1 produk." };
    }

    const noTR = String(header.noTransferRequest).trim();
    const ss = getSpreadsheet();
    let sheetPicking = ss.getSheetByName("PickingList");
    if (!sheetPicking) {
      setupDatabase();
      sheetPicking = ss.getSheetByName("PickingList");
    }

    // Anti-Duplikasi
    if (sheetPicking.getLastRow() > 1) {
      const existing = sheetPicking.getRange(2, 1, sheetPicking.getLastRow() - 1, 1).getValues();
      for (let i = 0; i < existing.length; i++) {
        if (String(existing[i][0]).trim().toUpperCase() === noTR.toUpperCase()) {
          return {
            success: false,
            message: "Dokumen Transfer Request [" + noTR + "] sudah pernah diimport. Tidak dapat diimport dua kali!"
          };
        }
      }
    }

    let sheetDetailPick = ss.getSheetByName("DetailPickingList");
    if (!sheetDetailPick) {
      setupDatabase();
      sheetDetailPick = ss.getSheetByName("DetailPickingList");
    }

    // Cocokkan nama barang ke kode
    const sheetBarang = ss.getSheetByName("MasterBarang");
    const nameToCodeMap = {};
    if (sheetBarang && sheetBarang.getLastRow() > 1) {
      const dataBarang = sheetBarang.getRange(2, 1, sheetBarang.getLastRow() - 1, 2).getValues();
      dataBarang.forEach(function(b) {
        if (b[0] && b[1]) {
          nameToCodeMap[String(b[1]).trim().toLowerCase()] = String(b[0]).trim();
        }
      });
    }

    const nowStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");

    // Simpan Header ke PickingList
    sheetPicking.appendRow([
      noTR,
      header.tanggal || "-",
      header.project || "-",
      header.originBranch || "-",
      header.destinationBranch || "-",
      header.additionalInfo || "-",
      items.length,
      0,        // Progress 0%
      "Pending",
      header.picPicking || "-",
      nowStr,
      nowStr,
      0,        // Fulfillment 0%
      0,        // Total Shortage
      "-",
      "-",
      "-",
      "-",
      "-",
      header.originBranch || "Gudang Pusat",
      "BELUM_DIPOTONG"
    ]);

    // Simpan Detail Items dengan Picking Security fields
    const detailRows = [];
    let totalShortageAll = 0;
    items.forEach(function(itm) {
      const nama = String(itm.namaBarang || "").trim();
      const kode = itm.kodeBarang || nameToCodeMap[nama.toLowerCase()] || "";
      const satuan = String(itm.satuan || "Pcs").trim();
      const qtyMinta = Number(itm.qtyPermintaan) || 0;

      // Picking Security: hitung ready stock
      const stockInfo = kode ? getReadyStock(kode) : { readyStock: 0 };
      const readyStock = stockInfo.readyStock;
      const qtyMaksimal = Math.min(qtyMinta, readyStock);
      const shortage = Math.max(0, qtyMinta - readyStock);
      totalShortageAll += shortage;

      detailRows.push([
        noTR,
        kode,
        nama,
        satuan,
        qtyMinta,
        0,          // QtyDisiapkan awal 0
        0,          // Progress 0%
        "Pending",
        readyStock,
        qtyMaksimal,
        shortage,
        0           // Fulfillment 0%
      ]);
    });

    if (detailRows.length > 0) {
      sheetDetailPick.getRange(sheetDetailPick.getLastRow() + 1, 1, detailRows.length, detailRows[0].length).setValues(detailRows);
    }

    // Update total shortage di header
    if (sheetPicking.getLastRow() > 1) {
      const dataPick = sheetPicking.getRange(2, 1, sheetPicking.getLastRow() - 1, 1).getValues();
      for (let j = 0; j < dataPick.length; j++) {
        if (String(dataPick[j][0]).trim().toUpperCase() === noTR.toUpperCase()) {
          sheetPicking.getRange(j + 2, COL_PICKING.TOTAL_SHORTAGE + 1).setValue(totalShortageAll);
          break;
        }
      }
    }

    return {
      success: true,
      message: "Transfer Request [" + noTR + "] berhasil diimport (" + items.length + " produk, shortage: " + totalShortageAll + " unit)!",
      noTransferRequest: noTR,
      totalShortage: totalShortageAll
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Update Picking Progress v3.0 - dengan Fulfillment calculation
 * Picking Progress  = qtySiap / qtyMaksimal * 100 (progress tim gudang)
 * Outlet Fulfillment = qtySiap / qtyMinta * 100 (pemenuhan kebutuhan outlet)
 */
function updatePickingProgressV3(noTransferRequest, itemsUpdate, picPicking) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
  } catch (e) {
    throw new Error("Gagal mengunci database untuk update progress.");
  }

  try {
    const noTR = String(noTransferRequest).trim();
    const ss = getSpreadsheet();
    const sheetDetailPick = ss.getSheetByName("DetailPickingList");
    const sheetPicking = ss.getSheetByName("PickingList");

    if (!sheetDetailPick || !sheetPicking) {
      return { success: false, message: "Sheet Picking List tidak ditemukan." };
    }

    const lastRowDet = sheetDetailPick.getLastRow();
    if (lastRowDet <= 1) {
      return { success: false, message: "Detail item picking masih kosong." };
    }

    const dataDet = sheetDetailPick.getRange(2, 1, lastRowDet - 1, sheetDetailPick.getLastColumn()).getValues();

    // Build update map by namaBarang
    const updateMap = {};
    if (Array.isArray(itemsUpdate)) {
      itemsUpdate.forEach(function(u) {
        updateMap[String(u.namaBarang).trim().toLowerCase()] = Number(u.qtyDisiapkan) || 0;
      });
    }

    let totalProgressSum = 0, totalFulfillmentSum = 0, matchedCount = 0;

    for (let i = 0; i < dataDet.length; i++) {
      const rowTR = String(dataDet[i][COL_DETAIL_PICKING.NO_TR]).trim();
      if (rowTR.toUpperCase() !== noTR.toUpperCase()) continue;

      matchedCount++;
      const nama = String(dataDet[i][COL_DETAIL_PICKING.NAMA_BARANG]).trim().toLowerCase();
      const qtyMinta = Number(dataDet[i][COL_DETAIL_PICKING.QTY_MINTA]) || 0;
      const rawQtyMaks = dataDet[i][COL_DETAIL_PICKING.QTY_MAKSIMAL];
      const qtyMaksimal = (rawQtyMaks !== "" && rawQtyMaks !== null && rawQtyMaks !== undefined)
        ? (Number(rawQtyMaks) || 0)
        : qtyMinta;

      const qtySiap = updateMap.hasOwnProperty(nama) ? updateMap[nama] : (Number(dataDet[i][COL_DETAIL_PICKING.QTY_SIAP]) || 0);
      let clampedSiap = qtySiap;
      if (clampedSiap < 0) clampedSiap = 0;
      // PICKING SECURITY: Tidak boleh melebihi qtyMaksimal (min dari qtyMinta & readyStock)
      if (clampedSiap > qtyMaksimal) clampedSiap = qtyMaksimal;
      const itemShortage = Math.max(0, qtyMinta - clampedSiap);

      // Picking Progress: (Jumlah Disiapkan / Total Permintaan) x 100%
      let pickingProgress = 0;
      if (qtyMinta > 0 && clampedSiap > 0) {
        pickingProgress = clampedSiap >= qtyMinta ? 100 : Math.max(1, Math.min(99, Math.round((clampedSiap / qtyMinta) * 100)));
      }
      const fulfillment = qtyMinta > 0 ? Math.min(100, Math.round((clampedSiap / qtyMinta) * 10000) / 100) : 0;

      const statusItem = (qtyMinta > 0 && clampedSiap >= qtyMinta) ? "Completed" : (clampedSiap > 0 ? "In Progress" : "Pending");

      totalProgressSum += pickingProgress;
      totalFulfillmentSum += fulfillment;

      const targetRow = i + 2;
      sheetDetailPick.getRange(targetRow, COL_DETAIL_PICKING.QTY_SIAP + 1).setValue(clampedSiap);
      sheetDetailPick.getRange(targetRow, COL_DETAIL_PICKING.PROGRESS + 1).setValue(pickingProgress);
      sheetDetailPick.getRange(targetRow, COL_DETAIL_PICKING.STATUS + 1).setValue(statusItem);
      sheetDetailPick.getRange(targetRow, COL_DETAIL_PICKING.SHORTAGE + 1).setValue(itemShortage);
      sheetDetailPick.getRange(targetRow, COL_DETAIL_PICKING.FULFILLMENT + 1).setValue(fulfillment);
    }

    const overallProgress = matchedCount > 0 ? Math.round((totalProgressSum / matchedCount) * 100) / 100 : 0;
    const overallFulfillment = matchedCount > 0 ? Math.round((totalFulfillmentSum / matchedCount) * 100) / 100 : 0;

    let statusPicking = "Pending";
    if (overallProgress >= 100) statusPicking = "Completed";
    else if (overallProgress > 0) statusPicking = "In Progress";

    // Update header PickingList
    const lastRowPick = sheetPicking.getLastRow();
    if (lastRowPick > 1) {
      const dataPick = sheetPicking.getRange(2, 1, lastRowPick - 1, 1).getValues();
      const nowStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
      for (let j = 0; j < dataPick.length; j++) {
        if (String(dataPick[j][0]).trim().toUpperCase() === noTR.toUpperCase()) {
          const hRow = j + 2;
          sheetPicking.getRange(hRow, COL_PICKING.PROGRESS + 1).setValue(overallProgress);
          sheetPicking.getRange(hRow, COL_PICKING.STATUS + 1).setValue(statusPicking);
          sheetPicking.getRange(hRow, COL_PICKING.FULFILLMENT + 1).setValue(overallFulfillment);
          if (picPicking) sheetPicking.getRange(hRow, COL_PICKING.PIC + 1).setValue(picPicking);
          sheetPicking.getRange(hRow, COL_PICKING.UPDATED_AT + 1).setValue(nowStr);
          break;
        }
      }
    }

    return {
      success: true,
      message: "Progress [" + noTR + "] tersimpan (" + overallProgress + "% picking, " + overallFulfillment + "% fulfillment)!",
      overallProgress: overallProgress,
      overallFulfillment: overallFulfillment,
      statusPicking: statusPicking
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Execute Outbound - Buat transaksi Keluar dari Picking yang Completed
 * Stok baru dikurangi di sini, bukan saat import atau picking
 */
function executeOutboundLogging(noTransferRequest, petugasOutbound) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
  } catch (e) {
    throw new Error("Gagal mengunci database untuk outbound.");
  }

  try {
    const noTR = String(noTransferRequest).trim();
    const ss = getSpreadsheet();
    const sheetPicking = ss.getSheetByName("PickingList");
    const sheetDetailPick = ss.getSheetByName("DetailPickingList");

    if (!sheetPicking || !sheetDetailPick) {
      return { success: false, message: "Sheet Picking List tidak ditemukan." };
    }

    // Validasi: cari header dan pastikan status Completed
    let headerRow = null;
    let headerData = null;
    if (sheetPicking.getLastRow() > 1) {
      const dataPick = sheetPicking.getRange(2, 1, sheetPicking.getLastRow() - 1, sheetPicking.getLastColumn()).getValues();
      for (let i = 0; i < dataPick.length; i++) {
        if (String(dataPick[i][COL_PICKING.NO_TR]).trim().toUpperCase() === noTR.toUpperCase()) {
          headerRow = i + 2;
          headerData = dataPick[i];
          break;
        }
      }
    }

    if (!headerData) {
      return { success: false, message: "Transfer Request [" + noTR + "] tidak ditemukan." };
    }

    const statusPicking = String(headerData[COL_PICKING.STATUS] || "");
    if (statusPicking !== "Completed") {
      return {
        success: false,
        message: "Outbound hanya bisa dilakukan jika status picking sudah Completed. Status saat ini: " + statusPicking
      };
    }

    // Ambil detail items
    const lastRowDet = sheetDetailPick.getLastRow();
    if (lastRowDet <= 1) {
      return { success: false, message: "Tidak ada item picking yang ditemukan." };
    }

    const dataDet = sheetDetailPick.getRange(2, 1, lastRowDet - 1, sheetDetailPick.getLastColumn()).getValues();
    const destination = String(headerData[COL_PICKING.DESTINATION] || "Gudang Pusat");
    const origin = String(headerData[COL_PICKING.ORIGIN] || "Gudang Pusat");
    const petugas = petugasOutbound || "System";
    const keterangan = "Outbound dari TR: " + noTR;

    let successCount = 0;
    const errors = [];

    dataDet.forEach(function(row) {
      if (String(row[COL_DETAIL_PICKING.NO_TR]).trim().toUpperCase() !== noTR.toUpperCase()) return;
      const qtySiap = Number(row[COL_DETAIL_PICKING.QTY_SIAP]) || 0;
      if (qtySiap <= 0) return;

      const kode = String(row[COL_DETAIL_PICKING.KODE_BARANG] || "");
      if (!kode) return;

      try {
        const trxData = {
          jenisTransaksi: "Keluar",
          kodeBarang: kode,
          gudangAsal: "Gudang Pusat",
          gudangTujuan: destination,
          jumlah: qtySiap,
          keterangan: keterangan,
          petugas: petugas
        };
        const result = saveTransaksi(trxData);
        if (result && result.success) successCount++;
        else errors.push(kode + ": " + (result ? result.message : "Gagal"));
      } catch (e) {
        errors.push(kode + ": " + e.message);
      }
    });

    // Update status picking menjadi "Outbound Done"
    if (headerRow && successCount > 0) {
      const nowStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
      sheetPicking.getRange(headerRow, COL_PICKING.STATUS + 1).setValue("Outbound Done");
      sheetPicking.getRange(headerRow, COL_PICKING.UPDATED_AT + 1).setValue(nowStr);
    }

    if (errors.length > 0 && successCount === 0) {
      return { success: false, message: "Outbound gagal: " + errors.join("; ") };
    }

    return {
      success: true,
      message: "Outbound [" + noTR + "] berhasil! " + successCount + " item diproses ke TransaksiStok." + (errors.length > 0 ? " Warning: " + errors.join(", ") : ""),
      successCount: successCount
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Ambil data Picking List beserta Ready Stock terkini (refresh saat buka workspace)
 */
function getPickingWorkspaceData(noTransferRequest) {
  try {
    const noTR = String(noTransferRequest).trim();
    const ss = getSpreadsheet();
    const sheetDetailPick = ss.getSheetByName("DetailPickingList");

    if (!sheetDetailPick || sheetDetailPick.getLastRow() <= 1) {
      return { success: true, items: [] };
    }

    const dataDet = sheetDetailPick.getRange(2, 1, sheetDetailPick.getLastRow() - 1, sheetDetailPick.getLastColumn()).getValues();
    const items = [];

    dataDet.forEach(function(row) {
      if (String(row[COL_DETAIL_PICKING.NO_TR]).trim().toUpperCase() !== noTR.toUpperCase()) return;
      const kode = String(row[COL_DETAIL_PICKING.KODE_BARANG] || "");
      // Refresh ready stock terkini
      const stockInfo = kode ? getReadyStock(kode) : { readyStock: 0 };
      const qtyMinta = Number(row[COL_DETAIL_PICKING.QTY_MINTA]) || 0;
      const readyStock = stockInfo.readyStock;
      const qtyMaksimal = Math.min(qtyMinta, readyStock);
      const shortage = Math.max(0, qtyMinta - readyStock);

      items.push({
        kodeBarang: kode,
        namaBarang: String(row[COL_DETAIL_PICKING.NAMA_BARANG] || ""),
        satuan: String(row[COL_DETAIL_PICKING.SATUAN] || "Pcs"),
        qtyPermintaan: qtyMinta,
        qtyDisiapkan: Number(row[COL_DETAIL_PICKING.QTY_SIAP]) || 0,
        progressPersen: Number(row[COL_DETAIL_PICKING.PROGRESS]) || 0,
        statusItem: String(row[COL_DETAIL_PICKING.STATUS] || "Pending"),
        readyStock: readyStock,
        qtyMaksimal: qtyMaksimal,
        shortage: shortage,
        fulfillment: Number(row[COL_DETAIL_PICKING.FULFILLMENT]) || 0
      });
    });

    return { success: true, items: items };
  } catch (e) {
    return { success: false, message: e.message, items: [] };
  }
}


/**
 * =========================================================================
 * WORKFLOW GUDANG TERPADU (v3.0.0):
 * IMPORT EXCEL -> PICKING -> PACKING -> CHECKER -> FINISH (SURAT JALAN)
 * =========================================================================
 */

/**
 * 1. Simpan Import Pesanan Excel
 * Kolom Wajib Excel:
 * Transaction Number, Transaction Date, Required Date, Origin, Destination, Product Name, Unit, Qty
 */
function saveImportExcelOrders(orderRows, importedBy, sessionToken) {
  const permCheck = assertMenuPermission_(sessionToken, "picking", "create");
  if (!permCheck.ok) {
    return { success: false, message: permCheck.message };
  }
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
  } catch (e) {
    throw new Error("Sistem sibuk. Silakan coba kembali.");
  }

  try {
    if (!orderRows || !Array.isArray(orderRows) || orderRows.length === 0) {
      return { success: false, message: "Data pesanan Excel kosong." };
    }

    const ss = getSpreadsheet();
    let sheetPicking = ss.getSheetByName("PickingList");
    let sheetDetailPick = ss.getSheetByName("DetailPickingList");
    if (!sheetPicking || !sheetDetailPick) {
      setupDatabase();
      sheetPicking = ss.getSheetByName("PickingList");
      sheetDetailPick = ss.getSheetByName("DetailPickingList");
    }

    // Ambil daftar No TR yang sudah ada untuk proteksi duplikasi
    const existingTRs = new Set();
    if (sheetPicking.getLastRow() > 1) {
      const vals = sheetPicking.getRange(2, 1, sheetPicking.getLastRow() - 1, 1).getValues();
      vals.forEach(r => {
        if (r[0]) existingTRs.add(String(r[0]).trim().toUpperCase());
      });
    }

    // Mapping nama barang ke kode barang dari MasterBarang
    const sheetBarang = ss.getSheetByName("MasterBarang");
    const nameToBarangMap = {};
    if (sheetBarang && sheetBarang.getLastRow() > 1) {
      const bVals = sheetBarang.getRange(2, 1, sheetBarang.getLastRow() - 1, sheetBarang.getLastColumn()).getValues();
      bVals.forEach(b => {
        const kode = String(b[COL_BARANG.KODE] || "").trim();
        const nama = String(b[COL_BARANG.NAMA] || "").trim().toLowerCase();
        const statusBarang = String(b[COL_BARANG.STATUS] || "Aktif").trim().toLowerCase();
        if (nama && statusBarang !== "nonaktif") {
          nameToBarangMap[nama] = {
            kodeBarang: kode,
            satuan: String(b[COL_BARANG.SATUAN] || "Pcs"),
            stokAwal: Number(b[COL_BARANG.STOK_AWAL]) || 0
          };
        }
      });
    }

    // Kelompokkan baris berdasarkan Transaction Number
    const groupedOrders = {};
    const duplicateTrFound = new Set();

    for (let i = 0; i < orderRows.length; i++) {
      const row = orderRows[i];
      const noTR = String(row.transactionNumber || row["Transaction Number"] || "").trim();
      if (!noTR) continue;

      if (existingTRs.has(noTR.toUpperCase())) {
        duplicateTrFound.add(noTR);
        continue;
      }

      if (!groupedOrders[noTR]) {
        groupedOrders[noTR] = {
          noTransferRequest: noTR,
          transactionDate: String(row.transactionDate || row["Transaction Date"] || "").trim(),
          requiredDate: String(row.requiredDate || row["Required Date"] || "").trim(),
          origin: String(row.origin || row["Origin"] || "Gudang Pusat").trim(),
          destination: String(row.destination || row["Destination"] || "").trim(),
          additionalInfo: String(row.additionalInfo || row["Additional Info"] || "").trim(),
          items: []
        };
      }

      const prodName = String(row.productName || row["Product Name"] || "").trim();
      const qtyMinta = Number(row.qty || row["Qty"]) || 0;
      const satuan = String(row.unit || row["Unit"] || "").trim();

      if (prodName && qtyMinta > 0) {
        groupedOrders[noTR].items.push({
          productName: prodName,
          unit: satuan,
          qty: qtyMinta
        });
      }
    }

    const validTRKeys = Object.keys(groupedOrders);
    if (validTRKeys.length === 0) {
      if (duplicateTrFound.size > 0) {
        return {
          success: false,
          message: "Seluruh nomor transaksi dalam file Excel sudah pernah diimport sebelumnya (" + Array.from(duplicateTrFound).join(", ") + ")."
        };
      }
      return { success: false, message: "Tidak ada baris data pesanan valid yang dapat diproses." };
    }

    const nowStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
    const headerRowsToAdd = [];
    const detailRowsToAdd = [];
    let skippedUnregisteredCount = 0;

    validTRKeys.forEach(trKey => {
      const order = groupedOrders[trKey];
      let totalShortageTR = 0;
      let validItemCountTR = 0;

      order.items.forEach(itm => {
        const namaKey = itm.productName.toLowerCase();
        // VALIDASI MASTER DATA: Kecualikan barang yang tidak terdaftar di MasterBarang
        if (!nameToBarangMap.hasOwnProperty(namaKey)) {
          skippedUnregisteredCount++;
          return;
        }
        const bInfo = nameToBarangMap[namaKey];
        const kode = bInfo.kodeBarang;
        const satuanItem = itm.unit || bInfo.satuan || "Pcs";

        // Hitung ready stock real-time
        const stockData = kode ? getReadyStock(kode) : { readyStock: 0 };
        const readyStock = stockData.readyStock;
        const qtyMaks = Math.min(itm.qty, readyStock);
        const shortage = Math.max(0, itm.qty - readyStock);
        totalShortageTR += shortage;
        validItemCountTR++;

        detailRowsToAdd.push([
          trKey,                     // 0: NO_TR
          kode,                      // 1: KODE_BARANG
          itm.productName,           // 2: NAMA_BARANG
          satuanItem,                // 3: SATUAN
          itm.qty,                   // 4: QTY_MINTA
          0,                         // 5: QTY_SIAP (awal 0)
          0,                         // 6: PROGRESS (awal 0)
          "Pending",                 // 7: STATUS (Item status)
          readyStock,                // 8: READY_STOCK
          qtyMaks,                   // 9: QTY_MAKSIMAL
          shortage,                  // 10: SHORTAGE
          0                          // 11: FULFILLMENT (awal 0)
        ]);
      });

      // Jangan buat header PickingList jika tidak ada item terdaftar pada TR ini
      if (validItemCountTR === 0) return;

      headerRowsToAdd.push([
        trKey,                       // 0: NO_TR
        order.transactionDate || nowStr.slice(0, 10), // 1: TANGGAL
        order.requiredDate || "-",   // 2: PROJECT (Required Date / Info)
        order.origin || "Gudang Pusat", // 3: ORIGIN
        order.destination || "-",    // 4: DESTINATION
        order.additionalInfo || "-", // 5: ADDITIONAL_INFO
        validItemCountTR,            // 6: TOTAL_PRODUK (hanya item terdaftar)
        0,                           // 7: PROGRESS
        "Picking",                   // 8: STATUS (Alur: Picking -> Packing -> Checker -> Finish)
        importedBy || "Admin",       // 9: PIC
        nowStr,                      // 10: CREATED_AT
        nowStr,                      // 11: UPDATED_AT
        0,                           // 12: FULFILLMENT
        totalShortageTR,             // 13: TOTAL_SHORTAGE
        "-",                         // 14: PIC_PACKING
        "-",                         // 15: WAKTU_PICKING
        "-",                         // 16: WAKTU_PACKING
        "-",                         // 17: PIC_CHECKER
        "-",                         // 18: WAKTU_CHECKER
        order.origin || "Gudang Pusat", // 19: LOKASI_GUDANG
        "BELUM_DIPOTONG"                // 20: STATUS_POTONG_STOK
      ]);
      appendLogAktivitas(ss, {
        noTransaksi: trKey,
        tahap: "Admin Input",
        aksi: "Order Masuk ke Daftar Picking",
        petugas: importedBy || "Admin",
        lokasiGudang: order.origin || "Gudang Pusat",
        statusSebelumnya: "-",
        statusBaru: "Picking",
        catatan: "Tujuan: " + (order.destination || "-") + " (" + validItemCountTR + " item valid)"
      });
    });

    if (detailRowsToAdd.length === 0) {
      return {
        success: false,
        message: "Tidak ada produk yang terdaftar di Master Data Barang untuk diproses ke Picking."
      };
    }

    if (headerRowsToAdd.length > 0) {
      sheetPicking.getRange(sheetPicking.getLastRow() + 1, 1, headerRowsToAdd.length, headerRowsToAdd[0].length).setValues(headerRowsToAdd);
    }
    if (detailRowsToAdd.length > 0) {
      sheetDetailPick.getRange(sheetDetailPick.getLastRow() + 1, 1, detailRowsToAdd.length, detailRowsToAdd[0].length).setValues(detailRowsToAdd);
    }

    let warningMsg = "";
    if (skippedUnregisteredCount > 0) {
      warningMsg += " (" + skippedUnregisteredCount + " item belum terdaftar di Master Data dikecualikan)";
    }
    if (duplicateTrFound.size > 0) {
      warningMsg += " (" + duplicateTrFound.size + " nomor transaksi duplikat dilewati: " + Array.from(duplicateTrFound).slice(0, 3).join(", ") + ")";
    }

    return {
      success: true,
      message: "Berhasil mengimpor " + headerRowsToAdd.length + " transaksi (" + detailRowsToAdd.length + " item terdaftar) ke alur Picking!" + warningMsg,
      importedCount: headerRowsToAdd.length,
      itemCount: detailRowsToAdd.length,
      skippedUnregisteredCount: skippedUnregisteredCount
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Helper Audit Trail: Mencatat seluruh perpindahan tahap & petugas ke sheet LogAktivitasGudang
 */
function appendLogAktivitas(ss, logData) {
  try {
    let sheetLog = ss.getSheetByName("LogAktivitasGudang");
    if (!sheetLog) {
      sheetLog = ss.insertSheet("LogAktivitasGudang");
      sheetLog.getRange(1, 1, 1, 10).setValues([[
        "IdLog", "Timestamp", "NoTransaksi", "Tahap", "Aksi",
        "Petugas", "LokasiGudang", "StatusSebelumnya", "StatusBaru", "Catatan"
      ]]);
    }
    const now = new Date();
    const tz = Session.getScriptTimeZone() || "Asia/Jakarta";
    const nowStr = Utilities.formatDate(now, tz, "yyyy-MM-dd HH:mm:ss");
    const period = Utilities.formatDate(now, tz, "yyyyMM");
    const seq = Math.max(1, sheetLog.getLastRow());
    const idLog = "LOG-" + period + "-" + String(seq).padStart(4, "0");

    sheetLog.appendRow([
      idLog,
      nowStr,
      String(logData.noTransaksi || "-"),
      String(logData.tahap || "-"),
      String(logData.aksi || "-"),
      String(logData.petugas || "-"),
      String(logData.lokasiGudang || "Gudang Pusat"),
      String(logData.statusSebelumnya || "-"),
      String(logData.statusBaru || "-"),
      String(logData.catatan || "")
    ]);
  } catch (e) {
    Logger.log("appendLogAktivitas warn: " + e.message);
  }
}

/**
 * 2. Update Status Alur Operasional (Picking -> Packing -> Checker -> Finish)
 */
function updateOrderStatusFlow(noTR, nextStatus, picName, notes) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
  } catch (e) {
    throw new Error("Gagal mengunci sheet untuk update status.");
  }

  try {
    const ss = getSpreadsheet();
    const sheetPicking = ss.getSheetByName("PickingList");
    if (!sheetPicking || sheetPicking.getLastRow() <= 1) {
      return { success: false, message: "Data transaksi tidak ditemukan." };
    }

    const trTarget = String(noTR).trim().toUpperCase();
    const dataPick = sheetPicking.getRange(2, 1, sheetPicking.getLastRow() - 1, sheetPicking.getLastColumn()).getValues();
    let targetRow = -1;
    let currentStatus = "";
    let originBranch = "Gudang Pusat";

    for (let i = 0; i < dataPick.length; i++) {
      if (String(dataPick[i][COL_PICKING.NO_TR]).trim().toUpperCase() === trTarget) {
        targetRow = i + 2;
        currentStatus = String(dataPick[i][COL_PICKING.STATUS] || "Picking");
        originBranch = String(dataPick[i][COL_PICKING.LOKASI_GUDANG] || dataPick[i][COL_PICKING.ORIGIN] || "Gudang Pusat");
        break;
      }
    }

    if (targetRow === -1) {
      return { success: false, message: "Nomor Transaksi [" + noTR + "] tidak ditemukan." };
    }

    const nowStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
    sheetPicking.getRange(targetRow, COL_PICKING.STATUS + 1).setValue(nextStatus);
    if (picName) {
      sheetPicking.getRange(targetRow, COL_PICKING.PIC + 1).setValue(picName);
    }
    sheetPicking.getRange(targetRow, COL_PICKING.UPDATED_AT + 1).setValue(nowStr);

    // Catat PIC & Waktu spesifik per tahap
    if (nextStatus === "Packing" && (currentStatus === "Picking" || currentStatus === "Pending")) {
      sheetPicking.getRange(targetRow, COL_PICKING.WAKTU_PICKING + 1).setValue(nowStr);
    } else if (nextStatus === "Checker") {
      if (picName) sheetPicking.getRange(targetRow, COL_PICKING.PIC_PACKING + 1).setValue(picName);
      sheetPicking.getRange(targetRow, COL_PICKING.WAKTU_PACKING + 1).setValue(nowStr);
    } else if (nextStatus === "Finish") {
      if (picName) sheetPicking.getRange(targetRow, COL_PICKING.PIC_CHECKER + 1).setValue(picName);
      sheetPicking.getRange(targetRow, COL_PICKING.WAKTU_CHECKER + 1).setValue(nowStr);
    }

    let logCatatan = notes || "";
    if (nextStatus === "Packing") {
      const sheetDetailPick = ss.getSheetByName("DetailPickingList");
      let sumMinta = 0, sumSiap = 0, sumShortage = 0;
      if (sheetDetailPick && sheetDetailPick.getLastRow() > 1) {
        const dVals = sheetDetailPick.getRange(2, 1, sheetDetailPick.getLastRow() - 1, sheetDetailPick.getLastColumn()).getValues();
        for (let k = 0; k < dVals.length; k++) {
          if (String(dVals[k][COL_DETAIL_PICKING.NO_TR] || "").trim().toUpperCase() !== trTarget) continue;
          const qM = Number(dVals[k][COL_DETAIL_PICKING.QTY_MINTA]) || 0;
          const qS = Number(dVals[k][COL_DETAIL_PICKING.QTY_SIAP]) || 0;
          sumMinta += qM;
          sumSiap += qS;
          sumShortage += Math.max(0, qM - qS);
        }
      }
      logCatatan = "Permintaan: " + sumMinta + " | Picking Ready: " + sumSiap + " | Shortage: " + sumShortage + (notes ? " | " + notes : "");
    }

    appendLogAktivitas(ss, {
      noTransaksi: noTR,
      tahap: currentStatus + " \u2192 " + nextStatus,
      aksi: notes || ("Perpindahan tahap ke " + nextStatus),
      petugas: picName || "-",
      lokasiGudang: originBranch,
      statusSebelumnya: currentStatus,
      statusBaru: nextStatus,
      catatan: logCatatan
    });

    return {
      success: true,
      message: "Status transaksi [" + noTR + "] diperbarui dari " + currentStatus + " menjadi " + nextStatus + "!",
      currentStatus: nextStatus
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * 2b. Simpan Hasil Packing Aktual dengan Validasi PIC Barang & Sesi Login (Tanpa Memotong Stok)
 * @param {string} noTR - Nomor Transaksi
 * @param {Array} packedItems - [{ namaBarang, qtyDikemas }]
 * @param {string} picPacking - Nama petugas packing
 * @param {boolean} finalizeToChecker - false = simpan progress PIC saya saja (tetap Packing), true = selesai & lanjut ke Checker
 * @param {string} sessionToken - Token sesi login dari server
 */
function savePackingProgress(noTR, packedItems, picPacking, finalizeToChecker, sessionToken) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
  } catch (e) {
    throw new Error("Gagal mengunci database untuk menyimpan Packing.");
  }

  try {
    const sessionUser = getSessionUser(sessionToken);
    if (!sessionUser || !sessionUser.username) {
      return { success: false, authRequired: true, message: "Sesi login tidak valid atau telah berakhir. Silakan pilih akun login terlebih dahulu." };
    }

    const trRaw = String(noTR || "").trim();
    const trTarget = trRaw.toUpperCase();
    if (!trTarget) {
      return { success: false, message: "Nomor transaksi tidak valid." };
    }

    const ss = getSpreadsheet();
    const sheetPicking = ss.getSheetByName("PickingList");
    const sheetDetailPick = ss.getSheetByName("DetailPickingList");
    const sheetBarang = ss.getSheetByName("MasterBarang");
    if (!sheetPicking || !sheetDetailPick || sheetPicking.getLastRow() <= 1) {
      return { success: false, message: "Data transaksi Packing tidak ditemukan." };
    }

    const dataPick = sheetPicking.getRange(2, 1, sheetPicking.getLastRow() - 1, sheetPicking.getLastColumn()).getValues();
    let targetRow = -1;
    let currentStatus = "";
    let originBranch = "Gudang Pusat";

    for (let i = 0; i < dataPick.length; i++) {
      if (String(dataPick[i][COL_PICKING.NO_TR] || "").trim().toUpperCase() === trTarget) {
        targetRow = i + 2;
        currentStatus = String(dataPick[i][COL_PICKING.STATUS] || "Packing");
        originBranch = String(dataPick[i][COL_PICKING.LOKASI_GUDANG] || dataPick[i][COL_PICKING.ORIGIN] || "Gudang Pusat");
        break;
      }
    }

    if (targetRow === -1) {
      return { success: false, message: "Nomor Transaksi [" + trRaw + "] tidak ditemukan." };
    }
    if (currentStatus === "Finish") {
      return { success: false, message: "Transaksi [" + trRaw + "] sudah Finish dan tidak dapat diubah." };
    }

    // Peta PIC Barang per SKU dari MasterBarang
    const picByKode = {};
    const picByNama = {};
    if (sheetBarang && sheetBarang.getLastRow() > 1) {
      const bVals = sheetBarang.getRange(2, 1, sheetBarang.getLastRow() - 1, Math.max(sheetBarang.getLastColumn(), 14)).getValues();
      for (let b = 0; b < bVals.length; b++) {
        const k = String(bVals[b][COL_BARANG.KODE] || "").trim().toUpperCase();
        const n = String(bVals[b][COL_BARANG.NAMA] || "").trim().toLowerCase();
        const p = String(bVals[b][COL_BARANG.PIC_BARANG] || "").trim();
        if (k) picByKode[k] = p;
        if (n) picByNama[n] = p;
      }
    }

    const packedMap = {};
    if (Array.isArray(packedItems)) {
      packedItems.forEach(function(item) {
        const key = String(item.namaBarang || "").trim().toLowerCase();
        if (key) packedMap[key] = Number(item.qtyDikemas) || 0;
      });
    }

    const isAdmin = String(sessionUser.role || "").trim().toLowerCase() === "admin";
    const userPicCandidates = [
      String(sessionUser.namaPicBarang || "").trim().toLowerCase(),
      String(sessionUser.namaLengkap || "").trim().toLowerCase(),
      String(sessionUser.username || "").trim().toLowerCase()
    ].filter(function(x) { return x !== "" && x !== "-"; });
    const shouldFinalize = finalizeToChecker !== false;

    let sumMinta = 0, sumSiap = 0, sumShortage = 0, sumDikemas = 0;
    let updatedSkuCount = 0;
    if (sheetDetailPick.getLastRow() > 1) {
      const dataDet = sheetDetailPick.getRange(2, 1, sheetDetailPick.getLastRow() - 1, sheetDetailPick.getLastColumn()).getValues();
      for (let i = 0; i < dataDet.length; i++) {
        if (String(dataDet[i][COL_DETAIL_PICKING.NO_TR] || "").trim().toUpperCase() !== trTarget) continue;

        const kodeKey = String(dataDet[i][COL_DETAIL_PICKING.KODE_BARANG] || "").trim().toUpperCase();
        const namaAsli = String(dataDet[i][COL_DETAIL_PICKING.NAMA_BARANG] || "").trim();
        const namaKey = namaAsli.toLowerCase();
        const qtyMinta = Number(dataDet[i][COL_DETAIL_PICKING.QTY_MINTA]) || 0;
        const qtySiap = Number(dataDet[i][COL_DETAIL_PICKING.QTY_SIAP]) || 0;
        const maxAllowed = Math.min(qtyMinta, qtySiap);
        const shortage = Math.max(0, qtyMinta - qtySiap);

        const rawExistingDikemas = dataDet[i][COL_DETAIL_PICKING.QTY_DIKEMAS];
        const existingDikemas = (rawExistingDikemas !== "" && rawExistingDikemas !== null && rawExistingDikemas !== undefined)
          ? Math.max(0, Math.min(maxAllowed, Number(rawExistingDikemas) || 0))
          : maxAllowed;

        const skuPic = picByKode[kodeKey] || picByNama[namaKey] || "";
        const isOwnerPic = isAdmin || (skuPic !== "" && userPicCandidates.indexOf(skuPic.toLowerCase()) !== -1);

        let qtyDikemas = existingDikemas;
        if (qtySiap <= 0) {
          qtyDikemas = 0;
          if (isOwnerPic) {
            sheetDetailPick.getRange(i + 2, COL_DETAIL_PICKING.QTY_DIKEMAS + 1).setValue(0);
          }
        } else if (packedMap.hasOwnProperty(namaKey)) {
          const requestedQty = Math.max(0, Math.min(maxAllowed, Number(packedMap[namaKey]) || 0));
          if (!isOwnerPic) {
            // Tolak manipulasi jika user non-Admin mencoba mengubah Qty SKU milik PIC lain
            if (requestedQty !== existingDikemas) {
              return {
                success: false,
                message: "Akses ditolak: Akun [" + sessionUser.namaLengkap + "] tidak berhak mengubah Qty Packing SKU [" + namaAsli + "] (PIC: " + (skuPic || "Belum ditetapkan") + ")."
              };
            }
          } else {
            qtyDikemas = requestedQty;
            sheetDetailPick.getRange(i + 2, COL_DETAIL_PICKING.QTY_DIKEMAS + 1).setValue(qtyDikemas);
            updatedSkuCount++;
          }
        } else if (isOwnerPic && (rawExistingDikemas === "" || rawExistingDikemas === null || rawExistingDikemas === undefined)) {
          sheetDetailPick.getRange(i + 2, COL_DETAIL_PICKING.QTY_DIKEMAS + 1).setValue(qtyDikemas);
        }

        sumMinta += qtyMinta;
        sumSiap += qtySiap;
        sumShortage += shortage;
        sumDikemas += qtyDikemas;
      }
    }

    const nowStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
    const picVal = String(sessionUser.namaLengkap || picPacking || "").trim() || "Tim Packing";
    const nextStatus = shouldFinalize ? "Checker" : "Packing";

    sheetPicking.getRange(targetRow, COL_PICKING.STATUS + 1).setValue(nextStatus);
    sheetPicking.getRange(targetRow, COL_PICKING.PIC + 1).setValue(picVal);
    sheetPicking.getRange(targetRow, COL_PICKING.PIC_PACKING + 1).setValue(picVal);
    if (shouldFinalize) {
      sheetPicking.getRange(targetRow, COL_PICKING.WAKTU_PACKING + 1).setValue(nowStr);
    }
    sheetPicking.getRange(targetRow, COL_PICKING.UPDATED_AT + 1).setValue(nowStr);

    appendLogAktivitas(ss, {
      noTransaksi: trRaw,
      tahap: shouldFinalize ? (currentStatus + " \u2192 Checker") : "Packing (Simpan PIC)",
      aksi: shouldFinalize ? "Packing Selesai & Diteruskan ke Checker" : ("Simpan Qty Packing PIC (" + updatedSkuCount + " SKU)"),
      petugas: picVal,
      lokasiGudang: originBranch,
      statusSebelumnya: currentStatus,
      statusBaru: nextStatus,
      catatan: "Permintaan: " + sumMinta + " | Picking Ready: " + sumSiap + " | Shortage: " + sumShortage + " | Masuk Packing: " + sumDikemas
    });

    return {
      success: true,
      message: shouldFinalize
        ? ("Packing [" + trRaw + "] selesai (" + sumDikemas + " unit). Diteruskan ke Checker!")
        : ("Progress Packing PIC [" + picVal + "] tersimpan (" + updatedSkuCount + " SKU). Order tetap di tahap Packing untuk PIC lain."),
      currentStatus: nextStatus,
      finalized: shouldFinalize,
      totalDikemas: sumDikemas
    };
  } finally {
    lock.releaseLock();
  }
}

// ==============================================================================
// MODUL AKUN PENGGUNA, AUTENTIKASI HASHED PASSWORD & MANAJEMEN SESI (v5.0.0)
// ==============================================================================

function hashPassword_(raw, salt) {
  const payload = String(salt || "") + ":" + String(raw || "");
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, payload, Utilities.Charset.UTF_8);
  return bytes.map(function(b) {
    return ("0" + ((b + 256) % 256).toString(16)).slice(-2);
  }).join("");
}

function generateSalt_() {
  return Utilities.getUuid().replace(/-/g, "").slice(0, 16);
}

function ensureMasterUserSheet_(ss) {
  const targetHeaders = [
    "Username", "NamaLengkap", "Role", "NamaPicBarang", "PinHash", "Status",
    "Email", "Salt", "ResetTokenHash", "ResetTokenExpires", "FailedAttempts", "LockedUntil", "UpdatedAt",
    "PermissionsJson", "WarehouseAccess"
  ];
  let sheet = ss.getSheetByName("MasterUser");
  if (!sheet) {
    sheet = ss.insertSheet("MasterUser");
    sheet.getRange(1, 1, 1, targetHeaders.length).setValues([targetHeaders]);
  } else {
    const lastCol = Math.max(sheet.getLastColumn(), 1);
    const existingHeaders = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function(h) { return String(h || "").trim(); });
    if (existingHeaders.length < targetHeaders.length) {
      const toAdd = targetHeaders.slice(existingHeaders.length);
      sheet.getRange(1, existingHeaders.length + 1, 1, toAdd.length).setValues([toAdd]);
    }
  }
  if (sheet.getLastRow() <= 1) {
    const salt = generateSalt_();
    const hash = hashPassword_("admin123", salt);
    sheet.appendRow(["admin", "Administrator", "Admin", "-", hash, "Aktif", "", salt, "", "", 0, "", "", "", '["Semua Gudang"]']);
  } else {
    // Pastikan akun admin yang bermigrasi dari v4.6.0 tanpa hash memiliki password awal ter-hash
    const rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, targetHeaders.length).getValues();
    for (let i = 0; i < rows.length; i++) {
      const uname = String(rows[i][COL_USER.USERNAME] || "").trim().toLowerCase();
      const existingHash = String(rows[i][COL_USER.PIN_HASH] || "").trim();
      if (uname === "admin" && !existingHash) {
        const salt = generateSalt_();
        const hash = hashPassword_("admin123", salt);
        sheet.getRange(i + 2, COL_USER.PIN_HASH + 1).setValue(hash);
        sheet.getRange(i + 2, COL_USER.SALT + 1).setValue(salt);
      }
    }
  }
  return sheet;
}

function getUserListForLogin() {
  const ss = getSpreadsheet();
  const sheet = ensureMasterUserSheet_(ss);
  if (!sheet || sheet.getLastRow() <= 1) {
    return [];
  }
  const rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, Math.max(sheet.getLastColumn(), 15)).getValues();
  const list = [];
  for (let i = 0; i < rows.length; i++) {
    const uname = String(rows[i][COL_USER.USERNAME] || "").trim();
    const st = String(rows[i][COL_USER.STATUS] || "Aktif").trim();
    const roleVal = String(rows[i][COL_USER.ROLE] || "PIC").trim();
    if (!uname) continue;
    list.push({
      username: uname,
      namaLengkap: String(rows[i][COL_USER.NAMA_LENGKAP] || uname).trim(),
      role: roleVal,
      namaPicBarang: String(rows[i][COL_USER.NAMA_PIC_BARANG] || "").trim(),
      email: String(rows[i][COL_USER.EMAIL] || "").trim(),
      status: st,
      permissions: parsePermissionsJson_(roleVal, rows[i][COL_USER.PERMISSIONS_JSON]),
      warehouseAccess: parseWarehouseAccess_(roleVal, rows[i][COL_USER.WAREHOUSE_ACCESS])
    });
  }
  return list;
}

function storeSession_(token, sessionObj) {
  const raw = JSON.stringify(sessionObj);
  try { CacheService.getScriptCache().put("SESSION_" + token, raw, 21600); } catch (e) {}
  try { PropertiesService.getScriptProperties().setProperty("SESSION_" + token, raw); } catch (e) {}
}

function loginWithPassword(identifier, password) {
  const idRaw = String(identifier || "").trim().toLowerCase();
  const pwdRaw = String(password || "");
  if (!idRaw || !pwdRaw) {
    return { success: false, message: "Username/Email dan Password wajib diisi." };
  }

  const lock = LockService.getScriptLock();
  try { lock.waitLock(10000); } catch (e) { throw new Error("Sistem sibuk. Silakan coba kembali."); }

  try {
    const ss = getSpreadsheet();
    const sheet = ensureMasterUserSheet_(ss);
    const totalCols = Math.max(sheet.getLastColumn(), 13);
    const rows = sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, totalCols).getValues() : [];

    let rowIdx = -1;
    let userRow = null;
    for (let i = 0; i < rows.length; i++) {
      const u = String(rows[i][COL_USER.USERNAME] || "").trim().toLowerCase();
      const em = String(rows[i][COL_USER.EMAIL] || "").trim().toLowerCase();
      if ((u && u === idRaw) || (em && em === idRaw)) {
        rowIdx = i + 2;
        userRow = rows[i];
        break;
      }
    }

    if (!userRow) {
      return { success: false, message: "Username/Email atau Password salah." };
    }

    const status = String(userRow[COL_USER.STATUS] || "Aktif").trim();
    if (status.toLowerCase() !== "aktif") {
      return { success: false, message: "Akun Anda berstatus Nonaktif. Hubungi Admin." };
    }

    const nowMs = new Date().getTime();
    const lockedUntil = Number(userRow[COL_USER.LOCKED_UNTIL]) || 0;
    if (lockedUntil > nowMs) {
      const waitMin = Math.ceil((lockedUntil - nowMs) / 60000);
      return {
        success: false,
        locked: true,
        message: "Akun dikunci sementara karena terlalu banyak percobaan login gagal. Coba lagi dalam " + waitMin + " menit."
      };
    }

    const storedHash = String(userRow[COL_USER.PIN_HASH] || "").trim();
    const salt = String(userRow[COL_USER.SALT] || "").trim();
    if (!storedHash) {
      return { success: false, message: "Akun belum memiliki password. Hubungi Admin atau gunakan Lupa Password." };
    }

    const inputHash = hashPassword_(pwdRaw, salt);
    if (inputHash !== storedHash) {
      const nextFails = (Number(userRow[COL_USER.FAILED_ATTEMPTS]) || 0) + 1;
      if (nextFails >= MAX_FAILED_LOGIN_ATTEMPTS) {
        sheet.getRange(rowIdx, COL_USER.FAILED_ATTEMPTS + 1).setValue(0);
        sheet.getRange(rowIdx, COL_USER.LOCKED_UNTIL + 1).setValue(nowMs + LOCKOUT_DURATION_MS);
        return {
          success: false,
          locked: true,
          message: "Terlalu banyak percobaan gagal (" + MAX_FAILED_LOGIN_ATTEMPTS + "x). Akun dikunci selama 15 menit."
        };
      }
      sheet.getRange(rowIdx, COL_USER.FAILED_ATTEMPTS + 1).setValue(nextFails);
      return {
        success: false,
        message: "Username/Email atau Password salah. Sisa percobaan: " + (MAX_FAILED_LOGIN_ATTEMPTS - nextFails) + "."
      };
    }

    // Login berhasil -> reset failed attempts & lock
    sheet.getRange(rowIdx, COL_USER.FAILED_ATTEMPTS + 1).setValue(0);
    sheet.getRange(rowIdx, COL_USER.LOCKED_UNTIL + 1).setValue("");

    const roleLogin = String(userRow[COL_USER.ROLE] || "PIC").trim();
    const userObj = {
      username: String(userRow[COL_USER.USERNAME] || "").trim(),
      namaLengkap: String(userRow[COL_USER.NAMA_LENGKAP] || "").trim(),
      role: roleLogin,
      namaPicBarang: String(userRow[COL_USER.NAMA_PIC_BARANG] || "").trim(),
      email: String(userRow[COL_USER.EMAIL] || "").trim(),
      status: status,
      permissions: parsePermissionsJson_(roleLogin, userRow[COL_USER.PERMISSIONS_JSON]),
      warehouseAccess: parseWarehouseAccess_(roleLogin, userRow[COL_USER.WAREHOUSE_ACCESS])
    };

    const token = Utilities.getUuid();
    storeSession_(token, {
      username: userObj.username,
      namaLengkap: userObj.namaLengkap,
      role: userObj.role,
      namaPicBarang: userObj.namaPicBarang,
      email: userObj.email,
      status: userObj.status,
      permissions: userObj.permissions,
      warehouseAccess: userObj.warehouseAccess,
      loginAt: nowMs,
      lastActivity: nowMs
    });

    return {
      success: true,
      sessionToken: token,
      user: userObj
    };
  } finally {
    lock.releaseLock();
  }
}

function getSessionUser(sessionToken) {
  const tok = String(sessionToken || "").trim();
  if (!tok) return null;

  let raw = null;
  try { raw = CacheService.getScriptCache().get("SESSION_" + tok); } catch (e) {}
  if (!raw) {
    try { raw = PropertiesService.getScriptProperties().getProperty("SESSION_" + tok); } catch (e) {}
  }
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw);
    const nowMs = new Date().getTime();
    const lastAct = Number(parsed.lastActivity || parsed.loginAt) || 0;
    if (!lastAct || (nowMs - lastAct) > SESSION_IDLE_TIMEOUT_MS) {
      logoutUser(tok);
      return null;
    }

    // Sinkronisasi langsung status, role, permission, dan akses gudang terbaru dari MasterUser
    try {
      const ss = getSpreadsheet();
      const sheet = ensureMasterUserSheet_(ss);
      if (sheet && sheet.getLastRow() > 1) {
        const rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, Math.max(sheet.getLastColumn(), 15)).getValues();
        const targetU = String(parsed.username || "").trim().toLowerCase();
        for (let i = 0; i < rows.length; i++) {
          if (String(rows[i][COL_USER.USERNAME] || "").trim().toLowerCase() === targetU) {
            const st = String(rows[i][COL_USER.STATUS] || "Aktif").trim();
            if (st.toLowerCase() !== "aktif") {
              logoutUser(tok);
              return null;
            }
            const rVal = String(rows[i][COL_USER.ROLE] || "PIC").trim();
            parsed.namaLengkap = String(rows[i][COL_USER.NAMA_LENGKAP] || parsed.namaLengkap).trim();
            parsed.role = rVal;
            parsed.namaPicBarang = String(rows[i][COL_USER.NAMA_PIC_BARANG] || parsed.namaPicBarang).trim();
            parsed.email = String(rows[i][COL_USER.EMAIL] || "").trim();
            parsed.status = st;
            parsed.permissions = parsePermissionsJson_(rVal, rows[i][COL_USER.PERMISSIONS_JSON]);
            parsed.warehouseAccess = parseWarehouseAccess_(rVal, rows[i][COL_USER.WAREHOUSE_ACCESS]);
            break;
          }
        }
      }
    } catch (syncErr) {}

    parsed.lastActivity = nowMs;
    storeSession_(tok, parsed);
    return parsed;
  } catch (e) {
    return null;
  }
}

function logoutUser(sessionToken) {
  const tok = String(sessionToken || "").trim();
  if (!tok) return { success: true };
  try { CacheService.getScriptCache().remove("SESSION_" + tok); } catch (e) {}
  try { PropertiesService.getScriptProperties().deleteProperty("SESSION_" + tok); } catch (e) {}
  return { success: true };
}

function requestPasswordReset(email) {
  const emailTarget = String(email || "").trim().toLowerCase();
  if (!emailTarget || emailTarget.indexOf("@") === -1) {
    return { success: false, message: "Masukkan alamat email yang valid." };
  }

  const lock = LockService.getScriptLock();
  try { lock.waitLock(10000); } catch (e) { throw new Error("Sistem sibuk."); }

  try {
    const ss = getSpreadsheet();
    const sheet = ensureMasterUserSheet_(ss);
    const rows = sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, 13).getValues() : [];

    let rowIdx = -1;
    let userRow = null;
    for (let i = 0; i < rows.length; i++) {
      const em = String(rows[i][COL_USER.EMAIL] || "").trim().toLowerCase();
      const st = String(rows[i][COL_USER.STATUS] || "Aktif").trim().toLowerCase();
      if (em && em === emailTarget && st === "aktif") {
        rowIdx = i + 2;
        userRow = rows[i];
        break;
      }
    }

    if (!userRow) {
      return { success: false, message: "Email tidak terdaftar atau akun sedang nonaktif." };
    }

    const code = String(Math.floor(100000 + Math.random() * 900000));
    const salt = String(userRow[COL_USER.SALT] || "").trim() || generateSalt_();
    const codeHash = hashPassword_(code, salt);
    const expiresAt = new Date().getTime() + RESET_CODE_EXPIRY_MS;

    sheet.getRange(rowIdx, COL_USER.SALT + 1).setValue(salt);
    sheet.getRange(rowIdx, COL_USER.RESET_TOKEN_HASH + 1).setValue(codeHash);
    sheet.getRange(rowIdx, COL_USER.RESET_TOKEN_EXPIRES + 1).setValue(expiresAt);

    const namaUser = String(userRow[COL_USER.NAMA_LENGKAP] || userRow[COL_USER.USERNAME] || "Pengguna");
    try {
      MailApp.sendEmail({
        to: emailTarget,
        subject: "[My-Stock YOTTA!] Kode Verifikasi Reset Password",
        body: "Halo " + namaUser + ",\n\n" +
              "Berikut adalah kode verifikasi reset password akun My-Stock Anda:\n\n" +
              "KODE VERIFIKASI: " + code + "\n\n" +
              "Kode ini berlaku selama 15 menit. Jangan berikan kode ini kepada siapa pun.\n" +
              "Jika Anda tidak meminta reset password, abaikan email ini.\n\n" +
              "Salam,\nTim My-Stock YOTTA!"
      });
    } catch (mailErr) {
      return { success: false, message: "Gagal mengirim email verifikasi: " + (mailErr && mailErr.message ? mailErr.message : mailErr) };
    }

    return {
      success: true,
      message: "Kode verifikasi 6 digit telah dikirim ke " + emailTarget + " (berlaku 15 menit)."
    };
  } finally {
    lock.releaseLock();
  }
}

function confirmPasswordReset(email, code, newPassword) {
  const emailTarget = String(email || "").trim().toLowerCase();
  const codeRaw = String(code || "").trim();
  const pwdNew = String(newPassword || "");

  if (!emailTarget || !codeRaw || !pwdNew) {
    return { success: false, message: "Email, kode verifikasi, dan password baru wajib diisi." };
  }
  if (pwdNew.length < 6) {
    return { success: false, message: "Password baru minimal 6 karakter." };
  }

  const lock = LockService.getScriptLock();
  try { lock.waitLock(10000); } catch (e) { throw new Error("Sistem sibuk."); }

  try {
    const ss = getSpreadsheet();
    const sheet = ensureMasterUserSheet_(ss);
    const rows = sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, 13).getValues() : [];

    let rowIdx = -1;
    let userRow = null;
    for (let i = 0; i < rows.length; i++) {
      const em = String(rows[i][COL_USER.EMAIL] || "").trim().toLowerCase();
      if (em && em === emailTarget) {
        rowIdx = i + 2;
        userRow = rows[i];
        break;
      }
    }

    if (!userRow) {
      return { success: false, message: "Email tidak ditemukan." };
    }

    const storedTokenHash = String(userRow[COL_USER.RESET_TOKEN_HASH] || "").trim();
    const expiresAt = Number(userRow[COL_USER.RESET_TOKEN_EXPIRES]) || 0;
    const oldSalt = String(userRow[COL_USER.SALT] || "").trim();
    const nowMs = new Date().getTime();

    if (!storedTokenHash || !expiresAt || nowMs > expiresAt) {
      return { success: false, message: "Kode verifikasi tidak valid atau sudah kedaluwarsa. Minta kode baru." };
    }
    if (hashPassword_(codeRaw, oldSalt) !== storedTokenHash) {
      return { success: false, message: "Kode verifikasi salah." };
    }

    const newSalt = generateSalt_();
    const newHash = hashPassword_(pwdNew, newSalt);
    const nowStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");

    sheet.getRange(rowIdx, COL_USER.PIN_HASH + 1).setValue(newHash);
    sheet.getRange(rowIdx, COL_USER.SALT + 1).setValue(newSalt);
    sheet.getRange(rowIdx, COL_USER.RESET_TOKEN_HASH + 1).setValue("");
    sheet.getRange(rowIdx, COL_USER.RESET_TOKEN_EXPIRES + 1).setValue("");
    sheet.getRange(rowIdx, COL_USER.FAILED_ATTEMPTS + 1).setValue(0);
    sheet.getRange(rowIdx, COL_USER.LOCKED_UNTIL + 1).setValue("");
    sheet.getRange(rowIdx, COL_USER.UPDATED_AT + 1).setValue(nowStr);

    return {
      success: true,
      message: "Password berhasil direset! Silakan login dengan password baru Anda."
    };
  } finally {
    lock.releaseLock();
  }
}

function changeUserPassword(sessionToken, oldPassword, newPassword) {
  const sessionUser = getSessionUser(sessionToken);
  if (!sessionUser || !sessionUser.username) {
    return { success: false, authRequired: true, message: "Sesi login telah berakhir. Silakan login ulang." };
  }

  const pwdOld = String(oldPassword || "");
  const pwdNew = String(newPassword || "");
  if (!pwdOld || !pwdNew) {
    return { success: false, message: "Password lama dan password baru wajib diisi." };
  }
  if (pwdNew.length < 6) {
    return { success: false, message: "Password baru minimal 6 karakter." };
  }
  if (pwdNew === pwdOld) {
    return { success: false, message: "Password baru tidak boleh sama dengan password lama." };
  }

  const lock = LockService.getScriptLock();
  try { lock.waitLock(10000); } catch (e) { throw new Error("Sistem sibuk."); }

  try {
    const ss = getSpreadsheet();
    const sheet = ensureMasterUserSheet_(ss);
    const rows = sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, 13).getValues() : [];

    let rowIdx = -1;
    let userRow = null;
    for (let i = 0; i < rows.length; i++) {
      if (String(rows[i][COL_USER.USERNAME] || "").trim().toLowerCase() === sessionUser.username.toLowerCase()) {
        rowIdx = i + 2;
        userRow = rows[i];
        break;
      }
    }
    if (!userRow) {
      return { success: false, message: "Akun pengguna tidak ditemukan." };
    }

    const oldSalt = String(userRow[COL_USER.SALT] || "").trim();
    const oldHash = String(userRow[COL_USER.PIN_HASH] || "").trim();
    if (hashPassword_(pwdOld, oldSalt) !== oldHash) {
      return { success: false, message: "Password lama tidak sesuai." };
    }

    const newSalt = generateSalt_();
    const newHash = hashPassword_(pwdNew, newSalt);
    const nowStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");

    sheet.getRange(rowIdx, COL_USER.PIN_HASH + 1).setValue(newHash);
    sheet.getRange(rowIdx, COL_USER.SALT + 1).setValue(newSalt);
    sheet.getRange(rowIdx, COL_USER.UPDATED_AT + 1).setValue(nowStr);

    return {
      success: true,
      message: "Password berhasil diperbarui!"
    };
  } finally {
    lock.releaseLock();
  }
}

function saveMasterUser(userData, sessionToken) {
  const sessionUser = getSessionUser(sessionToken);
  if (!sessionUser || String(sessionUser.role || "").toLowerCase() !== "admin") {
    return { success: false, message: "Hanya Admin yang dapat mengelola data akun pengguna." };
  }

  const lock = LockService.getScriptLock();
  try { lock.waitLock(10000); } catch (e) { throw new Error("Database sibuk."); }

  try {
    const ss = getSpreadsheet();
    const sheet = ensureMasterUserSheet_(ss);

    const uname = String(userData.username || "").trim().toLowerCase();
    const nama = String(userData.namaLengkap || "").trim();
    const rawRole = String(userData.role || "PIC").trim();
    const role = rawRole || "PIC";
    const isAdminRole = role.toLowerCase() === "admin";
    const namaPic = isAdminRole ? "-" : nama;
    const status = String(userData.status || "Aktif").trim() === "Nonaktif" ? "Nonaktif" : "Aktif";
    const email = String(userData.email || "").trim().toLowerCase();
    const rawPassword = String(userData.password || "");

    if (!uname || !nama) {
      return { success: false, message: "Username dan Nama Lengkap wajib diisi." };
    }

    if (uname === String(sessionUser.username || "").trim().toLowerCase()) {
      if (status !== "Aktif" || !isAdminRole) {
        return { success: false, message: "Anda tidak dapat menonaktifkan atau menurunkan role akun Anda sendiri." };
      }
    }

    let targetRow = -1;
    let existingRow = null;
    if (sheet.getLastRow() > 1) {
      const vals = sheet.getRange(2, 1, sheet.getLastRow() - 1, Math.max(sheet.getLastColumn(), 15)).getValues();
      for (let i = 0; i < vals.length; i++) {
        if (String(vals[i][0] || "").trim().toLowerCase() === uname) {
          targetRow = i + 2;
          existingRow = vals[i];
          break;
        }
      }
    }

    if (targetRow === -1 && rawPassword.length < 6) {
      return { success: false, message: "Password awal minimal 6 karakter wajib diisi untuk akun baru." };
    }
    if (rawPassword && rawPassword.length < 6) {
      return { success: false, message: "Password minimal 6 karakter." };
    }

    const salt = rawPassword ? generateSalt_() : (existingRow ? String(existingRow[COL_USER.SALT] || "") : generateSalt_());
    const hash = rawPassword ? hashPassword_(rawPassword, salt) : (existingRow ? String(existingRow[COL_USER.PIN_HASH] || "") : "");
    const nowStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");

    const permsObj = userData.permissions
      ? parsePermissionsJson_(role, JSON.stringify(userData.permissions))
      : (existingRow ? parsePermissionsJson_(role, existingRow[COL_USER.PERMISSIONS_JSON]) : getDefaultPermissionsForRole_(role));
    const whArr = userData.warehouseAccess
      ? parseWarehouseAccess_(role, userData.warehouseAccess)
      : (existingRow ? parseWarehouseAccess_(role, existingRow[COL_USER.WAREHOUSE_ACCESS]) : ["Semua Gudang"]);

    const rowArr = [
      uname, nama, role, namaPic, hash, status,
      email, salt,
      existingRow ? existingRow[COL_USER.RESET_TOKEN_HASH] : "",
      existingRow ? existingRow[COL_USER.RESET_TOKEN_EXPIRES] : "",
      0, "", nowStr,
      isAdminRole ? "" : JSON.stringify(permsObj),
      JSON.stringify(whArr)
    ];
    if (targetRow > 0) {
      sheet.getRange(targetRow, 1, 1, rowArr.length).setValues([rowArr]);
    } else {
      sheet.appendRow(rowArr);
    }

    return {
      success: true,
      message: "Akun [" + uname + "] berhasil disimpan.",
      userList: getUserListForLogin()
    };
  } finally {
    lock.releaseLock();
  }
}

function toggleUserStatus(targetUsername, newStatus, sessionToken) {
  const sessionUser = getSessionUser(sessionToken);
  if (!sessionUser || String(sessionUser.role || "").toLowerCase() !== "admin") {
    return { success: false, message: "Hanya Admin yang dapat mengubah status akun." };
  }
  const target = String(targetUsername || "").trim().toLowerCase();
  if (!target) return { success: false, message: "Username target tidak valid." };
  if (target === String(sessionUser.username || "").trim().toLowerCase()) {
    return { success: false, message: "Anda tidak dapat menonaktifkan akun Anda sendiri." };
  }

  const nextStatus = String(newStatus || "").trim() === "Nonaktif" ? "Nonaktif" : "Aktif";
  const lock = LockService.getScriptLock();
  try { lock.waitLock(10000); } catch (e) { throw new Error("Database sibuk."); }
  try {
    const ss = getSpreadsheet();
    const sheet = ensureMasterUserSheet_(ss);
    const rows = sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, Math.max(sheet.getLastColumn(), 15)).getValues() : [];
    for (let i = 0; i < rows.length; i++) {
      if (String(rows[i][COL_USER.USERNAME] || "").trim().toLowerCase() === target) {
        const nowStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
        sheet.getRange(i + 2, COL_USER.STATUS + 1).setValue(nextStatus);
        sheet.getRange(i + 2, COL_USER.UPDATED_AT + 1).setValue(nowStr);
        return {
          success: true,
          message: "Akun [" + target + "] berhasil diubah menjadi " + nextStatus + ".",
          userList: getUserListForLogin()
        };
      }
    }
    return { success: false, message: "Akun [" + target + "] tidak ditemukan." };
  } finally {
    lock.releaseLock();
  }
}

function saveUserPermissions(targetUsername, permissions, warehouseAccess, sessionToken) {
  const sessionUser = getSessionUser(sessionToken);
  if (!sessionUser || String(sessionUser.role || "").toLowerCase() !== "admin") {
    return { success: false, message: "Hanya Admin yang dapat mengatur hak akses karyawan." };
  }
  const target = String(targetUsername || "").trim().toLowerCase();
  if (!target) return { success: false, message: "Username target tidak valid." };
  if (target === String(sessionUser.username || "").trim().toLowerCase()) {
    return { success: false, message: "Pengguna tidak dapat mengubah hak akses miliknya sendiri." };
  }

  const lock = LockService.getScriptLock();
  try { lock.waitLock(10000); } catch (e) { throw new Error("Database sibuk."); }
  try {
    const ss = getSpreadsheet();
    const sheet = ensureMasterUserSheet_(ss);
    const rows = sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, Math.max(sheet.getLastColumn(), 15)).getValues() : [];
    for (let i = 0; i < rows.length; i++) {
      if (String(rows[i][COL_USER.USERNAME] || "").trim().toLowerCase() === target) {
        const roleVal = String(rows[i][COL_USER.ROLE] || "PIC").trim();
        if (roleVal.toLowerCase() === "admin") {
          return { success: false, message: "Akun Administrator selalu memiliki Full Access dan akses Semua Gudang." };
        }
        const normPerms = parsePermissionsJson_(roleVal, JSON.stringify(permissions || {}));
        const normWh = parseWarehouseAccess_(roleVal, warehouseAccess);
        const nowStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
        sheet.getRange(i + 2, COL_USER.PERMISSIONS_JSON + 1).setValue(JSON.stringify(normPerms));
        sheet.getRange(i + 2, COL_USER.WAREHOUSE_ACCESS + 1).setValue(JSON.stringify(normWh));
        sheet.getRange(i + 2, COL_USER.UPDATED_AT + 1).setValue(nowStr);
        return {
          success: true,
          message: "Hak akses & gudang untuk [" + target + "] berhasil diperbarui dan langsung aktif.",
          userList: getUserListForLogin()
        };
      }
    }
    return { success: false, message: "Akun [" + target + "] tidak ditemukan." };
  } finally {
    lock.releaseLock();
  }
}

/**
 * 3. Terbitkan Surat Jalan & Eksekusi Mutasi Stok Keluar
 */
/**
 * Helper: Peta No Transfer Request -> No Surat Jalan permanen dari sheet SuratJalan
 */
function buildSuratJalanMap_(ss) {
  const map = {};
  const sheetSJ = ss.getSheetByName("SuratJalan");
  if (sheetSJ && sheetSJ.getLastRow() > 1) {
    const sjRows = sheetSJ.getRange(2, 1, sheetSJ.getLastRow() - 1, 2).getValues();
    for (let i = 0; i < sjRows.length; i++) {
      const noSJ = String(sjRows[i][0] || "").trim();
      const noTR = String(sjRows[i][1] || "").trim().toUpperCase();
      if (noTR && noSJ) map[noTR] = noSJ;
    }
  }
  return map;
}

/**
 * Helper: Resolusi Kode Gudang Asal untuk penomoran Surat Jalan
 * Contoh: "DC NSD" -> "NSD", "Gudang Pusat" -> "PST"
 */
function resolveKodeGudangSJ_(originName) {
  const raw = String(originName || "").trim().toUpperCase();
  if (!raw || raw === "GUDANG PUSAT" || raw === "PUSAT") return "PST";
  if (raw === "GUDANG RETURN" || raw === "RETURN") return "RET";
  if (raw === "GUDANG WASTE" || raw === "WASTE") return "WST";
  const cleaned = raw.replace(/^(DC|GUDANG|WH)\s+/i, "").trim();
  const tokens = cleaned.split(/\s+/).filter(Boolean);
  const code = (tokens.length > 0 ? tokens[tokens.length - 1] : cleaned).replace(/[^A-Z0-9]/g, "");
  return code || "PST";
}

function generateSuratJalan(suratJalanData, sessionToken) {
  const permCheck = assertMenuPermission_(sessionToken, "picking", "update");
  if (!permCheck.ok) {
    return { success: false, message: permCheck.message };
  }
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
  } catch (e) {
    throw new Error("Gagal mengunci database untuk penerbitan surat jalan.");
  }

  try {
    const noTR = String(suratJalanData.noTransferRequest || "").trim();
    const trTarget = noTR.toUpperCase();
    if (!noTR) {
      return { success: false, message: "Nomor transaksi tidak valid." };
    }

    const ss = getSpreadsheet();
    let sheetSJ = ss.getSheetByName("SuratJalan");
    if (!sheetSJ) {
      sheetSJ = ss.insertSheet("SuratJalan");
      sheetSJ.appendRow([
        "No Surat Jalan", "No Transaksi", "Tanggal Kirim", "Origin", "Destination",
        "Checker", "Driver", "Penerima", "Total Qty", "Created At"
      ]);
    }

    const sheetPicking = ss.getSheetByName("PickingList");
    const sheetDetailPick = ss.getSheetByName("DetailPickingList");

    // ANTI-DOUBLE-DEDUCTION GUARD: Cek apakah TR sudah Finish atau sudah pernah terbit Surat Jalan
    // ANTI-DOUBLE-DEDUCTION GUARD (3 LAPIS PERSISTEN): Cek StatusPotongStok, PropertiesService, dan SuratJalan/Finish
    let pickingRowIdx = -1;
    let pickingOrigin = suratJalanData.origin || "Gudang Pusat";
    let pickingDest = suratJalanData.destination || "-";
    let currentPickingStatus = "";
    let currentStatusPotong = "";
    if (sheetPicking && sheetPicking.getLastRow() > 1) {
      const pVals = sheetPicking.getRange(2, 1, sheetPicking.getLastRow() - 1, sheetPicking.getLastColumn()).getValues();
      for (let i = 0; i < pVals.length; i++) {
        if (String(pVals[i][COL_PICKING.NO_TR] || "").trim().toUpperCase() === trTarget) {
          pickingRowIdx = i + 2;
          currentPickingStatus = String(pVals[i][COL_PICKING.STATUS] || "");
          currentPickingStatus = String(pVals[i][COL_PICKING.STATUS] || "").trim();
          currentStatusPotong = String(pVals[i][COL_PICKING.STATUS_POTONG_STOK] || "").trim().toUpperCase();
          pickingOrigin = String(pVals[i][COL_PICKING.LOKASI_GUDANG] || pVals[i][COL_PICKING.ORIGIN] || pickingOrigin);
          pickingDest = String(pVals[i][COL_PICKING.DESTINATION] || pickingDest);
          break;
        }
      }
    }

    if (currentPickingStatus === "Finish") {
      return {
        success: false,
        alreadyFinished: true,
        message: "Transaksi [" + noTR + "] sudah berstatus Finish. Pengurangan stok tidak boleh dilakukan dua kali."
      };
    }
    const scriptProps = PropertiesService.getScriptProperties();
    const propDeductedSJ = String(scriptProps.getProperty("SJ_DEDUCTED_" + trTarget) || "").trim();

    let existingSJNo = "";
    if (sheetSJ.getLastRow() > 1) {
      const existingSJRows = sheetSJ.getRange(2, 1, sheetSJ.getLastRow() - 1, 2).getValues();
      for (let s = 0; s < existingSJRows.length; s++) {
        if (String(existingSJRows[s][1] || "").trim().toUpperCase() === trTarget) {
          return {
            success: false,
            alreadyFinished: true,
            noSuratJalan: String(existingSJRows[s][0] || ""),
            message: "Surat Jalan untuk [" + noTR + "] sudah diterbitkan (" + existingSJRows[s][0] + "). Pengurangan stok dibatalkan untuk mencegah pengurangan ganda."
          };
          existingSJNo = String(existingSJRows[s][0] || "").trim();
          break;
        }
      }
    }

    if (currentStatusPotong === "SUDAH_DIPOTONG" || propDeductedSJ || currentPickingStatus === "Finish" || existingSJNo) {
      const resolvedSJ = existingSJNo || propDeductedSJ || "";
      return {
        success: false,
        alreadyDeducted: true,
        alreadyFinished: true,
        statusPotongStok: "SUDAH_DIPOTONG",
        noSuratJalan: resolvedSJ,
        message: "Stok untuk order [" + noTR + "] sudah dipotong sebelumnya" + (resolvedSJ ? " (" + resolvedSJ + ")" : "") + ". Pengurangan stok tidak boleh dilakukan dua kali."
      };
    }

    // Generate No Surat Jalan: SJ-[KODE GUDANG]-[YYYYMMDD]-[NOMOR URUT] (Auto Timezone + Counter Permanen)
    const now = new Date();
    const tz = String(suratJalanData.clientTimezone || "").trim() || Session.getScriptTimeZone() || "Asia/Jakarta";
    const rawClientYmd = String(suratJalanData.clientDateYmd || "").trim();
    const ymd = /^\d{8}$/.test(rawClientYmd) ? rawClientYmd : Utilities.formatDate(now, tz, "yyyyMMdd");
    const kodeGudang = resolveKodeGudangSJ_(pickingOrigin);
    const sjPrefix = "SJ-" + kodeGudang + "-" + ymd + "-";

    const props = PropertiesService.getScriptProperties();
    const propKey = "SJ_SEQ_" + kodeGudang + "_" + ymd;
    let maxSeq = Number(props.getProperty(propKey)) || 0;
    if (sheetSJ.getLastRow() > 1) {
      const sjRows = sheetSJ.getRange(2, 1, sheetSJ.getLastRow() - 1, 1).getValues();
      for (let rIdx = 0; rIdx < sjRows.length; rIdx++) {
        const val = String(sjRows[rIdx][0] || "").trim().toUpperCase();
        if (val.indexOf(sjPrefix) === 0) {
          const parsedSeq = parseInt(val.substring(sjPrefix.length), 10);
          if (!isNaN(parsedSeq) && parsedSeq > maxSeq) maxSeq = parsedSeq;
        }
      }
    }
    const nextSeq = maxSeq + 1;
    props.setProperty(propKey, String(nextSeq));

    const noSJ = sjPrefix + String(nextSeq).padStart(3, "0");
    const nowStr = Utilities.formatDate(now, tz, "yyyy-MM-dd HH:mm:ss");
    const localDateDash = ymd.slice(0, 4) + "-" + ymd.slice(4, 6) + "-" + ymd.slice(6, 8);

    // Peta qty lolos checker dari payload frontend
    const lolosByName = {};
    const lolosByKode = {};
    const items = Array.isArray(suratJalanData.items) ? suratJalanData.items : [];
    items.forEach(itm => {
      const qVal = Number(itm.qtyLolosChecker !== undefined ? itm.qtyLolosChecker : (itm.qtyDisiapkan !== undefined ? itm.qtyDisiapkan : itm.qty)) || 0;
      const nKey = String(itm.namaBarang || "").trim().toLowerCase();
      const kKey = String(itm.kodeBarang || "").trim().toUpperCase();
      if (nKey) lolosByName[nKey] = Math.max(0, qVal);
      if (kKey) lolosByKode[kKey] = Math.max(0, qVal);
    });

    // Simpan QTY_LOLOS_CHECKER ke DetailPickingList & siapkan daftar item pengurangan stok
    let sumMinta = 0, sumSiap = 0, sumShortage = 0, sumDikemas = 0, sumLolos = 0;
    const itemsToDeduct = [];
    const detailLolosUpdates = [];
    if (sheetDetailPick && sheetDetailPick.getLastRow() > 1) {
      const dataDet = sheetDetailPick.getRange(2, 1, sheetDetailPick.getLastRow() - 1, sheetDetailPick.getLastColumn()).getValues();
      for (let i = 0; i < dataDet.length; i++) {
        if (String(dataDet[i][COL_DETAIL_PICKING.NO_TR] || "").trim().toUpperCase() !== trTarget) continue;

        const kode = String(dataDet[i][COL_DETAIL_PICKING.KODE_BARANG] || "").trim();
        const nama = String(dataDet[i][COL_DETAIL_PICKING.NAMA_BARANG] || "").trim();
        const nKey = nama.toLowerCase();
        const kKey = kode.toUpperCase();

        const qtyMinta = Number(dataDet[i][COL_DETAIL_PICKING.QTY_MINTA]) || 0;
        const qtySiap = Number(dataDet[i][COL_DETAIL_PICKING.QTY_SIAP]) || 0;
        const rawDikemas = dataDet[i][COL_DETAIL_PICKING.QTY_DIKEMAS];
        const qtyDikemas = (rawDikemas !== "" && rawDikemas !== null && rawDikemas !== undefined) ? (Number(rawDikemas) || 0) : qtySiap;
        const shortage = Math.max(0, qtyMinta - qtySiap);

        let qtyLolos = 0;
        if (qtyDikemas > 0) {
          if (lolosByName.hasOwnProperty(nKey)) qtyLolos = lolosByName[nKey];
          else if (kKey && lolosByKode.hasOwnProperty(kKey)) qtyLolos = lolosByKode[kKey];
          else qtyLolos = qtyDikemas;
          qtyLolos = Math.max(0, Math.min(qtyDikemas, qtyLolos));
        }

        sheetDetailPick.getRange(i + 2, COL_DETAIL_PICKING.QTY_LOLOS_CHECKER + 1).setValue(qtyLolos);
        detailLolosUpdates.push({ rowIdx: i + 2, qtyLolos: qtyLolos });

        sumMinta += qtyMinta;
        sumSiap += qtySiap;
        sumShortage += shortage;
        sumDikemas += qtyDikemas;
        sumLolos += qtyLolos;

        if (kode && qtyLolos > 0) {
          itemsToDeduct.push({ kodeBarang: kode, namaBarang: nama, qtyKirim: qtyLolos });
        }
      }
    }

    const totalQtyKirim = sumLolos;
    const checkerPic = String(suratJalanData.checkerName || "").trim() || "Checker";

    // PRE-VALIDASI ATOMIK: Pastikan seluruh item tersedia & stok cukup SEBELUM mutasi stok apapun
    if (itemsToDeduct.length > 0) {
      const sheetBarang = ss.getSheetByName("MasterBarang");
      if (!sheetBarang || sheetBarang.getLastRow() < 2) {
        return {
          success: false,
          statusPotongStok: "BELUM_DIPOTONG",
          message: "Gagal memotong stok: MasterBarang kosong. Tidak ada stok yang dikurangi."
        };
      }
      const barangRows = sheetBarang.getRange(2, 1, sheetBarang.getLastRow() - 1, sheetBarang.getLastColumn()).getValues();
      const stockMap = {};
      barangRows.forEach(r => {
        const k = String(r[COL_BARANG.KODE] || "").trim();
        if (!k) return;
        const sRet = Number(r[COL_BARANG.STOK_RETURN]) || 0;
        const sWst = Number(r[COL_BARANG.STOK_WASTE]) || 0;
        const sTot = Number(r[COL_BARANG.TOTAL_STOK]) || 0;
        const sPusat = Math.max(0, sTot - sRet - sWst);
        stockMap[k] = {
          nama: String(r[COL_BARANG.NAMA] || k),
          pusat: sPusat,
          ret: sRet,
          wst: sWst
        };
      });

      const reqPerKode = {};
      itemsToDeduct.forEach(itm => {
        reqPerKode[itm.kodeBarang] = (reqPerKode[itm.kodeBarang] || 0) + itm.qtyKirim;
      });

      const validationErrors = [];
      Object.keys(reqPerKode).forEach(kode => {
        const needQty = reqPerKode[kode];
        const info = stockMap[kode];
        if (!info) {
          validationErrors.push("Barang [" + kode + "] tidak ditemukan di MasterBarang");
          return;
        }
        const avail = pickingOrigin === "Gudang Return" ? info.ret : (pickingOrigin === "Gudang Waste" ? info.wst : info.pusat);
        if (avail < needQty) {
          validationErrors.push(info.nama + " (tersedia " + avail + ", butuh " + needQty + ")");
        }
      });

      if (validationErrors.length > 0) {
        return {
          success: false,
          statusPotongStok: "BELUM_DIPOTONG",
          message: "Pemotongan stok dibatalkan agar tidak terjadi pengurangan parsial: " + validationErrors.slice(0, 3).join("; ")
        };
      }
    }

    // Setelah pre-validasi lolos, tulis QTY_LOLOS_CHECKER ke DetailPickingList
    detailLolosUpdates.forEach(upd => {
      sheetDetailPick.getRange(upd.rowIdx, COL_DETAIL_PICKING.QTY_LOLOS_CHECKER + 1).setValue(upd.qtyLolos);
    });

    // Potong Stok secara resmi via saveTransaksi (Keluar) hanya untuk item lolos Checker > 0
    let trxSuccess = 0;
    let totalStokSebelum = 0;
    let totalStokSesudah = 0;
    const stokSnapshots = [];
    itemsToDeduct.forEach(itm => {
      try {
        const resTrx = saveTransaksi({
          jenisTransaksi: "Keluar",
          kodeBarang: itm.kodeBarang,
          gudangAsal: pickingOrigin,
          gudangTujuan: pickingDest,
          jumlah: itm.qtyKirim,
          keterangan: "Surat Jalan " + noSJ + " (TR: " + noTR + ")",
          petugas: checkerPic
        });
        if (resTrx && resTrx.success) {
          trxSuccess++;
          const sb = Number(resTrx.totalStokSebelum) || 0;
          const ssVal = Number(resTrx.totalStokSesudah) || 0;
          totalStokSebelum += sb;
          totalStokSesudah += ssVal;
          stokSnapshots.push(itm.namaBarang + ": " + sb + "->" + ssVal);
        }
      } catch (err) {}
    });
    for (let idx = 0; idx < itemsToDeduct.length; idx++) {
      const itm = itemsToDeduct[idx];
      const resTrx = saveTransaksi({
        jenisTransaksi: "Keluar",
        kodeBarang: itm.kodeBarang,
        gudangAsal: pickingOrigin,
        gudangTujuan: pickingDest,
        jumlah: itm.qtyKirim,
        keterangan: "Surat Jalan " + noSJ + " (TR: " + noTR + ")",
        petugas: checkerPic
      });
      if (!resTrx || !resTrx.success) {
        throw new Error("Gagal memotong stok untuk [" + itm.namaBarang + "].");
      }
      trxSuccess++;
      const sb = Number(resTrx.totalStokSebelum) || 0;
      const ssVal = Number(resTrx.totalStokSesudah) || 0;
      totalStokSebelum += sb;
      totalStokSesudah += ssVal;
      stokSnapshots.push(itm.namaBarang + ": " + sb + "->" + ssVal);
    }

    // Tandai marker persisten bahwa stok untuk TR ini SUDAH DIPOTONG
    scriptProps.setProperty("SJ_DEDUCTED_" + trTarget, noSJ);

    // Simpan ke Sheet SuratJalan
    sheetSJ.appendRow([
      noSJ,
      noTR,
      suratJalanData.tanggalKirim || localDateDash,
      pickingOrigin,
      pickingDest,
      checkerPic,
      suratJalanData.driverName || "-",
      suratJalanData.receiverName || "-",
      totalQtyKirim,
      nowStr
    ]);

    // Perbarui status di sheet PickingList menjadi Finish & catat PIC Checker
    // Perbarui status di sheet PickingList menjadi Finish & StatusPotongStok = SUDAH_DIPOTONG
    if (pickingRowIdx !== -1) {
      sheetPicking.getRange(pickingRowIdx, COL_PICKING.STATUS + 1).setValue("Finish");
      sheetPicking.getRange(pickingRowIdx, COL_PICKING.PIC + 1).setValue(checkerPic);
      sheetPicking.getRange(pickingRowIdx, COL_PICKING.PIC_CHECKER + 1).setValue(checkerPic);
      sheetPicking.getRange(pickingRowIdx, COL_PICKING.WAKTU_CHECKER + 1).setValue(nowStr);
      sheetPicking.getRange(pickingRowIdx, COL_PICKING.UPDATED_AT + 1).setValue(nowStr);
      sheetPicking.getRange(pickingRowIdx, COL_PICKING.STATUS_POTONG_STOK + 1).setValue("SUDAH_DIPOTONG");
    }

    const stokRingkas = stokSnapshots.length > 0
      ? " | Stok: " + totalStokSebelum + " -> " + totalStokSesudah + " [" + stokSnapshots.slice(0, 4).join("; ") + (stokSnapshots.length > 4 ? "; ..." : "") + "]"
      : " | Stok: Tidak ada pengurangan";

    appendLogAktivitas(ss, {
      noTransaksi: noTR,
      tahap: (currentPickingStatus || "Checker") + " \u2192 Finish",
      aksi: "Konfirmasi Checker & Surat Jalan " + noSJ,
      petugas: checkerPic,
      lokasiGudang: pickingOrigin,
      statusSebelumnya: currentPickingStatus || "Checker",
      statusBaru: "Finish",
      catatan: "Tujuan: " + pickingDest + " | Minta: " + sumMinta + " | Picking: " + sumSiap + " | Shortage: " + sumShortage + " | Packing: " + sumDikemas + " | Lolos Checker: " + sumLolos + stokRingkas + " | SJ: " + noSJ
    });

    return {
      success: true,
      statusPotongStok: "SUDAH_DIPOTONG",
      message: "Konfirmasi Checker selesai! Surat Jalan [" + noSJ + "] disimpan & stok dikurangi 1x (" + trxSuccess + " item, total " + totalQtyKirim + " unit).",
      noSuratJalan: noSJ,
      noTransferRequest: noTR,
      totalQty: totalQtyKirim,
      trxSuccess: trxSuccess
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * 4. Simpan Hasil Picking Gabungan (Batch Picking) & Distribusikan ke Setiap TR
 * @param {Array} batchItems - [{ namaBarang, satuan, totalPicked }]
 * @param {Array} trNumbers - daftar No TR yang tergabung dalam batch Picking
 * @param {string} picPicking - nama petugas picking
 * @param {boolean} moveToPacking - jika true, ubah status TR menjadi "Packing"
 */
function saveBatchPickingProgress(batchItems, trNumbers, picPicking, moveToPacking, sessionToken) {
  const permCheck = assertMenuPermission_(sessionToken, "picking", "update");
  if (!permCheck.ok) {
    return { success: false, message: permCheck.message };
  }
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
  } catch (e) {
    throw new Error("Sistem sibuk. Silakan coba kembali.");
  }

  try {
    if (!Array.isArray(batchItems) || !Array.isArray(trNumbers) || trNumbers.length === 0) {
      return { success: false, message: "Data Picking Gabungan tidak valid." };
    }

    const ss = getSpreadsheet();
    const sheetPicking = ss.getSheetByName("PickingList");
    const sheetDetailPick = ss.getSheetByName("DetailPickingList");
    if (!sheetPicking || !sheetDetailPick) {
      return { success: false, message: "Sheet PickingList atau DetailPickingList tidak ditemukan." };
    }

    const trSet = new Set(trNumbers.map(t => String(t || "").trim().toUpperCase()));

    // Peta sisa qty picked per produk+satuan
    const remainingMap = {};
    batchItems.forEach(item => {
      const namaKey = String(item.namaBarang || "").trim().toLowerCase();
      const satKey = String(item.satuan || "").trim().toLowerCase();
      const key = namaKey + "||" + satKey;
      const qtyVal = Math.max(0, Number(item.totalPicked) || 0);
      remainingMap[key] = (remainingMap[key] || 0) + qtyVal;
    });

    const trAgg = {};
    trNumbers.forEach(t => {
      const k = String(t || "").trim().toUpperCase();
      trAgg[k] = { sumMinta: 0, sumMaks: 0, sumSiap: 0 };
    });

    // Alokasikan ke DetailPickingList secara berurutan per TR tanpa melebihi permintaan maupun hasil Picking
    if (sheetDetailPick.getLastRow() > 1) {
      const dataDet = sheetDetailPick.getRange(2, 1, sheetDetailPick.getLastRow() - 1, sheetDetailPick.getLastColumn()).getValues();
      for (let i = 0; i < dataDet.length; i++) {
        const row = dataDet[i];
        const rowTR = String(row[COL_DETAIL_PICKING.NO_TR] || "").trim().toUpperCase();
        if (!trSet.has(rowTR)) continue;

        const namaKey = String(row[COL_DETAIL_PICKING.NAMA_BARANG] || "").trim().toLowerCase();
        const satKey = String(row[COL_DETAIL_PICKING.SATUAN] || "").trim().toLowerCase();
        const key = namaKey + "||" + satKey;

        const qtyMinta = Number(row[COL_DETAIL_PICKING.QTY_MINTA]) || 0;
        const kode = String(row[COL_DETAIL_PICKING.KODE_BARANG] || "").trim();
        const readyStock = kode ? getReadyStock(kode).readyStock : (Number(row[COL_DETAIL_PICKING.READY_STOCK]) || qtyMinta);
        const qtyMaks = Math.min(qtyMinta, readyStock);

        const availPicked = remainingMap.hasOwnProperty(key) ? remainingMap[key] : 0;
        const allocated = Math.min(qtyMaks, availPicked);
        if (remainingMap.hasOwnProperty(key)) {
          remainingMap[key] = Math.max(0, availPicked - allocated);
        }

        let pickingProgress = 0;
        if (qtyMinta > 0 && allocated > 0) {
          pickingProgress = allocated >= qtyMinta ? 100 : Math.max(1, Math.min(99, Math.round((allocated / qtyMinta) * 100)));
        }
        const fulfillment = qtyMinta > 0 ? Math.min(100, Math.round((allocated / qtyMinta) * 100)) : 0;
        const statusItem = (qtyMinta > 0 && allocated >= qtyMinta) ? "Selesai" : (allocated > 0 ? "Proses" : "Pending");

        const targetRow = i + 2;
        sheetDetailPick.getRange(targetRow, COL_DETAIL_PICKING.QTY_SIAP + 1).setValue(allocated);
        sheetDetailPick.getRange(targetRow, COL_DETAIL_PICKING.PROGRESS + 1).setValue(pickingProgress);
        sheetDetailPick.getRange(targetRow, COL_DETAIL_PICKING.STATUS + 1).setValue(statusItem);
        sheetDetailPick.getRange(targetRow, COL_DETAIL_PICKING.READY_STOCK + 1).setValue(readyStock);
        sheetDetailPick.getRange(targetRow, COL_DETAIL_PICKING.QTY_MAKSIMAL + 1).setValue(qtyMaks);
        sheetDetailPick.getRange(targetRow, COL_DETAIL_PICKING.SHORTAGE + 1).setValue(Math.max(0, qtyMinta - allocated));
        sheetDetailPick.getRange(targetRow, COL_DETAIL_PICKING.FULFILLMENT + 1).setValue(fulfillment);

        if (trAgg[rowTR]) {
          trAgg[rowTR].sumMinta += qtyMinta;
          trAgg[rowTR].sumMaks += qtyMaks;
          trAgg[rowTR].sumSiap += allocated;
        }
      }
    }

    // Update Header PickingList untuk setiap TR dalam batch
    const nowStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
    let updatedCount = 0;
    if (sheetPicking.getLastRow() > 1) {
      const dataPick = sheetPicking.getRange(2, 1, sheetPicking.getLastRow() - 1, sheetPicking.getLastColumn()).getValues();
      for (let j = 0; j < dataPick.length; j++) {
        const rowTR = String(dataPick[j][COL_PICKING.NO_TR] || "").trim().toUpperCase();
        if (!trSet.has(rowTR)) continue;

        const agg = trAgg[rowTR] || { sumMinta: 0, sumMaks: 0, sumSiap: 0 };
        let overallProgress = 0;
        if (agg.sumMinta > 0 && agg.sumSiap > 0) {
          overallProgress = agg.sumSiap >= agg.sumMinta ? 100 : Math.max(1, Math.min(99, Math.round((agg.sumSiap / agg.sumMinta) * 100)));
        }
        const overallFulfillment = agg.sumMinta > 0 ? Math.min(100, Math.round((agg.sumSiap / agg.sumMinta) * 100)) : 0;
        const hRow = j + 2;

        sheetPicking.getRange(hRow, COL_PICKING.PROGRESS + 1).setValue(overallProgress);
        sheetPicking.getRange(hRow, COL_PICKING.FULFILLMENT + 1).setValue(overallFulfillment);
        if (moveToPacking) {
          sheetPicking.getRange(hRow, COL_PICKING.STATUS + 1).setValue("Packing");
          sheetPicking.getRange(hRow, COL_PICKING.WAKTU_PICKING + 1).setValue(nowStr);
          appendLogAktivitas(ss, {
            noTransaksi: String(dataPick[j][COL_PICKING.NO_TR] || rowTR),
            tahap: "Picking \u2192 Packing",
            aksi: "Picking Gabungan Selesai",
            petugas: picPicking || "Tim Picking",
            lokasiGudang: String(dataPick[j][COL_PICKING.LOKASI_GUDANG] || dataPick[j][COL_PICKING.ORIGIN] || "Gudang Pusat"),
            statusSebelumnya: String(dataPick[j][COL_PICKING.STATUS] || "Picking"),
            statusBaru: "Packing",
            catatan: "Permintaan: " + agg.sumMinta + " | Picking Ready: " + agg.sumSiap + " | Shortage: " + Math.max(0, agg.sumMinta - agg.sumSiap) + " (" + overallProgress + "%)"
          });
        }
        if (picPicking) {
          sheetPicking.getRange(hRow, COL_PICKING.PIC + 1).setValue(picPicking);
        }
        sheetPicking.getRange(hRow, COL_PICKING.UPDATED_AT + 1).setValue(nowStr);
        updatedCount++;
      }
    }

    return {
      success: true,
      message: moveToPacking
        ? "Picking Gabungan selesai! " + updatedCount + " transaksi otomatis dibagi ke tahap Packing."
        : "Progress Picking Gabungan berhasil disimpan (" + updatedCount + " transaksi).",
      updatedCount: updatedCount
    };
  } finally {
    lock.releaseLock();
  }
}

