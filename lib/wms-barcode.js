const db = require("./db");
const h = require("./helpers");

function isAdminOrSupervisor(user) {
  const role = String(user && user.role || "").trim().toLowerCase();
  return role === "admin" || role === "supervisor";
}

let _barcodeSchemaReady = false;
async function ensureBarcodeSchema() {
  if (_barcodeSchemaReady) return;
  await db.ensureSchemaAndSeed();
  await db.query("ALTER TABLE master_barang ADD COLUMN IF NOT EXISTS lokasi_rak VARCHAR(120) NOT NULL DEFAULT ''");
  await db.query("ALTER TABLE master_barang ADD COLUMN IF NOT EXISTS isbn VARCHAR(64) NOT NULL DEFAULT ''");
  await db.query("ALTER TABLE master_barang ADD COLUMN IF NOT EXISTS barcode_code VARCHAR(80) NOT NULL DEFAULT ''");
  _barcodeSchemaReady = true;
}

function parseRackLocationMeta(rawRack) {
  const code = String(rawRack || "").trim();
  if (!code) return null;
  // Structure example: WH-A-01-01
  const parts = code.split("-").map(p => p.trim()).filter(Boolean);
  if (parts.length >= 4 && /^wh/i.test(parts[0])) {
    return {
      code,
      warehouse: parts[0].toUpperCase(),
      area: parts[1].toUpperCase(),
      rackNumber: parts[2],
      level: parts.slice(3).join("-")
    };
  }
  if (parts.length === 3) {
    return {
      code,
      warehouse: "Gudang Pusat",
      area: parts[0].toUpperCase(),
      rackNumber: parts[1],
      level: parts[2]
    };
  }
  // Fallback for custom rack names like "Rak A1", "Rak B02", "Chiller 1"
  const m = code.match(/^(?:rak\s*)?([a-zA-Z]+)\s*[- ]?(\d+)?$/i);
  return {
    code,
    warehouse: "Gudang Pusat",
    area: m && m[1] ? m[1].toUpperCase() : code,
    rackNumber: m && m[2] ? m[2] : "-",
    level: "-"
  };
}

