const crypto = require("crypto");
const db = require("./db");
const h = require("./helpers");

function parseDeviceAndBrowser(userAgent) {
  const ua = String(userAgent || "");
  let deviceName = "Perangkat Tidak Dikenal";
  let accessMode = "Desktop";

  if (/android/i.test(ua)) {
    deviceName = "Android";
    accessMode = "Mobile";
  } else if (/iphone/i.test(ua)) {
    deviceName = "iPhone";
    accessMode = "Mobile";
  } else if (/ipad/i.test(ua)) {
    deviceName = "iPad";
    accessMode = "Mobile";
  } else if (/windows/i.test(ua)) {
    deviceName = "Windows PC";
    accessMode = "Desktop";
  } else if (/macintosh|mac os x/i.test(ua)) {
    deviceName = "Mac";
    accessMode = "Desktop";
  } else if (/linux/i.test(ua)) {
    deviceName = "Linux PC";
    accessMode = "Desktop";
  }

  let browser = "Browser Lain";
  if (/edg\//i.test(ua)) browser = "Edge";
  else if (/opr\//i.test(ua) || /opera/i.test(ua)) browser = "Opera";
  else if (/chrome|crios/i.test(ua)) browser = "Chrome";
  else if (/firefox|fxios/i.test(ua)) browser = "Firefox";
  else if (/safari/i.test(ua)) browser = "Safari";

  return { deviceName, accessMode, browser };
}

function formatWitaDateAndTime(dateInput) {
  const d = dateInput ? new Date(dateInput) : new Date();
  const datePart = new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Makassar",
    day: "2-digit",
    month: "short",
    year: "numeric"
  }).format(d);
  const timePart = new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Makassar",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  }).format(d).replace(/\./g, ":");
  return { loginDate: datePart, loginTime: `${timePart} WITA` };
}

async function getUserListForLogin() {
  await db.ensureSchemaAndSeed();
  const res = await db.query("SELECT * FROM master_user ORDER BY username ASC");
  return res.rows.map(r => {
    const roleVal = String(r.role || "PIC").trim();
    return {
      username: String(r.username || "").trim(),
      namaLengkap: String(r.nama_lengkap || r.username).trim(),
      role: roleVal,
      namaPicBarang: String(r.nama_pic_barang || "").trim(),
      email: String(r.email || "").trim(),
      status: String(r.status || "Aktif").trim(),
      permissions: h.parsePermissionsJson(roleVal, r.permissions_json),
      warehouseAccess: h.parseWarehouseAccess(roleVal, r.warehouse_access)
    };
  });
}

