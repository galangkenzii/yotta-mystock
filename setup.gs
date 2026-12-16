/**
 * ==============================================================================
 * MY-STOCK: WAREHOUSE MANAGEMENT SYSTEM
 * Berkas: setup.gs
 * Fungsi: Inisialisasi Database, Pembuatan Sheet, Kolom Baku & Sample Data.
 * Standar: Safe Migration (Idempoten & Non-Destruktif), Tanpa Underscore di Nama Sheet.
 * ==============================================================================
 */

/**
 * Konfigurasi Skema Database My-Stock
 */
const SCHEMA_CONFIG = {
  MasterBarang: {
    headers: [
      "KodeBarang", "NamaBarang", "Kategori", "Satuan",
      "StokMin", "StokAwal", "StokMasuk", "StokKeluar", "StokReturn", "StokWaste", "TotalStok", "Status", "Catatan", "PicBarang"
    ],
    sampleData: [
      ["BRG-001", "Kopi Arabika Gayo 250gr", "Bahan Baku", "Pack", 10, 37, 0, 5, 2, 0, 34, "Aktif", "Kualitas Grade A - Batch Fresh", ""],
      ["BRG-002", "Cup Sealer 16oz Sablon", "Kemasan", "Pcs", 150, 135, 0, 0, 10, 5, 150, "Aktif", "Mendekati stok minimum pusat", ""],
      ["BRG-003", "Sirup Karamel Premium 750ml", "Bahan Baku", "Botol", 6, 2, 0, 0, 0, 0, 2, "Aktif", "Kritis! Segera pesan ke supplier", ""],
      ["BRG-004", "Sedotan Steril Paper Black", "Kemasan", "Pack", 20, 2, 0, 0, 0, 2, 4, "Aktif", "Stok gudang pusat habis", ""],
      ["BRG-005", "Susu UHT Fresh Full Cream 1L", "Bahan Baku", "Dus", 8, 25, 20, 0, 1, 0, 46, "Aktif", "Stok aman dan perputaran cepat", ""],
      ["BRG-006", "Bubuk Dark Choco Blend 1kg", "Bahan Baku", "Kg", 5, 15, 0, 0, 0, 1, 16, "Aktif", "Aman untuk 2 minggu ke depan", ""],
      ["BRG-007", "Paper Bag Kraft Medium", "Kemasan", "Pcs", 100, 325, 0, 0, 5, 0, 330, "Aktif", "Stok aman", ""]
    ]
  },
  TransaksiStok: {
    headers: [
      "IdTransaksi", "Tanggal", "JenisTransaksi", "KodeBarang", "NamaBarang",
      "GudangAsal", "GudangTujuan", "Jumlah", "Keterangan", "Petugas"
    ],
    sampleData: [
      ["IN-202611-001", "2026-11-20 09:15", "Masuk", "BRG-001", "Kopi Arabika Gayo 250gr", "-", "Gudang Pusat", 40, "Penerimaan PO #PO-8812 dari Supplier Gayo", "Owner"],
      ["OUT-202611-001", "2026-11-21 13:40", "Keluar", "BRG-001", "Kopi Arabika Gayo 250gr", "Gudang Pusat", "-", 5, "Penggunaan operasional harian", "Owner"],
      ["TRF-202611-001", "2026-11-22 10:20", "Transfer", "BRG-001", "Kopi Arabika Gayo 250gr", "Gudang Pusat", "Gudang Return", 2, "Retur kemasan kembung/cacat sealer", "Owner"],
      ["WST-202611-001", "2026-11-22 11:00", "Waste", "BRG-002", "Cup Sealer 16oz Sablon", "Gudang Pusat", "Gudang Waste", 5, "Pecah saat pengiriman logistik", "Owner"],
      ["IN-202611-002", "2026-11-23 08:30", "Masuk", "BRG-005", "Susu UHT Fresh Full Cream 1L", "-", "Gudang Pusat", 20, "Restock mingguan", "Owner"]
    ]
  },
  CycleCount: {
    headers: [
      "IdOpname", "Tanggal", "Gudang", "KodeBarang", "NamaBarang",
      "StokSistem", "StokFisik", "Selisih", "NilaiSelisihRp", "StatusPenyesuaian", "Catatan"
    ],
    sampleData: [
      ["CC-202611-001", "2026-11-22 17:00", "Gudang Pusat", "BRG-001", "Kopi Arabika Gayo 250gr", 35, 35, 0, 0, "Telah Disesuaikan", "Opname berkala mingguan - Klop"],
      ["CC-202611-002", "2026-11-22 17:15", "Gudang Pusat", "BRG-002", "Cup Sealer 16oz Sablon", 125, 120, -5, -2250, "Telah Disesuaikan", "Penyusutan fisik 5 pcs telah disesuaikan"]
    ]
  },
  MasterKategori: {
    headers: ["NamaKategori"],
    sampleData: [
      ["Bahan Baku"],
      ["Kemasan"],
      ["Perlengkapan"],
      ["Produk Jadi"],
      ["Lain-lain"]
    ]
  },
  MasterSatuan: {
    headers: ["NamaSatuan"],
    sampleData: [
      ["Pcs"],
      ["Pack"],
      ["Botol"],
      ["Dus"],
      ["Kg"],
      ["Gram"],
      ["Liter"],
      ["Roll"]
    ]
  },
  PickingList: {
    headers: [
      "NoTransferRequest", "Tanggal", "Project", "OriginBranch", "DestinationBranch",
      "AdditionalInfo", "TotalProduk", "ProgressPersen", "StatusPicking", "PicPicking", "CreatedAt", "UpdatedAt",
      "FulfillmentPersen", "TotalShortage", "PicPacking", "WaktuPicking", "WaktuPacking", "PicChecker", "WaktuChecker", "LokasiGudang", "StatusPotongStok"
    ],
    sampleData: [
      [
        "TF202611120006", "12/Nov/2026", "Orderan Harian", "DC NSD", "G-Core Mamuju Jendral Sudirman",
        "Orderan Harian Food tgl 12 - Mamuju", 5, 0, "Picking", "-", "2026-11-26 08:35", "2026-11-26 08:35",
        0, 0, "-", "-", "-", "-", "-", "Gudang Pusat", "BELUM_DIPOTONG"
      ]
    ]
  },
  DetailPickingList: {
    headers: [
      "NoTransferRequest", "KodeBarang", "NamaBarang", "Satuan", "QtyPermintaan",
      "QtyDisiapkan", "ProgressPersen", "StatusItem", "ReadyStock", "QtyMaksimal",
      "Shortage", "FulfillmentPersen", "QtyDikemas", "QtyLolosChecker"
    ],
    sampleData: [
      ["TF202611120006", "BRG-003", "Cireng Beku Isi 10 pcs", "PACK", 145, 0, 0, "Pending", 0, 0, 0, 0, 0, 0],
      ["TF202611120006", "BRG-006", "Kentang Crinkle 2,5 Kg", "BUNGKUS", 3, 0, 0, "Pending", 0, 0, 0, 0, 0, 0],
      ["TF202611120006", "BRG-005", "Nugget Ayam Ngetop", "BUNGKUS", 6, 0, 0, "Pending", 0, 0, 0, 0, 0, 0],
      ["TF202611120006", "BRG-004", "Odeng", "BUNGKUS", 4, 0, 0, "Pending", 0, 0, 0, 0, 0, 0],
      ["TF202611120006", "", "Seblak Jadul", "PCS", 12, 0, 0, "Pending", 0, 0, 0, 0, 0, 0]
    ]
  },
  LogAktivitasGudang: {
    headers: [
      "IdLog", "Timestamp", "NoTransaksi", "Tahap", "Aksi",
      "Petugas", "LokasiGudang", "StatusSebelumnya", "StatusBaru", "Catatan"
    ],
    sampleData: []
  },
  MasterUser: {
    headers: [
      "Username", "NamaLengkap", "Role", "NamaPicBarang", "PinHash", "Status",
      "Email", "Salt", "ResetTokenHash", "ResetTokenExpires", "FailedAttempts", "LockedUntil", "UpdatedAt",
      "PermissionsJson", "WarehouseAccess"
    ],
    sampleData: []
  }
};

