/**
 * Vercel Serverless Function: /api/rpc
 * Backend PostgreSQL penuh untuk My-Stock WMS (v6.0.0)
 */
const auth = require("../lib/wms-auth");
const inv = require("../lib/wms-inventory");
const ops = require("../lib/wms-ops");
const wmap = require("../lib/wms-map");
const inb = require("../lib/wms-inbound");
const rw = require("../lib/wms-return-waste");
const bcm = require("../lib/wms-barcode");

const ALLOWED_RPC = {
  // Auth, RBAC & User Management
  getUserListForLogin: auth.getUserListForLogin,
  loginWithPassword: auth.loginWithPassword,
  loginDemoAccount: auth.loginDemoAccount,
  getSessionUser: auth.getSessionUser,
  heartbeatSession: auth.heartbeatSession,
  logoutUser: auth.logoutUser,
  getLoginActivityLogs: auth.getLoginActivityLogs,
  requestPasswordReset: auth.requestPasswordReset,
  resetPasswordWithCode: auth.resetPasswordWithCode,
  changeUserPassword: auth.changeUserPassword,
  saveMasterUser: auth.saveMasterUser,
  toggleUserStatus: auth.toggleUserStatus,
  saveUserPermissions: auth.saveUserPermissions,

  // Dashboard, Master Barang, Transaksi & Cycle Count
  getInitialData: inv.getInitialData,
  saveBarang: inv.saveBarang,
  deleteBarang: inv.deleteBarang,
  bulkImportMasterBarang: inv.bulkImportMasterBarang,
  updateBarangLokasiRak: inv.updateBarangLokasiRak,
  updateBarangLeadTime: inv.updateBarangLeadTime,
  saveTransaksi: inv.saveTransaksi,
  deleteTransaksi: inv.deleteTransaksi,
  saveCycleCount: inv.saveCycleCount,

  // Operasional Gudang (Picking -> Packing -> Checker -> Surat Jalan)
  getPickingListData: ops.getPickingListData,
  saveImportPickingList: ops.saveImportPickingList,
  saveImportPickingListV3: ops.saveImportPickingListV3,
  saveImportExcelOrders: ops.saveImportExcelOrders,
  updatePickingProgress: ops.updatePickingProgress,
  updatePickingProgressV3: ops.updatePickingProgressV3,
  getPickingWorkspaceData: ops.getPickingWorkspaceData,
  saveBatchPickingProgress: ops.saveBatchPickingProgress,
  savePackingProgress: ops.savePackingProgress,
  updateOrderStatusFlow: ops.updateOrderStatusFlow,
  generateSuratJalan: ops.generateSuratJalan,
  deletePickingList: ops.deletePickingList,
  deleteMultiplePickingLists: ops.deleteMultiplePickingLists,

  // Automatic Live Warehouse Map Monitoring
  getWarehouseMapData: wmap.getWarehouseMapData,
  trackLivePickingActivity: wmap.trackLivePickingActivity,
  stopLivePickingActivity: wmap.stopLivePickingActivity,

  // Inbound PO, Partial Inbound & Digital Signature
  getInboundDashboardData: inb.getInboundDashboardData,
  importPurchaseOrder: inb.importPurchaseOrder,
  saveInboundTransaction: inb.saveInboundTransaction,
  addInboundSuratJalan: inb.addInboundSuratJalan,
  deleteInboundSuratJalan: inb.deleteInboundSuratJalan,
  correctInboundSignature: inb.correctInboundSignature,

  // Return (GOOD vs WASTE) & Waste Gudang + Notifikasi Real-Time
  saveReturnReceipt: rw.saveReturnReceipt,
  saveWarehouseWaste: rw.saveWarehouseWaste,
  getReturnWasteMonitoringData: rw.getReturnWasteMonitoringData,
  getRwNotifications: rw.getRwNotifications,
  markRwNotificationRead: rw.markRwNotificationRead,

  // Barcode Management (Optional Feature - Generate/Print RBAC Admin & Supervisor)
  getBarcodeManagementData: bcm.getBarcodeManagementData,
  lookupBarcodeScan: bcm.lookupBarcodeScan,
  saveProductBarcodeMeta: bcm.saveProductBarcodeMeta
};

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

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const fnName = String(body.fn || "").trim();
    const args = Array.isArray(body.args) ? body.args : [];

    if (!fnName || !Object.prototype.hasOwnProperty.call(ALLOWED_RPC, fnName)) {
      return res.status(400).json({ ok: false, error: "Fungsi RPC tidak diizinkan atau tidak ditemukan: " + fnName });
    }

    let finalArgs = args;
    if (fnName === "loginWithPassword") {
      const ua = String(req.headers["user-agent"] || "");
      const fwd = String(req.headers["x-forwarded-for"] || req.headers["x-real-ip"] || "").split(",")[0].trim();
      const ip = fwd || String((req.socket && req.socket.remoteAddress) || "").replace(/^::ffff:/, "") || "-";
      finalArgs = [args[0], args[1], Boolean(args[2]), { userAgent: ua, ipAddress: ip }];
    } else if (fnName === "loginDemoAccount") {
      const ua = String(req.headers["user-agent"] || "");
      const fwd = String(req.headers["x-forwarded-for"] || req.headers["x-real-ip"] || "").split(",")[0].trim();
      const ip = fwd || String((req.socket && req.socket.remoteAddress) || "").replace(/^::ffff:/, "") || "-";
      finalArgs = [{ userAgent: ua, ipAddress: ip }];
    }

    const result = await ALLOWED_RPC[fnName].apply(null, finalArgs);
    return res.status(200).json({ ok: true, data: result });
  } catch (err) {
    console.error("[RPC Error]", err);
    return res.status(500).json({
      ok: false,
      error: (err && err.message) ? err.message : String(err)
    });
  }
};
