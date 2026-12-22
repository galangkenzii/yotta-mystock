const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { Pool } = require("pg");

let pool = null;
let schemaInitialized = false;
let schemaInitPromise = null;

function getPool() {
  if (pool) return pool;
  const connStr = String(process.env.DATABASE_URL || process.env.POSTGRES_URL || "").trim();
  if (!connStr) {
    throw new Error("DATABASE_URL belum dikonfigurasi di Vercel Environment Variables.");
  }
  const isLocal = connStr.includes("localhost") || connStr.includes("127.0.0.1");
  pool = new Pool({
    connectionString: connStr,
    max: 10,
    idleTimeoutMillis: 30000,
    ssl: isLocal ? false : { rejectUnauthorized: false }
  });
  return pool;
}

function hashPassword(plainPassword, salt) {
  return crypto.createHash("sha256").update(String(salt || "") + ":" + String(plainPassword || ""), "utf8").digest("hex");
}

function generateSalt() {
  return crypto.randomUUID().replace(/-/g, "").slice(0, 16);
}

async function ensureSchemaAndSeed() {
  if (schemaInitialized) return;
  if (schemaInitPromise) return schemaInitPromise;

  schemaInitPromise = (async () => {
    const p = getPool();
    const schemaPath = path.join(__dirname, "..", "db", "schema.sql");
    const sql = fs.readFileSync(schemaPath, "utf8");
    await p.query(sql);

    // Seed Kategori jika kosong
    const katCnt = await p.query("SELECT COUNT(*)::int AS cnt FROM master_kategori");
    if ((katCnt.rows[0]?.cnt || 0) === 0) {
      await p.query(
        "INSERT INTO master_kategori (nama_kategori) VALUES ($1),($2),($3),($4),($5) ON CONFLICT DO NOTHING",
        ["Bahan Baku", "Kemasan", "Perlengkapan", "Produk Jadi", "Lain-lain"]
      );
    }

    // Seed Satuan jika kosong
    const satCnt = await p.query("SELECT COUNT(*)::int AS cnt FROM master_satuan");
    if ((satCnt.rows[0]?.cnt || 0) === 0) {
      await p.query(
        "INSERT INTO master_satuan (nama_satuan) VALUES ($1),($2),($3),($4),($5),($6),($7),($8) ON CONFLICT DO NOTHING",
        ["Pcs", "Pack", "Botol", "Dus", "Kg", "Gram", "Liter", "Roll"]
      );
    }

    // Seed akun admin default jika master_user kosong
    const usrCnt = await p.query("SELECT COUNT(*)::int AS cnt FROM master_user");
    if ((usrCnt.rows[0]?.cnt || 0) === 0) {
      const salt = generateSalt();
      const hash = hashPassword("admin123", salt);
      await p.query(
        `INSERT INTO master_user
          (username, nama_lengkap, role, nama_pic_barang, pin_hash, status, email, salt, permissions_json, warehouse_access)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING`,
        ["admin", "Administrator", "Admin", "-", hash, "Aktif", "", salt, "", '["Semua Gudang"]']
      );
    }

    schemaInitialized = true;
  })().catch((err) => {
    schemaInitPromise = null;
    throw err;
  });

  return schemaInitPromise;
}

async function withTransaction(fn) {
  await ensureSchemaAndSeed();
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch (e) {}
    throw err;
  } finally {
    client.release();
  }
}

async function query(text, params) {
  await ensureSchemaAndSeed();
  return getPool().query(text, params);
}

module.exports = {
  getPool,
  query,
  withTransaction,
  ensureSchemaAndSeed,
  hashPassword,
  generateSalt
};