async function loginWithPassword(identifier, password, forceTakeover = false, reqMeta = {}) {
  const idRaw = String(identifier || "").trim().toLowerCase();
  const pwdRaw = String(password || "");
  if (!idRaw || !pwdRaw) {
    return { success: false, message: "Username/Email dan Password wajib diisi." };
  }

  const parsedDev = parseDeviceAndBrowser(reqMeta.userAgent || "");
  const ipAddress = String(reqMeta.ipAddress || "-").trim() || "-";
  const nowMs = Date.now();
  const { loginDate, loginTime } = formatWitaDateAndTime(nowMs);

  return db.withTransaction(async (client) => {
    const uRes = await client.query(
      "SELECT * FROM master_user WHERE LOWER(username) = $1 OR (email <> '' AND LOWER(email) = $1) LIMIT 1 FOR UPDATE",
      [idRaw]
    );
    if (uRes.rowCount === 0) {
      return { success: false, message: "Username/Email atau Password salah." };
    }

    const userRow = uRes.rows[0];
    const uname = String(userRow.username || "").trim();
    const status = String(userRow.status || "Aktif").trim();
    if (status.toLowerCase() !== "aktif") {
      return { success: false, message: "Akun Anda berstatus Nonaktif. Hubungi Admin." };
    }

    const nowMs = Date.now();
    const lockedUntil = Number(userRow.locked_until) || 0;
    if (lockedUntil > nowMs) {
      const waitMin = Math.ceil((lockedUntil - nowMs) / 60000);
      return {
        success: false,
        locked: true,
        message: "Akun dikunci sementara karena terlalu banyak percobaan login gagal. Coba lagi dalam " + waitMin + " menit."
      };
    }

    const storedHash = String(userRow.pin_hash || "").trim();
    const salt = String(userRow.salt || "").trim();
    if (!storedHash) {
      return { success: false, message: "Akun belum memiliki password. Hubungi Admin atau gunakan Lupa Password." };
    }

    const inputHash = db.hashPassword(pwdRaw, salt);
    if (inputHash !== storedHash) {
      const nextFails = (Number(userRow.failed_attempts) || 0) + 1;
      if (nextFails >= h.MAX_FAILED_LOGIN_ATTEMPTS) {
        await client.query(
          "UPDATE master_user SET failed_attempts = 0, locked_until = $1 WHERE username = $2",
          [nowMs + h.LOCKOUT_DURATION_MS, uname]
        );
        return {
          success: false,
          locked: true,
          message: "Terlalu banyak percobaan gagal (" + h.MAX_FAILED_LOGIN_ATTEMPTS + "x). Akun dikunci selama 15 menit."
        };
      }
      await client.query("UPDATE master_user SET failed_attempts = $1 WHERE username = $2", [nextFails, uname]);
      return {
        success: false,
        message: "Username/Email atau Password salah. Sisa percobaan: " + (h.MAX_FAILED_LOGIN_ATTEMPTS - nextFails) + "."
      };
    }

    await client.query("UPDATE master_user SET failed_attempts = 0, locked_until = 0 WHERE username = $1", [uname]);

    // Tandai sesi idle yang sudah kadaluarsa sebagai Berakhir
    await client.query(
      `UPDATE user_sessions SET status = 'Berakhir'
       WHERE LOWER(COALESCE(username, session_data->>'username')) = LOWER($1)
         AND status = 'Aktif'
         AND ($2 - last_activity) > $3`,
      [uname, nowMs, h.SESSION_IDLE_TIMEOUT_MS]
    );
    await client.query(
      `UPDATE login_activity_logs SET status = 'Berakhir'
       WHERE LOWER(username) = LOWER($1) AND status = 'Aktif'
         AND session_token IN (SELECT token FROM user_sessions WHERE status = 'Berakhir')`,
      [uname]
    );

    // Cek apakah masih ada sesi Aktif di perangkat lain
    const activeRes = await client.query(
      `SELECT token, device_name, access_mode, browser, ip_address, login_date, login_time
       FROM user_sessions
       WHERE LOWER(COALESCE(username, session_data->>'username')) = LOWER($1)
         AND status = 'Aktif'
       ORDER BY last_activity DESC LIMIT 1 FOR UPDATE`,
      [uname]
    );

    if (activeRes.rowCount > 0 && !forceTakeover && String(userRow.role || "").trim().toLowerCase() !== "demo") {
      const act = activeRes.rows[0];
      return {
        success: false,
        activeSessionConflict: true,
        activeDevice: {
          deviceName: String(act.device_name || "Perangkat Lain"),
          accessMode: String(act.access_mode || "Desktop"),
          browser: String(act.browser || "-"),
          ipAddress: String(act.ip_address || "-"),
          loginDate: String(act.login_date || "-"),
          loginTime: String(act.login_time || "-")
        },
        message: "Akun Anda saat ini sedang aktif di perangkat lain."
      };
    }

    let replacedDesc = "";
    if (activeRes.rowCount > 0 && forceTakeover) {
      const newDevLabel = `${parsedDev.deviceName}${parsedDev.accessMode === "Mobile" ? " Mobile" : ""} (${parsedDev.browser})`;
      replacedDesc = `Digantikan oleh ${newDevLabel} (${ipAddress}) pada ${loginDate} ${loginTime}`;
      await client.query(
        `UPDATE user_sessions
         SET status = 'Dicabut',
             revoked_by_device = $1,
             revoked_by_mode = $2,
             revoked_by_date = $3,
             revoked_by_time = $4,
             revoked_at = $5
         WHERE LOWER(COALESCE(username, session_data->>'username')) = LOWER($6)
           AND status = 'Aktif'`,
        [newDevLabel, parsedDev.accessMode, loginDate, loginTime, nowMs, uname]
      );
      await client.query(
        `UPDATE login_activity_logs
         SET status = 'Dicabut', replaced_info = $1
         WHERE LOWER(username) = LOWER($2) AND status = 'Aktif'`,
        [replacedDesc, uname]
      );
    }

    const roleLogin = String(userRow.role || "PIC").trim();
    const userObj = {
      username: uname,
      namaLengkap: String(userRow.nama_lengkap || "").trim(),
      role: roleLogin,
      namaPicBarang: String(userRow.nama_pic_barang || "").trim(),
      email: String(userRow.email || "").trim(),
      status,
      permissions: h.parsePermissionsJson(roleLogin, userRow.permissions_json),
      warehouseAccess: h.parseWarehouseAccess(roleLogin, userRow.warehouse_access)
    };

    const token = crypto.randomUUID();
    const sessionData = { ...userObj, loginAt: nowMs, lastActivity: nowMs };
    await client.query(
      `INSERT INTO user_sessions
        (token, session_data, last_activity, username, status, device_name, access_mode, browser, ip_address, login_date, login_time)
       VALUES ($1, $2, $3, $4, 'Aktif', $5, $6, $7, $8, $9, $10)`,
      [token, JSON.stringify(sessionData), nowMs, uname, parsedDev.deviceName, parsedDev.accessMode, parsedDev.browser, ipAddress, loginDate, loginTime]
    );

    await client.query(
      `INSERT INTO login_activity_logs
        (session_token, username, nama_lengkap, device_name, access_mode, browser, ip_address, login_date, login_time, status, replaced_info)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'Aktif', $10)`,
      [token, uname, userObj.namaLengkap, parsedDev.deviceName, parsedDev.accessMode, parsedDev.browser, ipAddress, loginDate, loginTime, activeRes.rowCount > 0 ? "Mengambil alih sesi perangkat sebelumnya" : "Login normal"]
    );

    return {
      success: true,
      sessionToken: token,
      user: userObj,
      deviceInfo: {
        deviceName: parsedDev.deviceName,
        accessMode: parsedDev.accessMode,
        browser: parsedDev.browser,
        ipAddress,
        loginDate,
        loginTime
      }
    };
  });
}