async function computeBarcodeCatalog() {
  await ensureBarcodeSchema();
  const [bRes, trxRes, dpRes] = await Promise.all([
    db.query("SELECT * FROM master_barang ORDER BY nama_barang ASC, kode_barang ASC"),
    db.query("SELECT kode_barang, jenis_transaksi, jumlah FROM transaksi_stok"),
    db.query(`
      SELECT d.kode_barang, d.nama_barang, d.qty_permintaan, d.qty_disiapkan, d.qty_dikemas, p.status_picking
      FROM detail_picking_list d
      JOIN picking_list p ON UPPER(p.no_transfer_request) = UPPER(d.no_transfer_request)
      WHERE LOWER(COALESCE(p.status_picking, '')) NOT IN ('finish', 'completed', 'outbound done')
    `)
  ]);

  const trxMap = {};
  trxRes.rows.forEach(t => {
    const k = String(t.kode_barang || "").trim().toUpperCase();
    if (!k) return;
    if (!trxMap[k]) trxMap[k] = { masuk: 0, keluar: 0, ret: 0, waste: 0 };
    const q = Number(t.jumlah) || 0;
    if (t.jenis_transaksi === "Masuk") trxMap[k].masuk += q;
    else if (t.jenis_transaksi === "Keluar") trxMap[k].keluar += q;
    else if (t.jenis_transaksi === "Return") trxMap[k].ret += q;
    else if (t.jenis_transaksi === "Waste") trxMap[k].waste += q;
  });

  const allocMap = {};
  dpRes.rows.forEach(d => {
    const k = String(d.kode_barang || "").trim().toUpperCase();
    if (!k) return;
    const reqQty = Math.max(0, Number(d.qty_permintaan) || 0);
    allocMap[k] = (allocMap[k] || 0) + reqQty;
  });

  const products = bRes.rows.map(r => {
    const sku = String(r.kode_barang || "").trim();
    const kUp = sku.toUpperCase();
    const t = trxMap[kUp] || { masuk: 0, keluar: 0, ret: 0, waste: 0 };
    const stokAwal = Number(r.stok_awal) || 0;
    const readyStock = Math.max(0, stokAwal + t.masuk - t.keluar + t.ret - t.waste);
    const allocatedStock = Math.max(0, allocMap[kUp] || 0);
    const lokasiRak = String(r.lokasi_rak || "").trim();
    const isbn = String(r.isbn || "").trim();
    const barcodeCode = String(r.barcode_code || "").trim() || isbn || sku;
    const meta = parseRackLocationMeta(lokasiRak);

    return {
      kodeBarang: sku,
      namaBarang: String(r.nama_barang || ""),
      isbn,
      barcodeCode,
      kategori: String(r.kategori || "Lain-lain"),
      satuan: String(r.satuan || "Pcs"),
      lokasiRak,
      lokasiWarehouse: meta ? meta.warehouse : "Gudang Pusat",
      areaZona: meta ? meta.area : "-",
      nomorRak: meta ? meta.rackNumber : "-",
      tingkat: meta ? meta.level : "-",
      readyStock,
      allocatedStock,
      status: String(r.status || "Aktif")
    };
  });

  const locMap = {};
  products.forEach(p => {
    if (!p.lokasiRak) return;
    const key = p.lokasiRak.toUpperCase();
    if (!locMap[key]) {
      const meta = parseRackLocationMeta(p.lokasiRak);
      locMap[key] = {
        code: meta.code,
        warehouse: meta.warehouse,
        area: meta.area,
        rackNumber: meta.rackNumber,
        level: meta.level,
        productCount: 0,
        products: []
      };
    }
    locMap[key].productCount += 1;
    locMap[key].products.push({
      kodeBarang: p.kodeBarang,
      namaBarang: p.namaBarang,
      kategori: p.kategori,
      satuan: p.satuan,
      readyStock: p.readyStock,
      allocatedStock: p.allocatedStock,
      status: p.status
    });
  });

  const locations = Object.values(locMap).sort((a, b) => a.code.localeCompare(b.code));
  return { products, locations };
}

async function getBarcodeManagementData(sessionToken) {
  const sessionUser = await h.getSessionUserCore(sessionToken);
  if (!sessionUser || !sessionUser.username) {
    return { success: false, authRequired: true, message: "Sesi login tidak valid atau telah berakhir." };
  }
  const canManage = isAdminOrSupervisor(sessionUser);
  const catalog = await computeBarcodeCatalog();
  return {
    success: true,
    canManageBarcode: canManage,
    role: String(sessionUser.role || ""),
    products: catalog.products,
    locations: catalog.locations
  };
}

async function lookupBarcodeScan(sessionToken, rawCode) {
  const sessionUser = await h.getSessionUserCore(sessionToken);
  if (!sessionUser || !sessionUser.username) {
    return { success: false, authRequired: true, message: "Sesi login tidak valid atau telah berakhir." };
  }
  const code = String(rawCode || "").trim();
  if (!code) {
    return { success: false, notFound: true, message: "Kode barcode kosong." };
  }
  const cleaned = code.replace(/^(LOC:|RACK:|SKU:|ISBN:)/i, "").trim();
  const isForcedLoc = /^(LOC:|RACK:)/i.test(code);
  const cUp = cleaned.toUpperCase();

  const catalog = await computeBarcodeCatalog();

  // Check rack location first if forced or exact match
  const matchedLoc = catalog.locations.find(l => l.code.toUpperCase() === cUp);
  if (isForcedLoc || matchedLoc) {
    if (matchedLoc) {
      return {
        success: true,
        type: "location",
        scannedCode: code,
        location: matchedLoc
      };
    }
    if (isForcedLoc) {
      return {
        success: false,
        notFound: true,
        scannedCode: code,
        message: `Lokasi rak [${cleaned}] tidak terdaftar di database G-Core WMS.`
      };
    }
  }

  // Match product by barcode_code, SKU (kode_barang), or ISBN
  const matchedProd = catalog.products.find(p =>
    (p.barcodeCode && p.barcodeCode.toUpperCase() === cUp) ||
    (p.kodeBarang && p.kodeBarang.toUpperCase() === cUp) ||
    (p.isbn && p.isbn.toUpperCase() === cUp)
  );
  if (matchedProd) {
    return {
      success: true,
      type: "product",
      scannedCode: code,
      product: matchedProd
    };
  }

  return {
    success: false,
    notFound: true,
    scannedCode: code,
    message: `Produk atau lokasi rak dengan kode [${cleaned}] tidak ditemukan di database.`
  };
}