/**
 * Jalankan fungsi ini SATU KALI dari Apps Script Editor untuk inisialisasi database.
 * Bersifat SAFE MIGRATION: Tidak akan menghapus data lama yang sudah ada.
 */
function setupDatabase() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const results = [];

  for (const sheetName in SCHEMA_CONFIG) {
    let sheet = ss.getSheetByName(sheetName);
    const config = SCHEMA_CONFIG[sheetName];

    if (!sheet) {
      // 1. Buat sheet baru jika belum ada
      sheet = ss.insertSheet(sheetName);
      
      // Pasang Header
      sheet.getRange(1, 1, 1, config.headers.length).setValues([config.headers]);
      formatHeaderRow(sheet, config.headers.length);

      // Isi sampel data awal jika ada
      if (config.sampleData && config.sampleData.length > 0) {
        sheet.getRange(2, 1, config.sampleData.length, config.sampleData[0].length).setValues(config.sampleData);
      }

      // Seed akun admin default dengan password ter-hash SHA-256 + Salt (bukan teks biasa)
      if (sheetName === "MasterUser") {
        const initSalt = Utilities.getUuid().replace(/-/g, "").slice(0, 16);
        const initBytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, initSalt + ":admin123", Utilities.Charset.UTF_8);
        const initHash = initBytes.map(b => ("0" + ((b + 256) % 256).toString(16)).slice(-2)).join("");
        sheet.appendRow(["admin", "Administrator", "Admin", "-", initHash, "Aktif", "", initSalt, "", "", 0, "", "", "", '["Semua Gudang"]']);
      }
      
      results.push(`Sheet [${sheetName}] baru dibuat dengan ${config.headers.length} kolom & sampel data.`);
    } else if (sheetName === "MasterBarang") {
      // 2a. Khusus MasterBarang, jalankan migrasi terstruktur non-destruktif (termasuk auto-backup)
      const migRes = migrateMasterBarangColumns();
      results.push(migRes.message);
    } else {
      // 2b. Jika sheet lain sudah ada, jalankan Safe Migration (Sinkronisasi kolom baru di sebelah kanan)
      const existingHeaders = sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), 1)).getValues()[0];
      const newHeadersToAdd = [];

      config.headers.forEach(expectedHeader => {
        if (!existingHeaders.includes(expectedHeader)) {
          newHeadersToAdd.push(expectedHeader);
        }
      });

      if (newHeadersToAdd.length > 0) {
        const startCol = existingHeaders.length + 1;
        sheet.getRange(1, startCol, 1, newHeadersToAdd.length).setValues([newHeadersToAdd]);
        formatHeaderRow(sheet, sheet.getLastColumn());
        results.push(`Sheet [${sheetName}] disinkronkan. Menambahkan kolom baru: ${newHeadersToAdd.join(", ")}`);
      } else {
        results.push(`Sheet [${sheetName}] sudah up-to-date (Struktur kolom aman).`);
      }

      // Backfill aman StatusPotongStok pada PickingList untuk transaksi lama
      if (sheetName === "PickingList" && sheet.getLastRow() > 1) {
        const pHeaders = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
        const statusColIdx = pHeaders.indexOf("StatusPicking");
        const noTrColIdx = pHeaders.indexOf("NoTransferRequest");
        const potColIdx = pHeaders.indexOf("StatusPotongStok");
        if (potColIdx !== -1 && noTrColIdx !== -1) {
          const sjSet = {};
          const sjSheet = ss.getSheetByName("SuratJalan");
          if (sjSheet && sjSheet.getLastRow() > 1) {
            sjSheet.getRange(2, 2, sjSheet.getLastRow() - 1, 1).getValues().forEach(r => {
              const k = String(r[0] || "").trim().toUpperCase();
              if (k) sjSet[k] = true;
            });
          }
          const numRows = sheet.getLastRow() - 1;
          const pRows = sheet.getRange(2, 1, numRows, sheet.getLastColumn()).getValues();
          let updatedCount = 0;
          const potVals = pRows.map(r => {
            const cur = String(r[potColIdx] || "").trim();
            if (cur === "SUDAH_DIPOTONG" || cur === "BELUM_DIPOTONG") return [cur];
            const trKey = String(r[noTrColIdx] || "").trim().toUpperCase();
            const stPick = statusColIdx !== -1 ? String(r[statusColIdx] || "").trim() : "";
            const nextVal = (stPick === "Finish" || sjSet[trKey]) ? "SUDAH_DIPOTONG" : "BELUM_DIPOTONG";
            updatedCount++;
            return [nextVal];
          });
          if (updatedCount > 0) {
            sheet.getRange(2, potColIdx + 1, numRows, 1).setValues(potVals);
            results.push(`Backfill StatusPotongStok PickingList: ${updatedCount} baris diperbarui aman.`);
          }
        }
      }
    }

    // Auto-fit kolom agar rapi
    try {
      sheet.autoResizeColumns(1, config.headers.length);
    } catch (e) {
      // Abaikan jika env headless
    }
  }

  // Hapus Sheet1 bawaan default jika kosong
  const defaultSheet = ss.getSheetByName("Sheet1");
  if (defaultSheet && defaultSheet.getLastRow() === 0 && ss.getSheets().length > 1) {
    try {
      ss.deleteSheet(defaultSheet);
      results.push("Sheet default 'Sheet1' dibersihkan.");
    } catch (e) {
      // Lewati
    }
  }

  Logger.log("=== HASIL SETUP DATABASE MY-STOCK ===");
  Logger.log(results.join("\n"));
  
  return {
    success: true,
    message: "Inisialisasi Database My-Stock Berhasil!",
    details: results
  };
}