async function getSessionUser(sessionToken) {
  return h.getSessionUserCore(sessionToken);
}

async function heartbeatSession(sessionToken, clientState = {}) {
  const tok = String(sessionToken || "").trim();
  if (!tok) return { success: false };
  await db.ensureSchemaAndSeed();

  const sRes = await db.query(
    "SELECT status, revoked_by_device, revoked_by_mode, revoked_by_date, revoked_by_time FROM user_sessions WHERE token = $1",
    [tok]
  );
  if (sRes.rowCount === 0) {
    return { success: false, authRequired: true, message: "Sesi tidak ditemukan." };
  }
  const sRow = sRes.rows[0];
  if (String(sRow.status || "") === "Dicabut") {
    return {
      success: false,
      sessionRevoked: true,
      revokedInfo: {
        newDevice: String(sRow.revoked_by_device || "Perangkat Lain"),
        accessMode: String(sRow.revoked_by_mode || "Desktop"),
        loginDate: String(sRow.revoked_by_date || "-"),
        loginTime: String(sRow.revoked_by_time || "-")
      },
      message: "Sesi di perangkat ini telah diakhiri karena akun Anda digunakan untuk masuk pada perangkat lain."
    };
  }

  const user = await h.getSessionUserCore(tok);
  if (!user || !user.username) return { success: false, authRequired: true, message: "Sesi Anda telah berakhir." };

  if (clientState && typeof clientState.isPicking === "boolean") {
    const nowStr = h.formatDateTimeTz(new Date(), "Asia/Jakarta", false);
    if (clientState.isPicking) {
      await db.query(
        `UPDATE employee_live_activities SET updated_at = $1
         WHERE LOWER(employee_id) = LOWER($2) AND activity_status = 'Aktif Picking'`,
        [nowStr, user.username]
      );
    } else {
      await db.query(
        `UPDATE employee_live_activities SET activity_status = 'Standby', updated_at = $1
         WHERE LOWER(employee_id) = LOWER($2) AND activity_status = 'Aktif Picking'`,
        [nowStr, user.username]
      );
    }
  }

  return { success: true, username: user.username, lastActivity: Date.now() };
}