async function saveProductBarcodeMeta(sessionToken, payload = {}) {
  const sessionUser = await h.getSessionUserCore(sessionToken);
  if (!sessionUser || !sessionUser.username) {
    return { success: false, authRequired: true, message: "Sesi login tidak valid." };
  }
  if (!isAdminOrSupervisor(sessionUser)) {
    return {
      success: false,
      message: "Akses ditolak: Hanya Admin dan Supervisor yang dapat mengelola Barcode Produk."
    };
  }

  const kodeBarang = String(payload.kodeBarang || "").trim();
  const isbn = String(payload.isbn || "").trim();
  const barcodeCode = String(payload.barcodeCode || "").trim();
  if (!kodeBarang) return { success: false, message: "Kode Produk (SKU) wajib diisi." };

  await ensureBarcodeSchema();

  return db.withTransaction(async (client) => {
    const prodRes = await client.query(
      "SELECT kode_barang, nama_barang FROM master_barang WHERE UPPER(kode_barang) = UPPER($1) LIMIT 1",
      [kodeBarang]
    );
    if (prodRes.rowCount === 0) {
      return { success: false, message: `Produk [${kodeBarang}] tidak ditemukan.` };
    }
    const targetSku = String(prodRes.rows[0].kode_barang);

    // Prevent collision with another product's SKU / ISBN / barcode_code
    const candidates = [isbn, barcodeCode].filter(Boolean);
    for (const val of candidates) {
      const dupRes = await client.query(
        `SELECT kode_barang, nama_barang FROM master_barang
         WHERE UPPER(kode_barang) <> UPPER($1)
           AND (UPPER(kode_barang) = UPPER($2) OR UPPER(isbn) = UPPER($2) OR UPPER(barcode_code) = UPPER($2))
         LIMIT 1`,
        [targetSku, val]
      );
      if (dupRes.rowCount > 0) {
        return {
          success: false,
          message: `Kode [${val}] sudah digunakan oleh produk lain (${dupRes.rows[0].kode_barang} - ${dupRes.rows[0].nama_barang}).`
        };
      }
      const rackDup = await client.query(
        "SELECT lokasi_rak FROM master_barang WHERE lokasi_rak <> '' AND UPPER(lokasi_rak) = UPPER($1) LIMIT 1",
        [val]
      );
      if (rackDup.rowCount > 0) {
        return {
          success: false,
          message: `Kode [${val}] bentrok dengan kode Lokasi Rak [${rackDup.rows[0].lokasi_rak}].`
        };
      }
    }

    await client.query(
      "UPDATE master_barang SET isbn = $1, barcode_code = $2, updated_at = NOW() WHERE UPPER(kode_barang) = UPPER($3)",
      [isbn, barcodeCode, targetSku]
    );

    return {
      success: true,
      kodeBarang: targetSku,
      isbn,
      barcodeCode: barcodeCode || isbn || targetSku,
      message: `Data Barcode untuk [${prodRes.rows[0].nama_barang}] berhasil diperbarui.`
    };
  });
}

module.exports = {
  getBarcodeManagementData,
  lookupBarcodeScan,
  saveProductBarcodeMeta
};
