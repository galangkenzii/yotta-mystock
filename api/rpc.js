/**
 * Vercel Serverless Function: /api/rpc
 * Meneruskan panggilan google.script.run dari frontend Vercel ke Google Apps Script Web App (doPost).
 */
module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed. Gunakan POST." });
  }

  const gasUrl = String(process.env.GAS_WEB_APP_URL || "").trim();
  if (!gasUrl) {
    return res.status(503).json({
      ok: false,
      error: "GAS_WEB_APP_URL belum dikonfigurasi di Vercel Environment Variables."
    });
  }

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const gasRes = await fetch(gasUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({
        fn: String(body.fn || ""),
        args: Array.isArray(body.args) ? body.args : []
      }),
      redirect: "follow"
    });

    const rawText = await gasRes.text();
    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch (e) {
      return res.status(502).json({
        ok: false,
        error: "Respon dari Google Apps Script bukan JSON valid. Pastikan Web App di-deploy dengan akses 'Anyone' dan URL berakhiran /exec."
      });
    }

    return res.status(200).json(parsed);
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: "Gagal menghubungi Google Apps Script: " + (err && err.message ? err.message : String(err))
    });
  }
};