async function logoutUser(sessionToken) {
  const tok = String(sessionToken || "").trim();
  if (!tok) return { success: true };
  await db.query("UPDATE user_sessions SET status = 'Berakhir' WHERE token = $1", [tok]);
  await db.query("UPDATE login_activity_logs SET status = 'Berakhir' WHERE session_token = $1 AND status = 'Aktif'", [tok]);
  return { success: true };
}

async function getLoginActivityLogs(sessionToken) {
  const sessionUser = await h.getSessionUserCore(sessionToken);
  if (!sessionUser || !sessionUser.username) {
    return { success: false, authRequired: true, message: "Sesi login tidak valid." };
  }
  if (String(sessionUser.role || "").trim().toLowerCase() !== "admin") {
    return { success: false, message: "Hanya Administrator yang dapat melihat riwayat aktivitas login." };
  }
  await db.ensureSchemaAndSeed();
  const res = await db.query(
    `SELECT id, username, nama_lengkap, device_name, access_mode, browser, ip_address, login_date, login_time, status, replaced_info
     FROM login_activity_logs
     ORDER BY id DESC LIMIT 150`
  );
  return {
    success: true,
    logs: res.rows.map(r => ({
      id: Number(r.id),
      username: String(r.username || ""),
      namaLengkap: String(r.nama_lengkap || r.username || ""),
      deviceName: String(r.device_name || "-"),
      accessMode: String(r.access_mode || "Desktop"),
      browser: String(r.browser || "-"),
      ipAddress: String(r.ip_address || "-"),
      loginDate: String(r.login_date || "-"),
      loginTime: String(r.login_time || "-"),
      status: String(r.status || "Aktif"),
      replacedInfo: String(r.replaced_info || "-")
    }))
  };
}

async function requestPasswordReset(email) {
  const emailTarget = String(email || "").trim().toLowerCase();
  if (!emailTarget || emailTarget.indexOf("@") === -1) {
    return { success: false, message: "Masukkan alamat email yang valid." };
  }

  return db.withTransaction(async (client) => {
    const res = await client.query(
      "SELECT * FROM master_user WHERE LOWER(email) = $1 AND LOWER(status) = 'aktif' LIMIT 1 FOR UPDATE",
      [emailTarget]
    );
    if (res.rowCount === 0) {
      return { success: false, message: "Email tidak terdaftar atau akun sedang nonaktif." };
    }
    const userRow = res.rows[0];
    const code = String(Math.floor(100000 + Math.random() * 900000));
    const salt = String(userRow.salt || "").trim() || db.generateSalt();
    const codeHash = db.hashPassword(code, salt);
    const expiresAt = Date.now() + h.RESET_CODE_EXPIRY_MS;

    await client.query(
      "UPDATE master_user SET salt = $1, reset_token_hash = $2, reset_token_expires = $3 WHERE username = $4",
      [salt, codeHash, expiresAt, userRow.username]
    );

    return {
      success: true,
      emailSent: false,
      message: "Kode verifikasi berhasil dibuat (berlaku 15 menit). Kode verifikasi: " + code
    };
  });
}