/**
 * Format estetika baris header sheet
 */
function formatHeaderRow(sheet, colCount) {
  const headerRange = sheet.getRange(1, 1, 1, colCount);
  headerRange.setFontWeight("bold");
  headerRange.setBackground("#1E293B"); // Slate 800 profesional
  headerRange.setFontColor("#FFFFFF");
  headerRange.setHorizontalAlignment("center");
  sheet.setFrozenRows(1);
}

/**
 * MIGRASI AMAN NON-DESTRUKTIF v3.5.0:
 * Menyelaraskan struktur kolom sheet MasterBarang ke 13 kolom baku (tanpa HargaBeli & StokPusat):
 * KodeBarang | NamaBarang | Kategori | Satuan | StokMin |
 * StokAwal | StokMasuk | StokKeluar | StokReturn | StokWaste | TotalStok | Status | Catatan
 *
 * - Membuat sheet backup otomatis sebelum mengubah satu sel pun.
 * - Membaca kolom aktual berdasarkan header lama (kebal terhadap urutan kolom lama).
 * - Mengisi kolom fisik StokMasuk & StokKeluar dari riwayat sheet TransaksiStok.
 * - Mempertahankan 100% seluruh data barang & nilai stok lama.
 */
function migrateMasterBarangColumns() {
  const lock = LockService.getScriptLock();
  let hasLock = false;
  try {
    hasLock = lock.tryLock(30000);
  } catch (e) {
    hasLock = false;
  }

  try {
    const ss = (typeof getSpreadsheet === "function") ? getSpreadsheet() : SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName("MasterBarang");
    if (!sheet) {
      return { success: false, message: "Sheet MasterBarang tidak ditemukan." };
    }

    const targetHeaders = SCHEMA_CONFIG.MasterBarang.headers;
    const lastRow = sheet.getLastRow();
    const lastCol = Math.max(sheet.getLastColumn(), 1);
    const currentHeaders = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(h => String(h || "").trim());

    // Cek apakah sudah persis sesuai 14 kolom target (idempoten)
    const isAlreadyAligned = currentHeaders.length === targetHeaders.length &&
      targetHeaders.every((h, idx) => currentHeaders[idx] === h);
    if (isAlreadyAligned) {
      return {
        success: true,
        alreadyAligned: true,
        message: "Struktur sheet MasterBarang sudah sesuai dengan 14 kolom terbaru. Tidak ada perubahan diperlukan."
      };
    }

    // Fast-path aman: jika 13 kolom awal sudah sesuai dan hanya kurang kolom baru di kanan (mis. PicBarang)
    if (currentHeaders.length < targetHeaders.length &&
      currentHeaders.every((h, idx) => h === targetHeaders[idx])) {
      const missingHeaders = targetHeaders.slice(currentHeaders.length);
      sheet.getRange(1, currentHeaders.length + 1, 1, missingHeaders.length).setValues([missingHeaders]);
      formatHeaderRow(sheet, targetHeaders.length);
      return {
        success: true,
        message: "Sheet MasterBarang disinkronkan (Safe Append). Menambahkan kolom baru: " + missingHeaders.join(", ")
      };
    }

    if (!hasLock) {
      throw new Error("Database sedang sibuk oleh transaksi lain. Tutup tab Web App sementara lalu jalankan setupDatabase kembali.");
    }

    // 1. BUAT BACKUP SHEET OTOMATIS SEBELUM MIGRASI (TANPA UNDERSCORE)
    const now = new Date();
    const stamp =
      now.getFullYear() +
      String(now.getMonth() + 1).padStart(2, "0") +
      String(now.getDate()).padStart(2, "0") +
      String(now.getHours()).padStart(2, "0") +
      String(now.getMinutes()).padStart(2, "0");
    let backupName = "BackupMasterBarang" + stamp;
    let suffix = 1;
    while (ss.getSheetByName(backupName)) {
      backupName = "BackupMasterBarang" + stamp + "v" + suffix;
      suffix++;
    }
    const backupSheet = sheet.copyTo(ss);
    backupSheet.setName(backupName);

    // 2. PETAKAN POSISI HEADER LAMA SECARA AKURAT
    const findHeaderIdx = (names) => {
      for (let n = 0; n < names.length; n++) {
        const targetLower = names[n].toLowerCase();
        for (let c = 0; c < currentHeaders.length; c++) {
          if (currentHeaders[c].toLowerCase() === targetLower) return c;
        }
      }
      return -1;
    };

    const idxMap = {
      kode: findHeaderIdx(["KodeBarang", "Kode"]),
      nama: findHeaderIdx(["NamaBarang", "Nama Barang"]),
      kategori: findHeaderIdx(["Kategori"]),
      satuan: findHeaderIdx(["Satuan"]),
      hargaBeli: findHeaderIdx(["HargaBeli", "Harga"]),
      stokMin: findHeaderIdx(["StokMin", "Min"]),
      stokAwal: findHeaderIdx(["StokAwal", "Stock Awal", "Stok Awal"]),
      stokMasuk: findHeaderIdx(["StokMasuk", "Stock Masuk", "Stok Masuk"]),
      stokKeluar: findHeaderIdx(["StokKeluar", "Stock Keluar", "Stok Keluar"]),
      stokPusat: findHeaderIdx(["StokPusat", "Stok Pusat"]),
      stokReturn: findHeaderIdx(["StokReturn", "Return"]),
      stokWaste: findHeaderIdx(["StokWaste", "Waste"]),
      totalStok: findHeaderIdx(["TotalStok", "Stock Akhir", "Stok Akhir"]),
      status: findHeaderIdx(["Status"]),
      catatan: findHeaderIdx(["Catatan"]),
      picBarang: findHeaderIdx(["PicBarang", "PIC Barang", "PIC"])
    };

    if (idxMap.kode < 0 || idxMap.nama < 0) {
      throw new Error("Header KodeBarang atau NamaBarang tidak ditemukan pada sheet MasterBarang. Migrasi dibatalkan demi keamanan data (Backup tetap tersimpan di " + backupName + ").");
    }

    // 3. HITUNG AKUMULASI MASUK & KELUAR DARI RIWAYAT TRANSAKSISTOK
    const trxInMap = {};
    const trxOutMap = {};
    const sheetTrx = ss.getSheetByName("TransaksiStok");
    if (sheetTrx && sheetTrx.getLastRow() > 1) {
      const trxData = sheetTrx.getRange(2, 1, sheetTrx.getLastRow() - 1, Math.max(sheetTrx.getLastColumn(), 8)).getValues();
      trxData.forEach(tr => {
        const jenis = String(tr[2] || "").trim();
        const kode = String(tr[3] || "").trim().toUpperCase();
        const qty = Number(tr[7]) || 0;
        if (!kode || qty <= 0) return;
        if (jenis === "Masuk") {
          trxInMap[kode] = (trxInMap[kode] || 0) + qty;
        } else if (jenis === "Keluar") {
          trxOutMap[kode] = (trxOutMap[kode] || 0) + qty;
        }
      });
    }

    // 4. PETAKAN DATA LAMA KE 14 KOLOM BARU TANPA MENGHILANGKAN DATA
    const oldRows = lastRow > 1 ? sheet.getRange(2, 1, lastRow - 1, lastCol).getValues() : [];
    const newRows = [];

    for (let i = 0; i < oldRows.length; i++) {
      const r = oldRows[i];
      const kodeVal = idxMap.kode >= 0 ? String(r[idxMap.kode] || "").trim() : "";
      if (!kodeVal) continue;
      const kodeKey = kodeVal.toUpperCase();

      const namaVal = idxMap.nama >= 0 ? r[idxMap.nama] : "";
      const kategoriVal = idxMap.kategori >= 0 ? (r[idxMap.kategori] || "Lain-lain") : "Lain-lain";
      const satuanVal = idxMap.satuan >= 0 ? (r[idxMap.satuan] || "Pcs") : "Pcs";
      const stokMinVal = idxMap.stokMin >= 0 ? (Number(r[idxMap.stokMin]) || 0) : 0;
      const stokReturnVal = idxMap.stokReturn >= 0 ? (Number(r[idxMap.stokReturn]) || 0) : 0;
      const stokWasteVal = idxMap.stokWaste >= 0 ? (Number(r[idxMap.stokWaste]) || 0) : 0;
      const stokPusatLama = idxMap.stokPusat >= 0 ? (Number(r[idxMap.stokPusat]) || 0) : 0;

      // Pertahankan TotalStok lama jika ada, atau hitung dari gudang lama
      let totalStokVal = 0;
      if (idxMap.totalStok >= 0 && r[idxMap.totalStok] !== "" && r[idxMap.totalStok] !== null && r[idxMap.totalStok] !== undefined) {
        totalStokVal = Number(r[idxMap.totalStok]) || 0;
      } else {
        totalStokVal = stokPusatLama + stokReturnVal + stokWasteVal;
      }

      // Pertahankan StokAwal lama jika ada
      let stokAwalVal = totalStokVal;
      if (idxMap.stokAwal >= 0 && r[idxMap.stokAwal] !== "" && r[idxMap.stokAwal] !== null && r[idxMap.stokAwal] !== undefined) {
        stokAwalVal = Number(r[idxMap.stokAwal]) || 0;
      }

      // Gunakan StokMasuk/Keluar lama jika sudah pernah ada di sheet, atau isi dari akumulasi TransaksiStok
      const stokMasukVal = (idxMap.stokMasuk >= 0 && r[idxMap.stokMasuk] !== "" && r[idxMap.stokMasuk] !== null)
        ? (Number(r[idxMap.stokMasuk]) || 0)
        : (trxInMap[kodeKey] || 0);
      const stokKeluarVal = (idxMap.stokKeluar >= 0 && r[idxMap.stokKeluar] !== "" && r[idxMap.stokKeluar] !== null)
        ? (Number(r[idxMap.stokKeluar]) || 0)
        : (trxOutMap[kodeKey] || 0);

      const statusVal = idxMap.status >= 0 ? (r[idxMap.status] || "Aktif") : "Aktif";
      const catatanVal = idxMap.catatan >= 0 ? (r[idxMap.catatan] || "") : "";
      const picBarangVal = idxMap.picBarang >= 0 ? String(r[idxMap.picBarang] || "").trim() : "";

      newRows.push([
        kodeVal,
        namaVal,
        kategoriVal,
        satuanVal,
        stokMinVal,
        stokAwalVal,
        stokMasukVal,
        stokKeluarVal,
        stokReturnVal,
        stokWasteVal,
        totalStokVal,
        statusVal,
        catatanVal,
        picBarangVal
      ]);
    }

    // 5. TULIS ULANG HEADER & BARIS BARU KE SHEET MASTERBARANG
    sheet.clearContents();
    sheet.getRange(1, 1, 1, targetHeaders.length).setValues([targetHeaders]);
    formatHeaderRow(sheet, targetHeaders.length);

    if (newRows.length > 0) {
      sheet.getRange(2, 1, newRows.length, targetHeaders.length).setValues(newRows);
    }

    // Bersihkan sisa kolom kanan jika sebelumnya lebih dari 14 kolom
    if (lastCol > targetHeaders.length) {
      sheet.deleteColumns(targetHeaders.length + 1, lastCol - targetHeaders.length);
    }

    try {
      sheet.autoResizeColumns(1, targetHeaders.length);
    } catch (e) {}

    const msg = `Migrasi MasterBarang selesai! Backup tersimpan di [${backupName}]. ${newRows.length} data barang dipetakan aman ke 14 kolom baru.`;
    Logger.log(msg);
    return { success: true, backupSheet: backupName, migratedRows: newRows.length, message: msg };
  } finally {
    lock.releaseLock();
  }
}