async function resetPasswordWithCode(email, verificationCode, newPassword) {
  const emailTarget = String(email || "").trim().toLowerCase();
  const codeRaw = String(verificationCode || "").trim();
  const newPwd = String(newPassword || "");

  if (!emailTarget || !codeRaw) return { success: false, message: "Email dan kode verifikasi wajib diisi." };
  if (newPwd.length < 6) return { success: false, message: "Password baru minimal 6 karakter." };

  return db.withTransaction(async (client) => {
    const res = await client.query("SELECT * FROM master_user WHERE LOWER(email) = $1 LIMIT 1 FOR UPDATE", [emailTarget]);
    if (res.rowCount === 0) return { success: false, message: "Email tidak terdaftar." };

    const userRow = res.rows[0];
    const storedTokenHash = String(userRow.reset_token_hash || "").trim();
    const expiresAt = Number(userRow.reset_token_expires) || 0;
    const oldSalt = String(userRow.salt || "").trim();

    if (!storedTokenHash || !expiresAt || Date.now() > expiresAt) {
      return { success: false, message: "Kode verifikasi tidak valid atau sudah kedaluwarsa. Minta kode baru." };
    }
    if (db.hashPassword(codeRaw, oldSalt) !== storedTokenHash) {
      return { success: false, message: "Kode verifikasi salah." };
    }

    const newSalt = db.generateSalt();
    const newHash = db.hashPassword(newPwd, newSalt);
    const nowStr = h.formatDateTimeTz(new Date(), "Asia/Jakarta", true);

    await client.query(
      `UPDATE master_user
       SET pin_hash = $1, salt = $2, reset_token_hash = '', reset_token_expires = 0, failed_attempts = 0, locked_until = 0, updated_at = $3
       WHERE username = $4`,
      [newHash, newSalt, nowStr, userRow.username]
    );
    return { success: true, message: "Password berhasil direset! Silakan login menggunakan password baru." };
  });
}

async function changeUserPassword(sessionToken, oldPassword, newPassword) {
  const sessionUser = await h.getSessionUserCore(sessionToken);
  if (!sessionUser || !sessionUser.username) {
    return { success: false, message: "Sesi login tidak valid atau telah berakhir." };
  }
  const oldPwd = String(oldPassword || "");
  const newPwd = String(newPassword || "");
  if (!oldPwd || !newPwd) return { success: false, message: "Password lama dan password baru wajib diisi." };
  if (newPwd.length < 6) return { success: false, message: "Password baru minimal 6 karakter." };
  if (oldPwd === newPwd) return { success: false, message: "Password baru tidak boleh sama dengan password lama." };

  return db.withTransaction(async (client) => {
    const res = await client.query(
      "SELECT * FROM master_user WHERE LOWER(username) = LOWER($1) LIMIT 1 FOR UPDATE",
      [sessionUser.username]
    );
    if (res.rowCount === 0) return { success: false, message: "Akun tidak ditemukan." };
    const userRow = res.rows[0];
    const oldSalt = String(userRow.salt || "").trim();
    const oldHash = String(userRow.pin_hash || "").trim();
    if (db.hashPassword(oldPwd, oldSalt) !== oldHash) {
      return { success: false, message: "Password lama tidak sesuai." };
    }
    const newSalt = db.generateSalt();
    const newHash = db.hashPassword(newPwd, newSalt);
    const nowStr = h.formatDateTimeTz(new Date(), "Asia/Jakarta", true);
    await client.query(
      "UPDATE master_user SET pin_hash = $1, salt = $2, updated_at = $3 WHERE username = $4",
      [newHash, newSalt, nowStr, userRow.username]
    );
    return { success: true, message: "Password berhasil diperbarui." };
  });
}

async function saveMasterUser(userData, sessionToken) {
  const sessionUser = await h.getSessionUserCore(sessionToken);
  if (!sessionUser || String(sessionUser.role || "").toLowerCase() !== "admin") {
    return { success: false, message: "Hanya Admin yang dapat mengelola data akun pengguna." };
  }

  const origUname = String(userData.originalUsername || "").trim().toLowerCase();
  const uname = String(userData.username || "").trim().toLowerCase();
  const nama = String(userData.namaLengkap || "").trim();
  const role = String(userData.role || "PIC").trim() || "PIC";
  const isAdminRole = role.toLowerCase() === "admin";
  const namaPic = isAdminRole ? "-" : nama;
  const status = String(userData.status || "Aktif").trim() === "Nonaktif" ? "Nonaktif" : "Aktif";
  const email = String(userData.email || "").trim().toLowerCase();
  const rawPassword = String(userData.password || "");
  const selfLower = String(sessionUser.username || "").trim().toLowerCase();
  const isRenaming = Boolean(origUname && origUname !== uname);
  const isSelf = Boolean((origUname && origUname === selfLower) || (!origUname && uname === selfLower));

  if (!uname || !nama) return { success: false, message: "Username dan Nama Lengkap wajib diisi." };
  if (!/^[a-z0-9._-]{3,40}$/.test(uname)) {
    return { success: false, message: "Username hanya boleh huruf kecil, angka, titik (.), garis bawah (_), atau strip (-) — min. 3 karakter tanpa spasi." };
  }
  if (isSelf && (status !== "Aktif" || !isAdminRole)) {
    return { success: false, message: "Anda tidak dapat menonaktifkan atau menurunkan role akun Anda sendiri." };
  }

  let renamedSelf = false;
  await db.withTransaction(async (client) => {
    const lookupKey = origUname || uname;
    const existingRes = await client.query("SELECT * FROM master_user WHERE LOWER(username) = $1 FOR UPDATE", [lookupKey]);
    const existingRow = existingRes.rowCount > 0 ? existingRes.rows[0] : null;
    if (!existingRow && rawPassword.length < 6) {
      throw new Error("Password awal minimal 6 karakter wajib diisi untuk akun baru.");
    }
    if (rawPassword && rawPassword.length < 6) {
      throw new Error("Password minimal 6 karakter.");
    }

    if (isRenaming && existingRow) {
      const dupRes = await client.query("SELECT username FROM master_user WHERE LOWER(username) = $1 LIMIT 1", [uname]);
      if (dupRes.rowCount > 0) {
        throw new Error("Username [@" + uname + "] sudah digunakan oleh akun lain.");
      }
    }

    const salt = rawPassword ? db.generateSalt() : (existingRow ? String(existingRow.salt || "") : db.generateSalt());
    const hash = rawPassword ? db.hashPassword(rawPassword, salt) : (existingRow ? String(existingRow.pin_hash || "") : "");
    const nowStr = h.formatDateTimeTz(new Date(), "Asia/Jakarta", true);

    const permsObj = userData.permissions
      ? h.parsePermissionsJson(role, JSON.stringify(userData.permissions))
      : (existingRow ? h.parsePermissionsJson(role, existingRow.permissions_json) : h.getDefaultPermissionsForRole(role));
    const whArr = userData.warehouseAccess
      ? h.parseWarehouseAccess(role, userData.warehouseAccess)
      : (existingRow ? h.parseWarehouseAccess(role, existingRow.warehouse_access) : ["Semua Gudang"]);

    if (isRenaming && existingRow) {
      await client.query(
        `UPDATE master_user
         SET username = $1,
             nama_lengkap = $2,
             role = $3,
             nama_pic_barang = $4,
             pin_hash = $5,
             status = $6,
             email = $7,
             salt = $8,
             failed_attempts = 0,
             locked_until = 0,
             updated_at = $9,
             permissions_json = $10,
             warehouse_access = $11
         WHERE LOWER(username) = $12`,
        [uname, nama, role, namaPic, hash, status, email, salt, nowStr, isAdminRole ? "" : JSON.stringify(permsObj), JSON.stringify(whArr), origUname]
      );
      await client.query(
        `UPDATE user_sessions
         SET username = $1,
             session_data = jsonb_set(session_data, '{username}', to_jsonb($1::text), true)
         WHERE LOWER(COALESCE(username, session_data->>'username')) = $2`,
        [uname, origUname]
      );
      await client.query(
        `UPDATE user_sessions
         SET session_data = jsonb_set(session_data, '{namaLengkap}', to_jsonb($1::text), true)
         WHERE LOWER(username) = $2`,
        [nama, uname]
      );
      if (origUname === selfLower) renamedSelf = true;
    } else {
      await client.query(
        `INSERT INTO master_user
          (username, nama_lengkap, role, nama_pic_barang, pin_hash, status, email, salt, failed_attempts, locked_until, updated_at, permissions_json, warehouse_access)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,0,0,$9,$10,$11)
         ON CONFLICT (username) DO UPDATE SET
           nama_lengkap = EXCLUDED.nama_lengkap,
           role = EXCLUDED.role,
           nama_pic_barang = EXCLUDED.nama_pic_barang,
           pin_hash = EXCLUDED.pin_hash,
           status = EXCLUDED.status,
           email = EXCLUDED.email,
           salt = EXCLUDED.salt,
           failed_attempts = 0,
           locked_until = 0,
           updated_at = EXCLUDED.updated_at,
           permissions_json = EXCLUDED.permissions_json,
           warehouse_access = EXCLUDED.warehouse_access`,
        [uname, nama, role, namaPic, hash, status, email, salt, nowStr, isAdminRole ? "" : JSON.stringify(permsObj), JSON.stringify(whArr)]
      );
    }
  }).catch(err => {
    throw err;
  });

  return {
    success: true,
    renamedSelf,
    newUsername: uname,
    newNamaLengkap: nama,
    message: isRenaming
      ? "Username berhasil diubah dari [@" + origUname + "] menjadi [@" + uname + "]."
      : "Akun [" + uname + "] berhasil disimpan.",
    userList: await getUserListForLogin()
  };
}

async function toggleUserStatus(targetUsername, newStatus, sessionToken) {
  const sessionUser = await h.getSessionUserCore(sessionToken);
  if (!sessionUser || String(sessionUser.role || "").toLowerCase() !== "admin") {
    return { success: false, message: "Hanya Admin yang dapat mengubah status akun." };
  }
  const target = String(targetUsername || "").trim().toLowerCase();
  if (!target) return { success: false, message: "Username target tidak valid." };
  if (target === String(sessionUser.username || "").trim().toLowerCase()) {
    return { success: false, message: "Anda tidak dapat menonaktifkan akun Anda sendiri." };
  }

  const nextStatus = String(newStatus || "").trim() === "Nonaktif" ? "Nonaktif" : "Aktif";
  const nowStr = h.formatDateTimeTz(new Date(), "Asia/Jakarta", true);
  const res = await db.query(
    "UPDATE master_user SET status = $1, updated_at = $2 WHERE LOWER(username) = $3 RETURNING username",
    [nextStatus, nowStr, target]
  );
  if (res.rowCount === 0) return { success: false, message: "Akun [" + target + "] tidak ditemukan." };

  return {
    success: true,
    message: "Akun [" + target + "] berhasil diubah menjadi " + nextStatus + ".",
    userList: await getUserListForLogin()
  };
}

async function saveUserPermissions(targetUsername, permissions, warehouseAccess, sessionToken) {
  const sessionUser = await h.getSessionUserCore(sessionToken);
  if (!sessionUser || String(sessionUser.role || "").toLowerCase() !== "admin") {
    return { success: false, message: "Hanya Admin yang dapat mengatur hak akses karyawan." };
  }
  const target = String(targetUsername || "").trim().toLowerCase();
  if (!target) return { success: false, message: "Username target tidak valid." };
  if (target === String(sessionUser.username || "").trim().toLowerCase()) {
    return { success: false, message: "Pengguna tidak dapat mengubah hak akses miliknya sendiri." };
  }

  const uRes = await db.query("SELECT username, role FROM master_user WHERE LOWER(username) = $1", [target]);
  if (uRes.rowCount === 0) return { success: false, message: "Akun [" + target + "] tidak ditemukan." };

  const roleVal = String(uRes.rows[0].role || "PIC").trim();
  if (roleVal.toLowerCase() === "admin") {
    return { success: false, message: "Akun Administrator selalu memiliki Full Access dan akses Semua Gudang." };
  }

  const normPerms = h.parsePermissionsJson(roleVal, JSON.stringify(permissions || {}));
  const normWh = h.parseWarehouseAccess(roleVal, warehouseAccess);
  const nowStr = h.formatDateTimeTz(new Date(), "Asia/Jakarta", true);

  await db.query(
    "UPDATE master_user SET permissions_json = $1, warehouse_access = $2, updated_at = $3 WHERE LOWER(username) = $4",
    [JSON.stringify(normPerms), JSON.stringify(normWh), nowStr, target]
  );

  return {
    success: true,
    message: "Hak akses & gudang untuk [" + target + "] berhasil diperbarui dan langsung aktif.",
    userList: await getUserListForLogin()
  };
}

async function loginDemoAccount(reqMeta = {}) {
  await db.ensureSchemaAndSeed();
  const parsedDev = parseDeviceAndBrowser(reqMeta.userAgent || "");
  const ipAddress = String(reqMeta.ipAddress || "-").trim() || "-";
  const nowMs = Date.now();
  const { loginDate, loginTime } = formatWitaDateAndTime(nowMs);
  const nowStr = h.formatDateTimeTz(new Date(), "Asia/Jakarta", true);

  const demoPerms = {};
  Object.keys(h.MENU_PERMISSION_SCHEMA).forEach(menu => {
    demoPerms[menu] = {};
    h.MENU_PERMISSION_SCHEMA[menu].forEach(act => {
      demoPerms[menu][act] = (act === "view");
    });
  });

  return db.withTransaction(async (client) => {
    const uname = "demo";
    const existRes = await client.query("SELECT username FROM master_user WHERE LOWER(username) = $1 LIMIT 1", [uname]);
    if (existRes.rowCount === 0) {
      const randSalt = crypto.randomBytes(16).toString("hex");
      const randHash = db.hashPassword(crypto.randomBytes(32).toString("hex"), randSalt);
      await client.query(
        `INSERT INTO master_user
          (username, nama_lengkap, role, nama_pic_barang, email, status, pin_hash, salt, permissions_json, warehouse_access, updated_at)
         VALUES ($1, 'Pengunjung Demo', 'Demo', 'Demo Viewer', '', 'Aktif', $2, $3, $4, $5, $6)`,
        [uname, randHash, randSalt, JSON.stringify(demoPerms), JSON.stringify(["Semua Gudang"]), nowStr]
      );
    } else {
      await client.query(
        `UPDATE master_user
         SET role = 'Demo', status = 'Aktif', permissions_json = $1, warehouse_access = $2, updated_at = $3
         WHERE LOWER(username) = $4`,
        [JSON.stringify(demoPerms), JSON.stringify(["Semua Gudang"]), nowStr, uname]
      );
    }

    const userObj = {
      username: uname,
      namaLengkap: "Pengunjung Demo",
      role: "Demo",
      namaPicBarang: "Demo Viewer",
      email: "",
      status: "Aktif",
      permissions: demoPerms,
      warehouseAccess: ["Semua Gudang"]
    };

    const token = crypto.randomUUID();
    const sessionData = { ...userObj, loginAt: nowMs, lastActivity: nowMs };
    await client.query(
      `INSERT INTO user_sessions
        (token, session_data, last_activity, username, status, device_name, access_mode, browser, ip_address, login_date, login_time)
       VALUES ($1, $2, $3, $4, 'Aktif', $5, $6, $7, $8, $9, $10)`,
      [token, JSON.stringify(sessionData), nowMs, uname, parsedDev.deviceName, parsedDev.accessMode, parsedDev.browser, ipAddress, loginDate, loginTime]
    );

    await client.query(
      `INSERT INTO login_activity_logs
        (session_token, username, nama_lengkap, device_name, access_mode, browser, ip_address, login_date, login_time, status, replaced_info)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'Aktif', 'Login Akun Demo (Read-Only)')`,
      [token, uname, userObj.namaLengkap, parsedDev.deviceName, parsedDev.accessMode, parsedDev.browser, ipAddress, loginDate, loginTime]
    );

    return {
      success: true,
      sessionToken: token,
      user: userObj,
      deviceInfo: {
        deviceName: parsedDev.deviceName,
        accessMode: parsedDev.accessMode,
        browser: parsedDev.browser,
        ipAddress,
        loginDate,
        loginTime
      }
    };
  });
}

module.exports = {
  getUserListForLogin,
  loginWithPassword,
  loginDemoAccount,
  getSessionUser,
  heartbeatSession,
  logoutUser,
  getLoginActivityLogs,
  requestPasswordReset,
  resetPasswordWithCode,
  changeUserPassword,
  saveMasterUser,
  toggleUserStatus,
  saveUserPermissions
};
