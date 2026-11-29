'use strict';
// Line-by-line port of gas-backend/Code.gs api* functions to Node + SQLite.
// Same names, same arguments, same return shapes. Google-only features
// (Drive upload, e-mail) are relayed to Apps Script via relay.js.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const S = require('./store');
const relay = require('./relay');

const SESSION_SECRET = (process.env.MC_SESSION_SECRET || '').trim();

// ---------------- in-memory cache (replaces CacheService) ----------------
const memCache = new Map();
const cache = {
  get(k) { const e = memCache.get(k); if (!e) return null; if (Date.now() > e.exp) { memCache.delete(k); return null; } return e.v; },
  put(k, v, ttlSec) { memCache.set(k, { v: String(v), exp: Date.now() + ttlSec * 1000 }); },
  remove(k) { memCache.delete(k); },
};
setInterval(() => { const n = Date.now(); for (const [k, e] of memCache) if (n > e.exp) memCache.delete(k); }, 60000).unref();

const USERS_HEADERS = ["id", "name", "phone", "email", "role", "status", "batchId", "passcode", "address", "dob", "joinDate", "profilePhotoUrl", "monthlyFee", "pendingMonths", "exemptReason", "paymentStatus", "createdAt", "updatedAt", "excusedDates", "reapplyReason", "rejectReason", "showPaymentNudge", "salt", "tokenVersion"];
const SESSIONS_HEADERS = ["tokenHash", "userId", "role", "batchId", "name", "phone", "createdAt", "expiresAt"];

function readSheet(name) {
  if (name === 'users') S.ensureSheetHeaders('users', USERS_HEADERS.slice(0, 23));
  else if (name === 'payments') S.ensureSheetHeaders('payments', ["id", "studentId", "month", "amount", "status", "transactionId", "paidDate", "proofImage", "paymentMode", "remarks", "createdAt"]);
  return S.readSheet(name);
}
let cachedBatches = null;
let cachedBatchesTime = 0;
function invalidateBatchesCache() { cachedBatches = null; cachedBatchesTime = 0; }

let cachedLibrarySummaries = null;
let cachedLibrarySummariesTime = 0;
const examDetailsCache = new Map();
function invalidateLibraryCache(itemId) {
  cachedLibrarySummaries = null;
  cachedLibrarySummariesTime = 0;
  cache.remove("all_exams_v2");
  if (itemId) examDetailsCache.delete(String(itemId).trim());
  else examDetailsCache.clear();
}

let cachedExamSessions = null;
let cachedExamSessionsTime = 0;
function invalidateExamSessionsCache() { cachedExamSessions = null; cachedExamSessionsTime = 0; }

function saveRow(sheet, dataObj) {
  if (sheet === 'batches') invalidateBatchesCache();
  else if (sheet === 'library') invalidateLibraryCache();
  else if (sheet === 'examSessions') invalidateExamSessionsCache();
  return S.saveRow(sheet, dataObj);
}
function updateRow(sheet, id, updateObj) {
  if (sheet === 'batches') invalidateBatchesCache();
  else if (sheet === 'library') invalidateLibraryCache(id);
  else if (sheet === 'examSessions') invalidateExamSessionsCache();
  return S.updateRow(sheet, id, updateObj);
}
function deleteRow(sheet, id) {
  if (sheet === 'batches') invalidateBatchesCache();
  else if (sheet === 'library') invalidateLibraryCache(id);
  else if (sheet === 'examSessions') invalidateExamSessionsCache();
  return S.deleteRow(sheet, id);
}
function deleteMultipleRows(sheet, col, val) {
  if (sheet === 'batches') invalidateBatchesCache();
  else if (sheet === 'library') invalidateLibraryCache();
  else if (sheet === 'examSessions') invalidateExamSessionsCache();
  return S.deleteMultipleRows(sheet, col, val);
}
function markSnapshotDirty() {}

// ---------------- crypto helpers ----------------
function sha256hex(str) { return crypto.createHash('sha256').update(String(str), 'utf8').digest('hex'); }
function hashPasscode(passcode, salt) { return sha256hex(String(salt) + ":" + String(passcode).trim()); }
function generateSalt() { return crypto.randomUUID().replace(/-/g, '').substring(0, 16); }
function generateSessionToken() { return crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, ''); }
function computeTokenHash(token) { return sha256hex(String(token)); }
function computeHmacHex(message, secret) { return crypto.createHmac('sha256', String(secret)).update(String(message), 'utf8').digest('hex'); }

function cleanUserResponse(user) {
  if (!user || typeof user !== 'object') return user;
  const clone = {};
  for (const k in user) {
    if (k !== 'passcode' && k !== 'otpCode' && k !== 'otpExpiry' && k !== 'salt' && k !== 'tokenHash') clone[k] = user[k];
  }
  return clone;
}

// Profile photo: small data:image (WebP/JPEG/PNG) made on the phone, or an old https link.
const PHOTO_MAX_CHARS = 200000;
function sanitizePhoto(v) {
  if (v === undefined) return undefined;
  const s = String(v || '').trim();
  if (!s) return '';
  if (/^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(s) && s.length <= PHOTO_MAX_CHARS) return s;
  if (/^https:\/\/[^\s"'<>]{1,500}$/.test(s)) return s;
  return null; // rejected
}

function cleanPhone(p) {
  if (p === undefined || p === null) return "";
  let s = String(p).trim();
  if (s.toLowerCase().indexOf('e') !== -1) {
    const num = Number(p);
    if (!isNaN(num)) s = num.toFixed(0);
  }
  if (s.indexOf('.') !== -1) s = s.split('.')[0];
  const digits = s.replace(/\D/g, '');
  if (digits.length >= 10) return digits.slice(-10);
  return digits;
}

// ---------------- sessions ----------------
function createSignedSessionToken(user, expiresAtMs) {
  if (!SESSION_SECRET) return generateSessionToken();
  const payloadObj = {
    userId: String(user.id),
    role: user.role || 'student',
    batchId: String(user.batchId || ''),
    tv: Number(user.tokenVersion || 1),
    iat: Date.now(),
    exp: expiresAtMs,
    jti: crypto.randomUUID().replace(/-/g, '').substring(0, 16),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  return payloadB64 + "." + computeHmacHex(payloadB64, SESSION_SECRET);
}

function createSession(user) {
  const now = new Date();
  const expiresAtMs = now.getTime() + 30 * 24 * 60 * 60 * 1000;
  const token = createSignedSessionToken(user, expiresAtMs);
  const tokenHash = computeTokenHash(token);
  const sessionData = {
    tokenHash: tokenHash,
    userId: String(user.id),
    role: user.role || 'student',
    batchId: String(user.batchId || ''),
    name: user.name || '',
    phone: cleanPhone(user.phone),
    createdAt: now.toISOString(),
    expiresAt: new Date(expiresAtMs).toISOString(),
  };
  cache.put("sess_" + tokenHash, JSON.stringify(sessionData), 21600);
  S.ensureSheetHeaders("sessions", SESSIONS_HEADERS);
  saveRow("sessions", Object.assign({}, sessionData));
  return token;
}

function validateSessionToken(token) {
  if (!token || typeof token !== 'string') return null;
  const dotIdx = token.indexOf('.');
  if (dotIdx > 0 && dotIdx < token.length - 1 && SESSION_SECRET) {
    try {
      const payloadB64 = token.substring(0, dotIdx);
      const sigHex = token.substring(dotIdx + 1).toLowerCase();
      const expected = computeHmacHex(payloadB64, SESSION_SECRET).toLowerCase();
      if (sigHex.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sigHex), Buffer.from(expected))) return null;
      const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
      if (!payload || !payload.exp || Date.now() >= Number(payload.exp)) return null;
    } catch (e) { return null; }
  }
  const tokenHash = computeTokenHash(token);
  const cached = cache.get("sess_" + tokenHash);
  if (cached) {
    try {
      const sess = JSON.parse(cached);
      if (new Date(sess.expiresAt).getTime() > Date.now()) return sess;
    } catch (e) {}
  }
  const found = S.readSheet("sessions").find(s => s.tokenHash === tokenHash);
  if (!found) return null;
  if (new Date(found.expiresAt).getTime() <= Date.now()) return null;
  cache.put("sess_" + tokenHash, JSON.stringify(found), 21600);
  return found;
}

function revokeUserSessions(userId) {
  const past = new Date(0).toISOString();
  S.mapRows("sessions", (o) => {
    if (String(o.userId).trim() === String(userId).trim()) {
      if (o.tokenHash) cache.remove("sess_" + o.tokenHash);
      o.expiresAt = past;
      return o;
    }
    return null;
  });
}

function bumpUserTokenVersionAndNotifyVps(userId, opts) {
  opts = opts || {};
  revokeUserSessions(userId);
  S.ensureSheetHeaders("users", USERS_HEADERS);
  let newTv = 2;
  if (!opts.deleted) {
    const u = readSheet("users").find(x => String(x.id).trim() === String(userId).trim());
    const curTv = (u && u.tokenVersion) ? Number(u.tokenVersion) : 1;
    newTv = curTv + 1;
    updateRow("users", userId, { tokenVersion: newTv });
  }
  return newTv;
}

// Daily cleanup of expired session rows (keeps table small)
function purgeExpiredSessions() {
  const cutoff = Date.now() - 24 * 3600 * 1000;
  return S.deleteWhere("sessions", s => { const t = new Date(s.expiresAt).getTime(); return !isNaN(t) && t < cutoff; });
}

// =========================================================================
// USERS / AUTH
// =========================================================================
function apiLogoutUser(session) {
  try {
    if (session && session.userId) revokeUserSessions(session.userId);
    return { success: true };
  } catch (e) { return { success: false, error: String(e) }; }
}

function apiGetUsers() {
  try {
    return { success: true, data: readSheet("users").map(u => cleanUserResponse(u)) };
  } catch (err) { return { success: false, error: String(err) }; }
}

function apiHealStudentIds() {
  try {
    const users = readSheet("users");
    const usedIds = {}; const idMap = {};
    let healedCount = 0, updatedRows = 0;
    // users rows are rewritten in order
    let idx = 0;
    S.mapRows("users", (o) => {
      const oldId = String(o.id === undefined ? '' : o.id).trim();
      idx++;
      let needs = false;
      if (!oldId || oldId === "undefined" || oldId === "null") needs = true;
      else if (usedIds[oldId]) needs = true;
      if (needs) {
        const newId = S.uuid();
        if (oldId && oldId !== "undefined" && oldId !== "null") idMap[oldId] = newId;
        o.id = newId; usedIds[newId] = true; healedCount++;
        return o;
      }
      usedIds[oldId] = true;
      return null;
    });
    void users;
    if (Object.keys(idMap).length > 0) {
      for (const sName of ["payments", "attendance", "examResults"]) {
        updatedRows += S.mapRows(sName, (o) => {
          const cur = String(o.studentId === undefined ? '' : o.studentId).trim();
          if (idMap[cur]) { o.studentId = idMap[cur]; return o; }
          return null;
        });
      }
      updatedRows += S.mapRows("examSessions", (o) => {
        let uids = [];
        try { uids = JSON.parse(o.participantUids || "[]"); } catch (e) { return null; }
        if (!Array.isArray(uids)) return null;
        let changed = false;
        for (let i = 0; i < uids.length; i++) if (idMap[uids[i]]) { uids[i] = idMap[uids[i]]; changed = true; }
        if (changed) { o.participantUids = JSON.stringify(uids); return o; }
        return null;
      });
    }
    return { success: true, healedCount, updatedRows, idMap };
  } catch (err) { return { success: false, error: String(err) }; }
}

function apiSaveUser(userData, session) {
  try {
    if (!userData) return { success: false, error: "No user data provided" };
    const users = readSheet("users");
    let existingUser = null;
    if (userData.id) existingUser = users.find(u => String(u.id) === String(userData.id));
    if (!existingUser && userData.phone) existingUser = users.find(u => cleanPhone(u.phone) === cleanPhone(userData.phone));

    const reapply = { status: userData.status, batchId: userData.batchId, joinDate: userData.joinDate };
    if (session && session.role !== 'admin') {
      if (existingUser && String(existingUser.id) !== String(session.userId)) return { success: false, error: "Forbidden: Cannot edit other users' profile", code: 403 };
      if (userData.id && String(userData.id) !== String(session.userId)) return { success: false, error: "Forbidden: Cannot edit other users' profile", code: 403 };
      const allowed = ["name", "address", "dob", "profilePhotoUrl"];
      const filtered = {};
      for (const key of allowed) if (userData[key] !== undefined) filtered[key] = userData[key];
      userData = filtered;
      if (existingUser) userData.id = existingUser.id;
      // re-apply / complete profile: a rejected or incomplete student may send the request again (status -> pending)
      const cur = existingUser ? String(existingUser.status || '').toLowerCase() : '';
      if (existingUser && (cur === 'rejected' || cur === 'incomplete') && reapply && String(reapply.status || '') === 'pending') {
        const known = new Set(readSheet("batches").map(b => String(b.id)));
        const chosen = String(reapply.batchId || '').split(',').map(x => x.trim()).filter(Boolean);
        if (!chosen.length || chosen.some(id => !known.has(id))) return { success: false, error: "ব্যাচ নির্বাচন ঠিক হয়নি।" };
        userData.status = 'pending';
        userData.batchId = chosen.join(', ');
        if (reapply.joinDate) userData.joinDate = String(reapply.joinDate).slice(0, 20);
      }
    }
    if (userData.profilePhotoUrl !== undefined) {
      const ph = sanitizePhoto(userData.profilePhotoUrl);
      if (ph === null) return { success: false, error: "ছবিটা নেওয়া গেল না (খুব বড় বা ভুল ফরম্যাট)। আবার চেষ্টা করুন।" };
      userData.profilePhotoUrl = ph;
    }

    if (existingUser) {
      const safe = {};
      for (const key in userData) {
        if (key !== 'id') {
          if (key === 'passcode' && (!userData[key] || String(userData[key]).trim() === '')) continue;
          safe[key] = userData[key];
        }
      }
      // Admin setting a new passcode through edit form: store it hashed (GAS stored whatever was sent)
      if (safe.passcode !== undefined) {
        const salt = generateSalt();
        safe.salt = salt;
        safe.passcode = hashPasscode(String(safe.passcode).trim(), salt);
      }
      const updated = updateRow("users", existingUser.id, safe);
      const ret = updated ? updated : {};
      ret.id = existingUser.id;
      return { success: true, data: cleanUserResponse(ret) };
    } else {
      userData.role = userData.role || "student";
      userData.status = userData.status || "incomplete";
      userData.paymentStatus = userData.paymentStatus || "unpaid";
      userData.monthlyFee = userData.monthlyFee !== undefined && userData.monthlyFee !== '' && userData.monthlyFee !== null ? Number(userData.monthlyFee) : 500;
      userData.tokenVersion = 1;
      const raw = userData.passcode ? String(userData.passcode).trim() : cleanPhone(userData.phone);
      const salt = generateSalt();
      userData.salt = salt;
      userData.passcode = hashPasscode(raw, salt);
      const saved = saveRow("users", userData);
      return { success: true, data: cleanUserResponse(saved) };
    }
  } catch (err) { return { success: false, error: String(err) }; }
}

function apiRegisterUser(userData) {
  try {
    if (!userData || !userData.phone) return { success: false, error: "ফোন নম্বর দেওয়া হয়নি।" };
    if (!userData.name) return { success: false, error: "নাম দেওয়া হয়নি।" };
    if (!userData.batchId) return { success: false, error: "ব্যাচ নির্বাচন করা হয়নি।" };
    // public form: keep only the fields a new student may fill in
    const pick = {};
    for (const k of ["name", "phone", "email", "address", "batchId", "joinDate", "dob", "profilePhotoUrl"]) if (userData[k] !== undefined) pick[k] = String(userData[k]).slice(0, k === "profilePhotoUrl" ? PHOTO_MAX_CHARS : 500);
    userData = pick;
    // every chosen batch must exist
    const known = new Set(readSheet("batches").map(b => String(b.id)));
    const chosen = String(userData.batchId || '').split(',').map(x => x.trim()).filter(Boolean);
    if (!chosen.length || chosen.some(id => !known.has(id))) return { success: false, error: "ব্যাচ নির্বাচন ঠিক হয়নি, আবার বেছে নিন।" };
    userData.batchId = chosen.join(', ');
    if (userData.profilePhotoUrl !== undefined) {
      const ph = sanitizePhoto(userData.profilePhotoUrl);
      if (ph === null) return { success: false, error: "ছবিটা নেওয়া গেল না। ছবি ছাড়া আবার জমা দিন।" };
      userData.profilePhotoUrl = ph;
    }
    const users = readSheet("users");
    const cleanedPhone = cleanPhone(userData.phone);
    const existingUser = users.find(u => cleanPhone(u.phone) === cleanedPhone);
    if (existingUser) {
      const st = String(existingUser.status || "pending").toLowerCase().trim();
      return { success: true, status: st, message: "User already exists" };
    }
    const salt = generateSalt();
    userData.salt = salt;
    userData.role = "student";
    userData.status = "pending";
    userData.paymentStatus = "unpaid";
    userData.monthlyFee = 500;
    userData.tokenVersion = 1;
    userData.passcode = hashPasscode(cleanedPhone, salt);
    userData.createdAt = S.nowIso();
    S.ensureSheetHeaders("users", USERS_HEADERS);
    const saved = saveRow("users", userData);
    return { success: true, data: cleanUserResponse(saved) };
  } catch (err) { return { success: false, error: String(err) }; }
}

function removeUserFromExamSessions(userId) {
  S.mapRows("examSessions", (o) => {
    let uids = [];
    try { uids = JSON.parse(o.participantUids || "[]"); } catch (e) { return null; }
    if (!Array.isArray(uids)) return null;
    const before = uids.length;
    uids = uids.filter(uid => String(uid) !== String(userId));
    if (uids.length !== before) { o.participantUids = JSON.stringify(uids); return o; }
    return null;
  });
}

function apiDeleteUser(userId) {
  try {
    deleteMultipleRows("payments", "studentId", userId);
    deleteMultipleRows("attendance", "studentId", userId);
    deleteMultipleRows("examResults", "studentId", userId);
    removeUserFromExamSessions(userId);
    // the student's own messages go too (exam notifications stay: they schedule the whole batch)
    S.deleteWhere("notifications", n => String(n.senderId || '') === String(userId) && String(n.type || '') !== 'exam_request');
    const success = deleteRow("users", userId); // photo + last-exam summary live in this row
    bumpUserTokenVersionAndNotifyVps(userId, { deleted: true });
    return { success };
  } catch (err) { return { success: false, error: String(err) }; }
}

function apiUpdateUserStatus(userId, status, rejectReason) {
  try {
    const updates = { status: status, updatedAt: S.nowIso() };
    if (status === 'active') updates.paymentStatus = 'unpaid';
    if (rejectReason) { updates.reapplyReason = rejectReason; updates.rejectReason = rejectReason; }
    const updated = updateRow("users", userId, updates);
    bumpUserTokenVersionAndNotifyVps(userId, { status });
    return { success: true, data: updated };
  } catch (err) { return { success: false, error: String(err) }; }
}

function apiUpdateUserPasscode(userId, passcode) {
  try {
    const salt = generateSalt();
    const updated = updateRow("users", userId, { passcode: hashPasscode(String(passcode || "").trim(), salt), salt });
    bumpUserTokenVersionAndNotifyVps(userId);
    return { success: true, data: cleanUserResponse(updated) };
  } catch (err) { return { success: false, error: String(err) }; }
}

function passcodeMatches(user, input) {
  if (user.salt && String(user.salt).trim() !== "") {
    return hashPasscode(input, user.salt) === String(user.passcode).trim();
  }
  let stored = user.passcode !== undefined && user.passcode !== null ? String(user.passcode).trim() : "";
  if (stored === "") stored = cleanPhone(user.phone);
  if (stored === input) return true;
  const a = cleanPhone(stored), b = cleanPhone(input);
  return Boolean(a && a === b);
}

function apiChangePasscode(userId, currentPasscode, newPasscode, session) {
  try {
    if (session && session.role !== 'admin') userId = session.userId;
    const user = readSheet("users").find(u => String(u.id) === String(userId));
    if (!user) return { success: false, error: "ব্যবহারকারী পাওয়া যায়নি।" };
    if (!passcodeMatches(user, String(currentPasscode || "").trim())) return { success: false, error: "বর্তমান passcode ভুল।" };
    if (String(newPasscode).trim().length < 4) return { success: false, error: "নতুন passcode কমপক্ষে ৪ অক্ষরের হতে হবে।" };
    const salt = generateSalt();
    updateRow("users", userId, { passcode: hashPasscode(String(newPasscode).trim(), salt), salt });
    bumpUserTokenVersionAndNotifyVps(userId);
    return { success: true };
  } catch (err) { return { success: false, error: String(err) }; }
}

function apiAdminResetPasscode(studentId, newPasscode) {
  try {
    if (String(newPasscode).trim().length < 4) return { success: false, error: "নতুন passcode কমপক্ষে ৪ অক্ষরের হতে হবে।" };
    const salt = generateSalt();
    const updated = updateRow("users", studentId, { passcode: hashPasscode(String(newPasscode).trim(), salt), salt });
    if (!updated) return { success: false, error: "ব্যবহারকারী পাওয়া যায়নি।" };
    bumpUserTokenVersionAndNotifyVps(studentId);
    return { success: true };
  } catch (err) { return { success: false, error: String(err) }; }
}

// OTP: generated and verified here; the e-mail itself is sent by Apps Script (relay)
async function apiSendOTP(phone) {
  try {
    if (!phone) return { success: false, error: "ফোন নম্বর দেওয়া হয়নি।" };
    const cleanedPhone = cleanPhone(phone);
    const user = readSheet("users").find(u => cleanPhone(u.phone) === cleanedPhone);
    if (!user) return { success: false, error: "এই ফোন নম্বরটি নিবন্ধিত নয়।" };
    if (!user.email) return { success: false, error: "এই অ্যাকাউন্টে কোনো email নেই। Admin-এর সাথে যোগাযোগ করুন।" };
    const rlKey = "otp_rl_" + cleanedPhone;
    const count = Number(cache.get(rlKey) || 0);
    if (count >= 3) return { success: false, error: "খুব বেশি চেষ্টা করেছেন। ১৫ মিনিট পর পুনরায় চেষ্টা করুন। (Too many attempts. Please try again after 15 minutes.)" };
    cache.put(rlKey, String(count + 1), 900);
    const otp = String(crypto.randomInt(100000, 1000000));
    const expiry = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    S.setProp("otp_" + cleanedPhone, JSON.stringify({ otpHash: computeTokenHash(otp), expiry, tries: 0 }));
    const body = "প্রিয় " + (user.name || "Student") + ",\n\n" +
      "আপনার passcode reset OTP: " + otp + "\n\n" +
      "এই কোডটি ১০ মিনিটের জন্য বৈধ (সর্বোচ্চ ৩ বার চেষ্টা করা যাবে)।\n" +
      "- M-C Tuition Application";
    const sent = await relay.sendMail(user.email, "M-C Tuition: Passcode Reset OTP", body);
    if (!sent.success) return { success: false, error: "OTP পাঠানো যায়নি। Admin-এর সাথে যোগাযোগ করুন। (" + (sent.error || '') + ")" };
    const parts = String(user.email).split("@");
    const masked = parts[0].substring(0, Math.min(2, parts[0].length)) + "***@" + parts[1];
    return { success: true, maskedEmail: masked };
  } catch (err) { return { success: false, error: String(err) }; }
}

function apiVerifyOTPAndReset(phone, otp, newPasscode) {
  try {
    if (!phone || !otp || !newPasscode) return { success: false, error: "সমস্ত তথ্য দেওয়া হয়নি।" };
    const cleanedPhone = cleanPhone(phone);
    const key = "otp_" + cleanedPhone;
    const stored = S.getProp(key);
    if (!stored) return { success: false, error: "OTP পাওয়া যায়নি। আবার OTP পাঠান।" };
    const data = JSON.parse(stored);
    data.tries = (data.tries || 0) + 1;
    if (data.tries > 3) { S.delProp(key); return { success: false, error: "সর্বোচ্চ ৩ বার ভুল কোড দেওয়া হয়েছে। নতুন OTP পাঠান।" }; }
    S.setProp(key, JSON.stringify(data));
    if (new Date() > new Date(data.expiry)) { S.delProp(key); return { success: false, error: "OTP-এর মেয়াদ শেষ হয়েছে। আবার OTP পাঠান।" }; }
    if (data.otpHash !== computeTokenHash(String(otp).trim())) return { success: false, error: "ভুল OTP! আর " + (3 - data.tries) + " বার চেষ্টা করতে পারবেন।" };
    if (String(newPasscode).trim().length < 4) return { success: false, error: "নতুন passcode কমপক্ষে ৪ অক্ষরের হতে হবে।" };
    const user = readSheet("users").find(u => cleanPhone(u.phone) === cleanedPhone);
    if (!user) return { success: false, error: "ব্যবহারকারী পাওয়া যায়নি।" };
    const salt = generateSalt();
    updateRow("users", user.id, { passcode: hashPasscode(String(newPasscode).trim(), salt), salt });
    bumpUserTokenVersionAndNotifyVps(user.id);
    S.delProp(key);
    return { success: true };
  } catch (err) { return { success: false, error: String(err) }; }
}

function apiCheckApplicationStatus(phone) {
  try {
    if (!phone) return { success: false, error: "ফোন নম্বর দেওয়া হয়নি।" };
    const cleanedPhone = cleanPhone(phone);
    const user = readSheet("users").find(u => cleanPhone(u.phone) === cleanedPhone);
    if (!user) return { success: true, status: "not_found" };
    return { success: true, status: String(user.status || "pending").toLowerCase().trim(), userId: user.id, name: user.name || "" };
  } catch (err) { return { success: false, error: String(err) }; }
}

function apiLoginUser(phone, passcode) {
  try {
    const cleanedPhone = cleanPhone(phone);
    const lockKey = "login_lock_" + cleanedPhone, failKey = "login_fail_" + cleanedPhone;
    const isLocked = cache.get(lockKey);
    if (isLocked) {
      const remainingMin = Math.ceil((Number(isLocked) - Date.now()) / 60000);
      return { success: false, error: "অ্যাকাউন্ট সাময়িকভাবে লক করা হয়েছে। " + (remainingMin > 0 ? remainingMin : 15) + " মিনিট পর পুনরায় চেষ্টা করুন। (Account locked due to 10 failed attempts)", code: 429 };
    }
    const user = readSheet("users").find(u => cleanPhone(u.phone) === cleanedPhone);
    if (!user) return { success: false, error: "ফোন নম্বরটি নিবন্ধিত নয় (Phone number not registered)" };
    const input = passcode !== undefined && passcode !== null ? String(passcode).trim() : "";
    const hadSalt = Boolean(user.salt && String(user.salt).trim() !== "");
    if (!passcodeMatches(user, input)) {
      const failCount = Number(cache.get(failKey) || 0) + 1;
      if (failCount >= 10) {
        cache.remove(failKey);
        cache.put(lockKey, String(Date.now() + 15 * 60 * 1000), 900);
        return { success: false, error: "ভুল পাসকোড! ১০ বার ভুল করার কারণে অ্যাকাউন্ট ১৫ মিনিটের জন্য লক করা হয়েছে। (Account locked for 15 minutes)", code: 429 };
      }
      cache.put(failKey, String(failCount), 900);
      return { success: false, error: "ভুল পাসকোড! আর " + (10 - failCount) + " বার চেষ্টা করতে পারবেন। (Invalid passcode)", remainingAttempts: 10 - failCount };
    }
    cache.remove(failKey); cache.remove(lockKey);
    if (!hadSalt && input) {
      const salt = generateSalt();
      const hash = hashPasscode(input, salt);
      updateRow("users", user.id, { passcode: hash, salt });
      user.passcode = hash; user.salt = salt;
    }
    const sessionToken = createSession(user);
    const safeUser = cleanUserResponse(user);
    safeUser.sessionToken = sessionToken;
    return { success: true, data: safeUser };
  } catch (err) { return { success: false, error: String(err) }; }
}

function apiGetMyProfile(session) {
  try {
    if (!session || !session.userId) return { success: false, error: "Unauthorized access: Valid session required", code: 401 };
    const user = readSheet("users").find(u => String(u.id) === String(session.userId));
    if (!user) return { success: false, error: "User not found", code: 404 };
    return { success: true, data: cleanUserResponse(user) };
  } catch (err) { return { success: false, error: String(err) }; }
}

// =========================================================================
// BATCHES
// =========================================================================
const BATCH_HEADERS = ["id", "name", "assignedItemsMap", "scheduledStartTimeMap", "createdAt", "classDay", "examStartTime"];
function parseMap(v) { if (!v) return {}; if (typeof v === 'object') return v; try { return JSON.parse(v) || {}; } catch (e) { return {}; } }

function apiGetBatches() {
  try {
    const now = Date.now();
    if (cachedBatches && (now - cachedBatchesTime < 60000)) {
      return { success: true, data: cachedBatches };
    }
    S.ensureSheetHeaders("batches", BATCH_HEADERS);
    const list = readSheet("batches");
    list.forEach(item => {
      item.assignedItemsMap = parseMap(item.assignedItemsMap);
      item.scheduledStartTimeMap = parseMap(item.scheduledStartTimeMap);
      item.examSlot = resolveBatchSlot(item);
    });
    cachedBatches = list;
    cachedBatchesTime = now;
    return { success: true, data: list };
  } catch (err) { return { success: false, error: String(err) }; }
}

// Public (no login): batch names for the New Joining form. Test batches are hidden.
function apiGetPublicBatches() {
  try {
    const list = readSheet("batches")
      .filter(b => b && b.id && !/test/i.test(String(b.name || '')))
      .map(b => ({ id: String(b.id), name: String(b.name || '') }));
    return { success: true, data: list };
  } catch (err) { return { success: false, error: String(err) }; }
}

function apiSaveBatch(batchData) {
  try {
    invalidateBatchesCache();
    if (batchData.id) {
      const id = batchData.id; delete batchData.id;
      return { success: true, data: updateRow("batches", id, batchData) };
    }
    return { success: true, data: saveRow("batches", batchData) };
  } catch (err) { return { success: false, error: String(err) }; }
}

function apiDeleteBatch(batchId) {
  try {
    invalidateBatchesCache();
    invalidateExamSessionsCache();
    const users = readSheet("users");
    users.forEach(u => {
      if (u.batchId) {
        const ids = String(u.batchId).split(',').map(x => x.trim()).filter(Boolean);
        const index = ids.indexOf(String(batchId));
        if (index !== -1) {
          if (ids.length === 1) {
            deleteMultipleRows("payments", "studentId", u.id);
            deleteMultipleRows("attendance", "studentId", u.id);
            deleteMultipleRows("examResults", "studentId", u.id);
            removeUserFromExamSessions(u.id);
            S.deleteWhere("notifications", n => String(n.senderId || '') === String(u.id));
            deleteRow("users", u.id); // photo + last-exam summary live in this row
          } else {
            ids.splice(index, 1);
            updateRow("users", u.id, { batchId: ids.join(', ') });
          }
        }
      }
    });
    deleteMultipleRows("examSessions", "batchId", batchId);
    S.deleteWhere("notifications", n => String(n.batchId || '') === String(batchId));
    return { success: deleteRow("batches", batchId) };
  } catch (err) { return { success: false, error: String(err) }; }
}

// =========================================================================
// LIBRARY
// =========================================================================
// Content version: changes whenever the exam/note CONTENT changes, even if updatedAt was not bumped
// (e.g. direct DB fixes). Phones cache exams by this value, so a changed exam is always re-downloaded.
function contentVer(item) {
  const base = String(item.updatedAt || item.createdAt || '').split('|')[0];
  const qd = item.quizData;
  const qds = (qd === undefined || qd === null) ? '' : (typeof qd === 'string' ? qd : JSON.stringify(qd));
  const h = sha256hex(qds + '|' + String(item.contentUrl || '') + '|' + String(item.chunkCount || '') + '|' + String(item.isActive)).substring(0, 10);
  return base + '|' + h;
}

function libSummary(item) {
  const isFolder = item.isFolder === true || item.isFolder === "true" || item.type === "folder";
  const itemType = isFolder ? "folder" : (item.type === "exam" ? "exam" : "note");
  return {
    id: item.id || "",
    title: item.title || "",
    type: itemType,
    parentId: item.parentId || null,
    isFolder: isFolder,
    // R108: an empty new folder is shown only on the side it was created for (Notes/Exams);
    // without this field every newly created folder stayed invisible in the admin library.
    folderMode: isFolder ? String(item.folderMode || "").toUpperCase() : "",
    isEncrypted: item.isEncrypted === true || item.isEncrypted === "true",
    isChunked: item.isChunked === true || item.isChunked === "true",
    chunkCount: item.chunkCount ? Number(item.chunkCount) : 0,
    examType: item.examType || "",
    timeLimit: item.timeLimit !== undefined && item.timeLimit !== "" ? Number(item.timeLimit) : undefined,
    marksCorrect: item.marksCorrect !== undefined && item.marksCorrect !== "" ? Number(item.marksCorrect) : undefined,
    marksWrong: item.marksWrong !== undefined && item.marksWrong !== "" ? Number(item.marksWrong) : undefined,
    allowMultipleAttempts: item.allowMultipleAttempts === true || item.allowMultipleAttempts === "true",
    sequence: item.sequence !== undefined && item.sequence !== "" ? Number(item.sequence) : undefined,
    trackingId: item.trackingId || "",
    contentUrl: item.contentUrl || "",
    fileName: item.fileName || "",
    createdAt: item.createdAt || "",
    updatedAt: contentVer(item),
    isActive: item.isActive !== false && item.isActive !== "false",
    linkedExamIds: Array.isArray(item.linkedExamIds)
      ? item.linkedExamIds
      : (typeof item.linkedExamIds === 'string' && item.linkedExamIds.trim().length > 0
          ? parseIdList(item.linkedExamIds)
          : []),
    noExamNeeded: item.noExamNeeded === true || item.noExamNeeded === "true",
  };
}

function apiGetLibrary() {
  try {
    const now = Date.now();
    if (cachedLibrarySummaries && (now - cachedLibrarySummariesTime < 120000)) {
      return { success: true, data: cachedLibrarySummaries };
    }
    const list = readSheet("library").map(libSummary);
    cachedLibrarySummaries = list;
    cachedLibrarySummariesTime = now;
    return { success: true, data: list };
  } catch (err) { return { success: false, error: String(err) }; }
}

function formatIsoToIst(isoStr) {
  if (!isoStr) return '';
  try {
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return String(isoStr);
    const istMs = d.getTime() + 19800000;
    const istDate = new Date(istMs);
    const day = String(istDate.getUTCDate()).padStart(2, '0');
    const month = String(istDate.getUTCMonth() + 1).padStart(2, '0');
    const year = istDate.getUTCFullYear();
    let hours = istDate.getUTCHours();
    const minutes = String(istDate.getUTCMinutes()).padStart(2, '0');
    const ampm = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12;
    if (hours === 0) hours = 12;
    const hh = String(hours).padStart(2, '0');
    return `${day}/${month}/${year}, ${hh}:${minutes} ${ampm} IST`;
  } catch (e) {
    return String(isoStr);
  }
}

function apiGetLibraryItemDetails(itemId, session) {
  try {
    const key = String(itemId).trim();
    let item = null;
    const cached = examDetailsCache.get(key);
    if (cached && (Date.now() - cached.time < 1800000)) {
      item = cached.data;
    } else {
      const found = S.findRowById("library", key);
      if (!found) return { success: false, error: "Item not found" };
      item = Object.assign({}, found.obj);
      const cols = S.getHeaders("library");
      for (let i = 0; i < cols.length; i++) {
        const h = cols[i];
        if (item[h] === undefined) item[h] = "";
      }
      const isFolder = item.isFolder === true || item.isFolder === "true" || item.type === "folder";
      item.isFolder = isFolder;
      item.type = isFolder ? "folder" : (item.type === "exam" ? "exam" : "note");
      item.isEncrypted = item.isEncrypted === true || item.isEncrypted === "true";
      item.isChunked = item.isChunked === true || item.isChunked === "true";
      if (item.chunkCount) item.chunkCount = Number(item.chunkCount);
      item.updatedAt = contentVer(found.obj);

      if (examDetailsCache.size >= 1000) {
        const first = examDetailsCache.keys().next().value;
        examDetailsCache.delete(first);
      }
      examDetailsCache.set(key, { data: item, time: Date.now() });
    }

    // Server-side check for scheduled lock:
    // If student and item is an exam, verify if scheduled start time is in the future
    if (session && session.role !== 'admin' && item.type === 'exam') {
      const bIds = userBatchIds(session);
      let isScheduledInFuture = false;
      let earliestFutureIso = null;
      let hasAnyBatchOpen = false;

      for (const bid of bIds) {
        const bf = S.findRowById('batches', bid);
        if (!bf) continue;
        const scheduledMap = parseMap(bf.obj.scheduledStartTimeMap);
        const startIso = scheduledMap[key];
        if (startIso) {
          const startTimeMs = new Date(startIso).getTime();
          if (Date.now() < startTimeMs) {
            isScheduledInFuture = true;
            if (!earliestFutureIso || startTimeMs < new Date(earliestFutureIso).getTime()) {
              earliestFutureIso = startIso;
            }
          } else {
            hasAnyBatchOpen = true;
          }
        }
      }

      if (isScheduledInFuture && !hasAnyBatchOpen) {
        const istFormatted = formatIsoToIst(earliestFutureIso);
        return {
          success: false,
          locked: true,
          unlockTime: earliestFutureIso,
          unlockTimeIst: istFormatted,
          error: `এই পরীক্ষা খুলবে ${istFormatted}-এ`,
          code: 403
        };
      }
    }

    return { success: true, data: item };
  } catch (err) { return { success: false, error: String(err) }; }
}

function autoLinkNewExam(examItem) {
  try {
    if (!examItem || String(examItem.type) !== 'exam' || !examItem.id) return;
    const lib = readSheet('library');
    const isF = d => d.type === 'folder' || String(d.isFolder).toLowerCase() === 'true';
    const notes = lib.filter(it => (it.type === 'note' || it.type === 'pdf') && !isF(it) && !it.noExamNeeded);

    // 1. Same folder notes:
    const parentId = examItem.parentId;
    if (parentId) {
      const siblingNotes = notes.filter(n => n.parentId === parentId);
      if (siblingNotes.length === 1) {
        const note = siblingNotes[0];
        const curLinked = Array.isArray(note.linkedExamIds) ? note.linkedExamIds.slice() : (typeof note.linkedExamIds === 'string' ? parseIdList(note.linkedExamIds) : []);
        if (!curLinked.includes(String(examItem.id))) {
          curLinked.push(String(examItem.id));
          updateRow('library', note.id, { linkedExamIds: curLinked, updatedAt: S.nowIso() });
          invalidateLibraryCache(note.id);
          return;
        }
      }
    }

    // 2. Name matching:
    const eNorm = normTitle(examItem.title);
    if (eNorm.length >= 4) {
      for (const note of notes) {
        if (normTitle(note.title) === eNorm) {
          const curLinked = Array.isArray(note.linkedExamIds) ? note.linkedExamIds.slice() : (typeof note.linkedExamIds === 'string' ? parseIdList(note.linkedExamIds) : []);
          if (!curLinked.includes(String(examItem.id))) {
            curLinked.push(String(examItem.id));
            updateRow('library', note.id, { linkedExamIds: curLinked, updatedAt: S.nowIso() });
            invalidateLibraryCache(note.id);
          }
        }
      }
    }
  } catch (err) {
    console.error('autoLinkNewExam error:', err);
  }
}

function apiSetNoteExamLink(noteId, linkedExamIds, noExamNeeded, session) {
  try {
    if (!session || session.role !== 'admin') {
      return { success: false, error: 'Unauthorized: Admin access required', code: 403 };
    }
    const f = S.findRowById('library', noteId);
    if (!f) return { success: false, error: 'Note পাওয়া যায়নি' };
    const ids = Array.isArray(linkedExamIds) ? linkedExamIds.map(String) : parseIdList(linkedExamIds);
    const updates = {
      linkedExamIds: ids,
      noExamNeeded: !!noExamNeeded,
      updatedAt: S.nowIso(),
    };
    const updated = updateRow('library', noteId, updates);
    invalidateLibraryCache(noteId);
    if (noExamNeeded || ids.length > 0) {
      S.deleteWhere('notifications', n => n.type === 'admin_alert' && (n.noteId === String(noteId) || String(n.dedupKey || '').includes(String(noteId))));
    }
    return { success: true, data: updated };
  } catch (err) {
    return { success: false, error: String(err) };
  }
}

function apiSaveLibraryItem(itemData) {
  try {
    // R108: a partial update (e.g. {id, title} for a rename, or {id, allowMultipleAttempts}) must not
    // touch the item's kind. Before, such an update turned folders and exams into notes.
    const isPartialUpdate = itemData && itemData.id && !('type' in itemData) && !('isFolder' in itemData);
    if (itemData && !isPartialUpdate) {
      const isFolder = itemData.isFolder === true || itemData.isFolder === "true" || itemData.type === "folder";
      itemData.isFolder = isFolder;
      if (isFolder) itemData.type = "folder";
      else if (itemData.type !== "exam") itemData.type = "note";
    }
    if (itemData) {
      // never store the content-version suffix; every save is a new version
      itemData.updatedAt = S.nowIso();
    }
    if (itemData.id) {
      const id = itemData.id; delete itemData.id;
      invalidateLibraryCache(id);
      return { success: true, data: updateRow("library", id, itemData) };
    }
    invalidateLibraryCache();
    const saved = saveRow("library", itemData);
    // a newly uploaded exam may complete an exam notification that was waiting for it, and auto-link to note
    if (String(saved.type) === 'exam') {
      try {
        autoLinkNewExam(saved);
        runExamScheduler(Date.now());
      } catch (e) {}
    }
    return { success: true, data: saved };
  } catch (err) { return { success: false, error: String(err) }; }
}

function apiUpdateLibrarySequences(updates) {
  try {
    if (!Array.isArray(updates) || updates.length === 0) return { success: true };
    invalidateLibraryCache();
    updates.forEach(it => { if (it.id && typeof it.sequence !== 'undefined') updateRow("library", it.id, { sequence: it.sequence }); });
    return { success: true };
  } catch (err) { return { success: false, error: String(err) }; }
}

function removeItemsFromBatches(itemIds) {
  invalidateBatchesCache();
  const set = new Set(itemIds.map(String));
  S.ensureSheetHeaders("batches", BATCH_HEADERS);
  S.mapRows("batches", (b) => {
    const assigned = parseMap(b.assignedItemsMap), scheduled = parseMap(b.scheduledStartTimeMap);
    let changed = false;
    for (const id of set) {
      if (assigned[id]) { delete assigned[id]; changed = true; }
      if (scheduled[id]) { delete scheduled[id]; changed = true; }
    }
    if (!changed) return null;
    b.assignedItemsMap = JSON.stringify(assigned);
    b.scheduledStartTimeMap = JSON.stringify(scheduled);
    b.updatedAt = S.nowIso();
    return b;
  });
}

function apiDeleteLibraryItem(itemId) {
  try {
    invalidateLibraryCache(itemId);
    invalidateExamSessionsCache();
    const success = deleteRow("library", itemId);
    removeItemsFromBatches([itemId]);
    deleteMultipleRows("examSessions", "examId", itemId);
    deleteMultipleRows("examResults", "examId", itemId);
    return { success };
  } catch (err) { return { success: false, error: String(err) }; }
}

function apiDeleteMultipleLibraryItems(itemIds) {
  try {
    if (!Array.isArray(itemIds) || itemIds.length === 0) return { success: true, count: 0 };
    invalidateLibraryCache();
    invalidateExamSessionsCache();
    const set = new Set(itemIds.map(String));
    const count = S.deleteWhere("library", o => set.has(String(o.id)));
    removeItemsFromBatches(itemIds);
    for (const id of itemIds) {
      deleteMultipleRows("examSessions", "examId", id);
      deleteMultipleRows("examResults", "examId", id);
    }
    return { success: true, count };
  } catch (err) { return { success: false, error: String(err) }; }
}

function apiShareLibraryItem(itemId, batchIdsMap, scheduledStartTimeMap) {
  try {
    invalidateBatchesCache();
    invalidateLibraryCache(itemId);
    S.ensureSheetHeaders("batches", BATCH_HEADERS);
    scheduledStartTimeMap = scheduledStartTimeMap || {};
    batchIdsMap = batchIdsMap || {};
    S.mapRows("batches", (b) => {
      const bId = String(b.id);
      if (!Object.prototype.hasOwnProperty.call(batchIdsMap, bId)) return null;
      const assigned = parseMap(b.assignedItemsMap), scheduled = parseMap(b.scheduledStartTimeMap);
      const oa = JSON.stringify(assigned), os = JSON.stringify(scheduled);
      if (batchIdsMap[bId] === true) {
        if (!assigned[itemId]) assigned[itemId] = S.nowIso();
        if (scheduledStartTimeMap[bId]) scheduled[itemId] = scheduledStartTimeMap[bId];
        else delete scheduled[itemId];
      } else {
        delete assigned[itemId]; delete scheduled[itemId];
      }
      const na = JSON.stringify(assigned), ns = JSON.stringify(scheduled);
      if (oa === na && os === ns) return null;
      b.assignedItemsMap = na; b.scheduledStartTimeMap = ns;
      return b;
    });
    return { success: true };
  } catch (err) { return { success: false, error: String(err) }; }
}

// =========================================================================
// PAYMENTS
// =========================================================================
function apiGetPayments(session) {
  try {
    let all = readSheet("payments");
    if (session && session.role !== 'admin') all = all.filter(p => String(p.studentId).trim() === String(session.userId).trim());
    return { success: true, data: all.map(p => { const c = Object.assign({}, p); c.hasProof = Boolean(p.proofImage && String(p.proofImage).trim() !== ""); c.proofImage = ""; return c; }) }; // proof is fetched separately via apiGetPaymentProof
  } catch (err) { return { success: false, error: String(err) }; }
}

function apiGetPaymentProof(paymentId, session) {
  try {
    if (!session || !session.userId) return { success: false, error: "Unauthorized access: Valid session required", code: 401 };
    const found = S.findRowById("payments", paymentId);
    if (!found) return { success: false, error: "Payment record not found", code: 404 };
    const payment = found.obj;
    if (session.role !== 'admin' && String(payment.studentId).trim() !== String(session.userId).trim()) return { success: false, error: "Forbidden: Not authorized to view this payment proof", code: 403 };
    return { success: true, data: { id: payment.id, proofImage: payment.proofImage ? String(payment.proofImage) : "" } };
  } catch (err) { return { success: false, error: String(err) }; }
}

function apiDeletePayment(paymentId, session) {
  try {
    if (!session || session.role !== 'admin') return { success: false, error: "Forbidden: Admin access required", code: 403 };
    return { success: deleteRow("payments", paymentId) };
  } catch (err) { return { success: false, error: String(err) }; }
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
function parseYearMonth(str) {
  if (!str) return null;
  const s = String(str).toLowerCase().trim();
  let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return { y: parseInt(m[3], 10), m: parseInt(m[1], 10) };
  m = s.match(/^([a-z]+)[\s\-_]?(\d{4})$/);
  if (m) { const idx = MONTHS.indexOf(m[1]); if (idx !== -1) return { y: parseInt(m[2], 10), m: idx + 1 }; }
  m = s.match(/^(\d{4})[-/](\d{1,2})/);
  if (m) return { y: parseInt(m[1], 10), m: parseInt(m[2], 10) };
  return null;
}

function apiSubmitPaymentRequest(paymentData, session) {
  try {
    if (!session || !session.userId) return { success: false, error: "Unauthorized access: Valid session required", code: 401 };
    if (!paymentData) return { success: false, error: "No payment data provided" };
    const monthStr = String(paymentData.month || "").trim();
    if (!monthStr) return { success: false, error: "Month selection is required" };
    const amountNum = Number(paymentData.amount) || 0;
    if (amountNum <= 0) return { success: false, error: "Valid amount is required" };
    let paidVia = String(paymentData.paymentMode || paymentData.paidVia || "upi").toLowerCase().trim();
    if (paidVia !== "cash" && paidVia !== "upi") paidVia = "upi";
    const txnId = String(paymentData.transactionId || "").trim();
    const allPayments = readSheet("payments");
    if (paidVia === "upi") {
      if (txnId && !/^\d{12}$/.test(txnId)) return { success: false, error: "সঠিক ১২ সংখ্যার UTR নম্বর আবশ্যক (12-digit numeric UTR required)" };
      if (txnId && allPayments.find(p => p.transactionId && String(p.transactionId).trim() === txnId)) return { success: false, error: "এই UTR নম্বরটি ইতিমধ্যে ব্যবহৃত হয়েছে (Duplicate UTR)" };
    }
    const reqMonths = monthStr.split(/[,;\n]+/).map(m => m.trim()).filter(Boolean);
    const covered = {};
    allPayments.forEach(p => {
      if (String(p.studentId) === String(session.userId) && (p.status === 'approved' || p.status === 'pending' || p.status === 'paid') && p.month) {
        String(p.month).split(/[,;\n]+/).forEach(m => { const ym = parseYearMonth(m.trim()); if (ym) covered[ym.y + "-" + ym.m] = true; });
      }
    });
    const stu = readSheet("users").find(u => String(u.id) === String(session.userId));
    if (stu && (stu.excusedMonths || stu.excusedDates)) {
      String(stu.excusedMonths || stu.excusedDates || "").split(/[,;\n]+/).forEach(m => { const ym = parseYearMonth(m.trim()); if (ym) covered[ym.y + "-" + ym.m] = true; });
    }
    reqMonths.forEach(m => { const ym = parseYearMonth(m); if (ym) covered[ym.y + "-" + ym.m] = true; });
    const START_Y = 2026, START_M = 9;
    for (const rm of reqMonths) {
      const t = parseYearMonth(rm);
      if (!t) continue;
      const tt = t.y * 12 + t.m;
      if (tt < START_Y * 12 + START_M) continue;
      let cy = START_Y, cm = START_M;
      while (cy * 12 + cm < tt) {
        if (!covered[cy + "-" + cm]) {
          const title = MONTHS[cm - 1].charAt(0).toUpperCase() + MONTHS[cm - 1].slice(1) + " " + cy;
          return { success: false, error: "আগে বাকি মাস (" + title + ") পরিশোধ করুন" };
        }
        cm++; if (cm > 12) { cm = 1; cy++; }
      }
    }
    const np = {
      id: "pay_" + S.uuid().substring(0, 8),
      studentId: String(session.userId),
      studentName: session.name || "Student",
      month: monthStr,
      amount: amountNum,
      status: "pending",
      paidVia, paymentMode: paidVia,
      transactionId: txnId,
      proofImage: paymentData.proofImage || "",
      remarks: paymentData.remarks || "",
      paidDate: S.nowIso(),
      createdAt: S.nowIso(),
    };
    S.ensureSheetHeaders("payments", ["id", "studentId", "studentName", "month", "amount", "status", "paidVia", "paymentMode", "transactionId", "proofImage", "remarks", "paidDate", "createdAt"]);
    const saved = saveRow("payments", np);
    saved.hasProof = Boolean(np.proofImage && String(np.proofImage).trim() !== "");
    return { success: true, data: saved };
  } catch (err) { return { success: false, error: String(err) }; }
}

function apiBulkUpdatePaymentStatus(paymentIds, status, remarks, session) {
  try {
    if (!session || session.role !== 'admin') return { success: false, error: "Forbidden: Admin access required", code: 403 };
    if (!Array.isArray(paymentIds) || paymentIds.length === 0) return { success: false, error: "No payment IDs provided" };
    let target = String(status || 'approved').toLowerCase().trim();
    if (target === 'paid') target = 'approved';
    let n = 0;
    paymentIds.forEach(pid => {
      const f = S.findRowById("payments", pid);
      if (f) {
        const u = { status: target };
        if (remarks) u.remarks = String(remarks).trim();
        updateRow("payments", pid, u);
        if (f.obj.studentId && target === 'approved') updateRow("users", f.obj.studentId, { paymentStatus: 'paid' });
        n++;
      }
    });
    return { success: true, count: n };
  } catch (err) { return { success: false, error: String(err) }; }
}

function apiSetStudentExcusedMonths(studentId, excusedMonths, session) {
  try {
    if (!session || session.role !== 'admin') return { success: false, error: "Forbidden: Admin access required", code: 403 };
    S.ensureSheetHeaders("users", USERS_HEADERS.concat(["excusedMonths"]));
    updateRow("users", studentId, { excusedMonths: String(excusedMonths || "").trim() });
    return { success: true };
  } catch (err) { return { success: false, error: String(err) }; }
}

function apiUpdatePaymentStatus(paymentId, status, remarks, session) {
  try {
    if (!session || session.role !== 'admin') return { success: false, error: "Forbidden: Admin access required", code: 403 };
    let target = String(status || '').toLowerCase().trim();
    if (target !== 'approved' && target !== 'rejected' && target !== 'paid') return { success: false, error: "Invalid status: only 'approved' or 'rejected' allowed" };
    if (target === 'paid') target = 'approved';
    if (target === 'rejected' && !String(remarks || '').trim()) return { success: false, error: "Rejection reason (remarks) is mandatory when rejecting a payment." };
    const f = S.findRowById("payments", paymentId);
    if (!f) return { success: false, error: "Payment record not found" };
    const u = { status: target };
    if (remarks !== undefined && remarks !== null) u.remarks = String(remarks).trim();
    const updated = updateRow("payments", paymentId, u);
    if (f.obj.studentId && target === 'approved') updateRow("users", f.obj.studentId, { paymentStatus: 'paid' });
    return { success: true, data: updated };
  } catch (err) { return { success: false, error: String(err) }; }
}

// =========================================================================
// EXAM NOTIFICATIONS ("Add Notification for Exam") + in-process scheduler
// Students of a batch post {batchId, examDate, examIds[]}; the scheduler writes
// batches.scheduledStartTimeMap[examId] = start time of that batch's class slot.
// Exams then stay open for lifetime (no end time). Batch slot = batch settings
// (classDay 0-6, examStartTime HH:MM); blank -> defaults from the batch name.
// =========================================================================
const IST_OFFSET_MS = 330 * 60 * 1000;
const EXAM_SLOT_DEFAULTS = { '6': { morning: '09:05', afternoon: '14:05' }, '0': { morning: '08:05', afternoon: '14:05' } };
const EXAM_REQ_LOOKBACK_DAYS = 30;

function istDateStr(ms) { return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10); }
function isIsoDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
function dowOfIsoDate(s) { return new Date(s + 'T00:00:00Z').getUTCDay(); }
function addDaysIso(s, n) { return new Date(new Date(s + 'T00:00:00Z').getTime() + n * 86400000).toISOString().slice(0, 10); }

let resolveBatchSlot;
try {
  resolveBatchSlot = require('./batch-schedule').resolveBatchSlot;
} catch (e) {
  const BATCH_SCHEDULE_MAP_FALLBACK = {
    'RK4XX4cswYrHc2WjeSSh': { classDay: '0', examStartTime: '08:05' },
    '5NAXh0WJOM89VVBzAau0': { classDay: '0', examStartTime: '14:05' },
    '8b0d0d6f-2f27-4ee3-aaf6-2180eedbdcb8': { classDay: '6', examStartTime: '09:05' },
    '91oo3knsCkLbyvZVniqF': { classDay: '6', examStartTime: '14:05' },
  };
  resolveBatchSlot = function(b) {
    if (!b) return { classDay: '', examStartTime: '' };
    const id = String(b.id || '').trim();
    if (BATCH_SCHEDULE_MAP_FALLBACK[id]) return BATCH_SCHEDULE_MAP_FALLBACK[id];
    let classDay = String((b && b.classDay) !== undefined && b.classDay !== null ? b.classDay : '').trim();
    let time = String((b && b.examStartTime) || '').trim();
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) time = '';
    return { classDay, examStartTime: time };
  };
}

function nextClassDate(classDay, nowMs) {
  if (!/^[0-6]$/.test(String(classDay))) return '';
  const today = istDateStr(nowMs);
  const want = Number(classDay);
  for (let i = 1; i <= 7; i++) { const d = addDaysIso(today, i); if (dowOfIsoDate(d) === want) return d; }
  return '';
}

function examStartIso(dateIso, hhmm) {
  return new Date(dateIso + 'T' + hhmm + ':00+05:30').toISOString();
}

function userBatchIds(session) {
  let raw = session && session.batchId;
  try { const u = S.findRowById('users', session.userId); if (u && u.obj && u.obj.batchId !== undefined) raw = u.obj.batchId; } catch (e) {}
  return String(raw || '').split(',').map(x => x.trim()).filter(Boolean);
}

function parseIdList(v) {
  if (Array.isArray(v)) return v.map(String);
  try { const a = JSON.parse(v || '[]'); return Array.isArray(a) ? a.map(String) : []; } catch (e) { return []; }
}

function isExamReq(n) { return n && String(n.type || '') === 'exam_request'; }
function activeExamReqs(batchId) {
  return readSheet('notifications').filter(n => isExamReq(n) && String(n.batchId) === String(batchId) && n.status !== 'duplicate' && n.status !== 'error');
}

// Regular series given every class day, in this order. Title must be exactly "<name> <number>".
const EXAM_SERIES = [
  { key: 'passage', label: 'Passage / Comprehension', re: /^\s*(?:passage|comprehension(?:\s*test)?)\s*(\d+)\s*$/i },
  { key: 'cloze', label: 'Cloze Test', re: /^\s*cloze(?:\s*test)?\s*(\d+)\s*$/i },
  { key: 'parajumbles', label: 'Para Jumbles', re: /^\s*(?:para\s*jumbles?|parajumbles?)\s*(\d+)\s*$/i },
];
function seriesOf(title) {
  for (const s of EXAM_SERIES) { const m = String(title || '').match(s.re); if (m) return { key: s.key, n: Number(m[1]) }; }
  return null;
}
function normTitle(s) { return String(s || '').normalize('NFC').toLowerCase().replace(/\b(from|to|set|part|mock|test|exam|sheet|english|bengali|mcqs?|level|easy|moderate|high)\b/gi, ' ').replace(/[^\p{L}\p{M}\p{N}]/gu, ''); }
function isActiveItem(it) { return it && it.isActive !== false && it.isActive !== 'false'; }

const MONTH_MAP = {
  january: 1, jan: 1,
  february: 2, feb: 2,
  march: 3, mar: 3,
  april: 4, apr: 4,
  may: 5,
  june: 6, jun: 6,
  july: 7, jul: 7,
  august: 8, aug: 8,
  september: 9, sep: 9, sept: 9,
  october: 10, oct: 10,
  november: 11, nov: 11,
  december: 12, dec: 12,
};
const MONTH_RE = /\b(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sep|sept|october|oct|november|nov|december|dec)\b/i;
const YEAR_RE = /\b(20\d\d)\b/;

function parseMonthYear(s) {
  if (!s) return null;
  const m = String(s).match(MONTH_RE);
  const y = String(s).match(YEAR_RE);
  if (m && y) return { month: MONTH_MAP[m[1].toLowerCase()], year: y[1] };
  return null;
}

function itemPath(it, byId) {
  const parts = [];
  let curr = it;
  let count = 0;
  while (curr && count < 20) {
    parts.push(String(curr.title || ''));
    curr = curr.parentId ? byId[String(curr.parentId)] : null;
    count++;
  }
  return parts.reverse().join(' / ');
}

// Next set of each regular series for this batch: (highest set already shared/requested) + 1.
function seriesNext(batch, lib) {
  const assigned = parseMap(batch.assignedItemsMap), scheduled = parseMap(batch.scheduledStartTimeMap);
  const used = new Set(Object.keys(assigned));
  for (const n of activeExamReqs(batch.id)) for (const id of parseIdList(n.examIds)) used.add(id);
  const maxN = {}, pool = {};
  for (const it of lib) {
    if (String(it.type) !== 'exam' || !isActiveItem(it)) continue;
    const s = seriesOf(it.title);
    if (!s) continue;
    (pool[s.key] = pool[s.key] || []).push({ n: s.n, it });
    if (used.has(String(it.id))) maxN[s.key] = Math.max(maxN[s.key] || 0, s.n);
  }
  const out = [];
  for (const s of EXAM_SERIES) {
    const next = (pool[s.key] || [])
      .filter(x => x.n > (maxN[s.key] || 0) && !used.has(String(x.it.id)) && !scheduled[String(x.it.id)])
      .sort((a, b) => a.n - b.n)[0];
    if (next) out.push({ id: String(next.it.id), title: next.it.title || '', kind: s.key, label: s.label, n: next.n });
  }
  return out;
}

// Unscheduled recent exams for a batch: exams shared to the batch without a start time,
// plus exams linked directly (linkedExamIds) or matching title. Newest class day first. Regular series excluded.
function isVerifiedTitleSrv(t) { return /—\s*Verified\s*\(/i.test(String(t || '')) ? 1 : 0; }
function examCandidates(batch, nowMs, libIn, out, opts = {}) {
  const assigned = parseMap(batch.assignedItemsMap), scheduled = parseMap(batch.scheduledStartTimeMap);
  const lib = libIn || readSheet('library');
  const byId = {}; for (const it of lib) byId[String(it.id)] = it;
  const exams = lib.filter(it => String(it.type) === 'exam' && isActiveItem(it) && !seriesOf(it.title));
  const examNorm = exams.map(e => ({ e, k: normTitle(e.title) })).filter(x => x.k.length >= 4);
  const taken = new Set();
  for (const n of activeExamReqs(batch.id)) for (const id of parseIdList(n.examIds)) taken.add(id);
  const best = {};
  const consider = (exam, whenIso, fromNote) => {
    const id = String(exam.id);
    if (opts.submittedSet && opts.submittedSet.has(id)) return; // Exclude if already submitted by this student
    if (!opts.allowScheduled) {
      if (scheduled[id] || taken.has(id)) return;
    } else {
      if (scheduled[id]) {
        const schedMs = new Date(scheduled[id]).getTime();
        if (!isNaN(schedMs) && schedMs < (nowMs - 3600000)) return; // Exclude past scheduled exams
      }
    }
    const ms = new Date(whenIso || exam.createdAt || 0).getTime();
    if (isNaN(ms)) return;
    if (!best[id] || ms > best[id].ms) best[id] = { ms, exam, fromNote: fromNote || '' };
  };
  for (const id of Object.keys(assigned)) {
    const it = byId[id];
    if (!it || !isActiveItem(it)) continue;
    const t = String(it.type || '');
    if (t === 'exam') { if (!seriesOf(it.title)) consider(it, assigned[id]); continue; }
    if (t === 'folder' || it.isFolder === true || it.isFolder === 'true') continue;

    // 1. If note does not need exam (noExamNeeded), skip completely! Never report missing.
    if (it.noExamNeeded === true || String(it.noExamNeeded).toLowerCase() === 'true') continue;

    let matched = false;

    // 2. Check note.linkedExamIds first!
    const linked = Array.isArray(it.linkedExamIds)
      ? it.linkedExamIds
      : (typeof it.linkedExamIds === 'string' && it.linkedExamIds.trim().length > 0
          ? parseIdList(it.linkedExamIds)
          : []);

    if (linked.length > 0) {
      for (const eid of linked) {
        const eItem = byId[String(eid)];
        if (eItem && String(eItem.type) === 'exam' && isActiveItem(eItem) && !seriesOf(eItem.title)) {
          matched = true;
          consider(eItem, assigned[id], it.title || '');
        }
      }
    }

    // 3. Fallback to old heuristic ONLY if not matched and no linkedExamIds set
    if (!matched && linked.length === 0) {
      // short note names like "151-175" are read together with their folder ("Idioms 600 151-175")
      const nk = normTitle(it.title);
      const pk = normTitle(((byId[String(it.parentId)] || {}).title || '') + ' ' + (it.title || ''));

      // Current Affairs matching: if note path or title contains Current Affairs / CA and has month+year
      const notePath = itemPath(it, byId);
      if (/current affairs|ca/i.test(notePath)) {
        const nmy = parseMonthYear(it.title) || parseMonthYear(notePath);
        if (nmy) {
          const caCandidates = [];
          for (const e of exams) {
            const ePath = itemPath(e, byId);
            if (!/current affairs|ca/i.test(ePath)) continue;
            const emy = parseMonthYear(e.title) || parseMonthYear(ePath);
            if (emy && emy.month === nmy.month && emy.year === nmy.year) {
              const isSsc = /ssc ca/i.test(ePath) ? 0 : 1;
              caCandidates.push({ exam: e, isSsc, title: e.title || '' });
            }
          }
          if (caCandidates.length) {
            // SSC CA first, then Banking CA, then by title
            caCandidates.sort((a, b) => (a.isSsc - b.isSsc) || a.title.localeCompare(b.title));
            for (const c of caCandidates) {
              matched = true;
              consider(c.exam, assigned[id], it.title || '');
            }
          }
        }
      }

      if (!matched && nk.length >= 4) {
        for (const x of examNorm) {
          if (x.k === nk || x.k.startsWith(nk) || nk.startsWith(x.k) || x.k === pk || x.k.startsWith(pk)) {
            matched = true;
            consider(x.e, assigned[id], it.title || '');
          }
        }
      }
    }

    // a shared note whose exam does not exist in the library yet (e.g. never uploaded) — reported, not silently dropped
    if (!matched && out && Array.isArray(out.missing)) {
      const folderTitle = String((byId[String(it.parentId)] || {}).title || '');
      const inSheets = /sheet/i.test(folderTitle) || /sheet/i.test(String((byId[String((byId[String(it.parentId)] || {}).parentId)] || {}).title || ''));
      if (!inSheets) out.missing.push({ id: String(it.id), title: it.title || '', folder: folderTitle, sharedAt: String(assigned[id] || '') });
    }
  }
  const minDate = istDateStr(nowMs - EXAM_REQ_LOOKBACK_DAYS * 86400000);
  if (out && Array.isArray(out.missing)) {
    out.missing = out.missing
      .filter(m => { const t = new Date(m.sharedAt).getTime(); return !isNaN(t) && istDateStr(t) >= istDateStr(nowMs - 14 * 86400000); })
      .sort((a, b) => b.sharedAt.localeCompare(a.sharedAt))
      .map(m => ({ id: m.id, title: m.title, folder: m.folder, classDate: istDateStr(new Date(m.sharedAt).getTime()) }));
  }
  return Object.values(best)
    .map(x => ({ id: String(x.exam.id), title: x.exam.title || '', examType: x.exam.examType || '', folder: (byId[String(x.exam.parentId)] || {}).title || '', note: x.fromNote, classDate: istDateStr(x.ms), ms: x.ms }))
    .filter(x => x.classDate >= minDate)
    // R110: within the same class day the teacher's "— Verified (N Qs)" set comes first
    .sort((a, b) => (b.classDate.localeCompare(a.classDate)) || (isVerifiedTitleSrv(b.title) - isVerifiedTitleSrv(a.title)) || (b.ms - a.ms) || a.title.localeCompare(b.title))
    .map(x => { delete x.ms; return x; });
}

// Admin: notes shared to each batch in the last 14 days that have no exam in the library yet
function apiGetMissingExams() {
  try {
    const lib = readSheet('library');
    const out = [];
    for (const b of readSheet('batches')) {
      if (/test/i.test(String(b.name || ''))) continue;
      const o = { missing: [] };
      examCandidates(b, Date.now(), lib, o);
      for (const m of o.missing) out.push(Object.assign({ batchId: String(b.id), batchName: b.name || '' }, m));
    }
    return { success: true, data: out };
  } catch (err) { return { success: false, error: String(err) }; }
}

function checkBatchAccess(batchId, session) {
  if (!session) return { success: false, error: 'Unauthorized', code: 401 };
  if (session.role === 'admin') return null;
  if (userBatchIds(session).indexOf(String(batchId)) === -1) return { success: false, error: 'শুধু এই batch-এর ছাত্রছাত্রী এটি করতে পারে', code: 403 };
  return null;
}

function getAllExamsList(libList) {
  const cached = cache.get("all_exams_v2");
  if (cached) {
    try { return JSON.parse(cached); } catch (e) {}
  }
  const lib = libList || readSheet('library');
  const libById = {};
  for (const it of lib) libById[String(it.id)] = it;

  const bankRegex = /banking ca|ibps|slst/i;
  const list = [];
  for (const it of lib) {
    if (!it.quizData) continue;
    const act = it.isActive;
    if (act === false || act === 'false') continue;

    const parts = [];
    let curr = it;
    let count = 0;
    while (curr && count < 20) {
      parts.push(String(curr.title || ''));
      curr = curr.parentId ? libById[String(curr.parentId)] : null;
      count++;
    }
    parts.reverse();
    const folderParts = parts.slice(0, -1);
    const folderPath = folderParts.join(' / ');
    const fullPath = parts.join(' / ');

    const inNotesGk = folderPath.startsWith("Only PDF Notes");
    if (!folderPath.startsWith("STUDENT'S EXAM") && !folderPath.startsWith("Math's Sheet") && !inNotesGk) {
      continue;
    }
    if (bankRegex.test(fullPath) || bankRegex.test(String(it.title || ''))) {
      continue;
    }

    const subject = folderParts[0] === "Math's Sheet" ? 'Math' : (inNotesGk ? 'GK' : (folderParts[1] || 'Other'));
    list.push({
      id: String(it.id),
      title: String(it.title || ''),
      folderPath,
      subject
    });
  }

  list.sort((a, b) => (
    a.subject.localeCompare(b.subject) ||
    a.folderPath.localeCompare(b.folderPath, undefined, { numeric: true }) ||
    a.title.localeCompare(b.title, undefined, { numeric: true })
  ));
  cache.put("all_exams_v2", JSON.stringify(list), 300); // 5 minutes
  return list;
}

function apiGetExamRequestOptions(batchId, dateIso, session, req = {}) {
  try {
    const f = S.findRowById('batches', batchId);
    if (!f) return { success: false, error: 'Batch পাওয়া যায়নি' };
    const denied = checkBatchAccess(batchId, session); if (denied) return denied;
    const batch = f.obj;
    const slot = resolveBatchSlot(batch);
    const now = Date.now();
    const outM = { missing: [] };
    const date = isIsoDate(dateIso) ? dateIso : nextClassDate(slot.classDay, now);
    const existing = date ? activeExamReqs(batchId).find(n => String(n.examDate) === date) : null;
    const allowScheduled = !!(req && req.allowScheduled);
    const candidates = examCandidates(batch, now, null, outM, { allowScheduled });
    const libList = readSheet('library');
    const libById = {}; for (const it of libList) libById[String(it.id)] = it;
    let existingExams = [];
    if (existing) {
      existingExams = parseIdList(existing.examIds).map(id => {
        const it = libById[id] || {};
        return { id, title: it.title || id, examType: it.examType || '', folder: (libById[String(it.parentId)] || {}).title || '', classDate: date };
      });
    }
    return {
      success: true,
      data: {
        batchId: String(batchId), batchName: batch.name || '',
        classDay: slot.classDay, examStartTime: slot.examStartTime,
        defaultDate: nextClassDate(slot.classDay, now), date,
        exams: candidates,
        allExams: getAllExamsList(libList),
        missingExams: outM.missing,
        series: seriesNext(batch, libList),
        existing: existing ? {
          id: existing.id,
          senderName: existing.senderName || '',
          examIds: parseIdList(existing.examIds),
          examStartTime: existing.examStartTime || slot.examStartTime || '',
          exams: existingExams,
        } : null,
      },
    };
  } catch (err) { return { success: false, error: String(err) }; }
}

function apiCreateExamNotification(req, session) {
  try {
    req = req || {};
    const batchId = String(req.batchId || '').trim();
    const examDate = String(req.examDate || '').trim();
    const picked = Array.from(new Set(parseIdList(req.examIds).map(s => s.trim()).filter(Boolean)));
    const f = S.findRowById('batches', batchId);
    if (!f) return { success: false, error: 'Batch পাওয়া যায়নি' };
    const denied = checkBatchAccess(batchId, session); if (denied) return denied;
    if (!isIsoDate(examDate)) return { success: false, error: 'তারিখ ঠিক নয় (DD/MM/YYYY)' };
    if (examDate < istDateStr(Date.now())) return { success: false, error: 'অতীতের তারিখে exam দেওয়া যাবে না' };
    const batch = f.obj;
    const slot = resolveBatchSlot(batch);
    let examStartTime = String(req.examStartTime || '').trim();
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(examStartTime)) {
      examStartTime = slot.examStartTime;
    }
    if (!examStartTime) return { success: false, error: 'এই batch-এর exam সময় সেট করা নেই বা দেওয়া হয়নি' };
    const libList = readSheet('library');
    const lib = {}; for (const it of libList) lib[String(it.id)] = it;
    // regular series (Passage, Cloze Test, Para Jumbles) are always added by the server, in order
    const series = seriesNext(batch, libList).map(x => x.id);
    const seriesSet = new Set(series);
    const examIds = series.concat(picked.filter(id => !seriesSet.has(id) && !seriesOf((lib[id] || {}).title)));
    if (!examIds.length) return { success: false, error: 'অন্তত একটি exam বেছে নিন' };
    if (examIds.length > 25) return { success: false, error: 'একবারে সর্বোচ্চ 25টি exam' };
    for (const id of examIds) {
      if (!lib[id] || (!lib[id].quizData && String(lib[id].type) !== 'exam')) return { success: false, error: 'Exam পাওয়া যায়নি বা বৈধ নয়: ' + id };
      const act = lib[id].isActive;
      if (act === false || act === 'false') return { success: false, error: 'Examটি সক্রিয় নয়: ' + (lib[id].title || id) };
    }
    if (session.role !== 'admin') {
      const allEx = getAllExamsList(libList).map(x => x.id);
      const cand = examCandidates(batch, Date.now(), libList, null, { allowScheduled: true }).map(x => x.id);
      const allowed = new Set(cand.concat(series, allEx));
      const bad = examIds.filter(id => !allowed.has(id));
      if (bad.length) return { success: false, error: 'এই exam বেছে নেওয়া যাবে না: ' + bad.map(id => (lib[id] ? lib[id].title : id)).join(', ') };
    }
    const existing = activeExamReqs(batchId).find(n => String(n.examDate) === examDate);
    let senderName = session.name || '';
    try { const u = S.findRowById('users', session.userId); if (u) senderName = u.obj.name || senderName; } catch (e) {}
    const [y, m, d] = examDate.split('-');
    const titles = examIds.map(id => lib[id].title || id);
    const outM = { missing: [] };
    examCandidates(batch, Date.now(), libList, outM);
    const missingTitles = outM.missing.map(m => m.title);

    if (existing && (req.modify || req.modifyExisting)) {
      // Modify the existing scheduled exam request!
      const updated = updateRow('notifications', existing.id, {
        examStartTime,
        examIds: JSON.stringify(examIds),
        examTitles: JSON.stringify(titles),
        missingExams: JSON.stringify(missingTitles),
        message: (batch.name || '') + ' — ' + d + '/' + m + '/' + y + ' ' + examStartTime + '\n' + titles.map((t, i) => (i + 1) + '. ' + t).join('\n')
          + (missingTitles.length ? '\n\n⚠️ Exam এখনো তৈরি হয়নি (Admin দেখবেন):\n' + missingTitles.map(t => '• ' + t).join('\n') : ''),
        senderId: session.userId,
        senderName,
        senderRole: session.role === 'admin' ? 'admin' : 'student',
        status: 'pending',
        updatedAt: S.nowIso(),
      });
      const sched = runExamScheduler(Date.now());
      const after = S.findRowById('notifications', existing.id);
      return { success: true, data: after ? after.obj : updated, modified: true, scheduled: sched };
    }

    const row = {
      type: 'exam_request',
      title: 'Exam: ' + d + '/' + m + '/' + y,
      message: (batch.name || '') + ' — ' + d + '/' + m + '/' + y + ' ' + examStartTime + '\n' + titles.map((t, i) => (i + 1) + '. ' + t).join('\n')
        + (missingTitles.length ? '\n\n⚠️ Exam এখনো তৈরি হয়নি (Admin দেখবেন):\n' + missingTitles.map(t => '• ' + t).join('\n') : ''),
      missingExams: JSON.stringify(missingTitles),
      batchId, batchName: batch.name || '',
      senderId: session.userId, senderRole: session.role === 'admin' ? 'admin' : 'student', senderName,
      examDate, examStartTime, examIds: JSON.stringify(examIds), examTitles: JSON.stringify(titles),
      status: existing ? 'duplicate' : 'pending', duplicateOf: existing ? existing.id : '',
      readers: '[]',
    };
    const saved = saveRow('notifications', row);
    let sched = null;
    if (!existing) sched = runExamScheduler(Date.now());
    const after = S.findRowById('notifications', saved.id);
    return { success: true, data: after ? after.obj : saved, duplicate: !!existing, duplicateOf: existing ? existing.id : '', scheduled: sched };
  } catch (err) { return { success: false, error: String(err) }; }
}

function apiUpdateExamNotification(req, session) {
  try {
    if (!session || !session.userId) return { success: false, error: 'Unauthorized access: Valid session required', code: 401 };
    req = req || {};
    const notifId = String(req.id || '').trim();
    if (!notifId) return { success: false, error: 'Notification ID আবশ্যক' };

    const f = S.findRowById('notifications', notifId);
    if (!f) return { success: false, error: 'Notification পাওয়া যায়নি' };
    const old = f.obj;
    if (!isExamReq(old)) return { success: false, error: 'এটি Exam notification নয়' };

    const nowMs = Date.now();
    let startMs = null;
    if (old.startIso) {
      const t = new Date(old.startIso).getTime();
      if (!isNaN(t)) startMs = t;
    }
    if (startMs === null && old.examDate && old.examStartTime) {
      const t = new Date(examStartIso(old.examDate, old.examStartTime)).getTime();
      if (!isNaN(t)) startMs = t;
    }

    if (session.role !== 'admin') {
      if (String(old.senderId) !== String(session.userId)) {
        return { success: false, error: 'শুধু নিজের নোটিফিকেশন এডিট করতে পারবেন', code: 403 };
      }
      if (startMs !== null && nowMs >= startMs) {
        return { success: false, error: 'পরীক্ষা শুরু হয়ে গেছে — আর বদলানো যাবে না', code: 403 };
      }
    }

    const batchRow = S.findRowById('batches', old.batchId);
    if (!batchRow) return { success: false, error: 'Batch পাওয়া যায়নি' };
    const batch = batchRow.obj;
    const slot = resolveBatchSlot(batch);

    const examDate = String(req.examDate || old.examDate || '').trim();
    if (!isIsoDate(examDate)) return { success: false, error: 'তারিখ ঠিক নয় (DD/MM/YYYY)' };
    if (examDate < istDateStr(nowMs)) return { success: false, error: 'অতীতের তারিখে exam দেওয়া যাবে না' };

    let examStartTime = String(req.examStartTime || old.examStartTime || '').trim();
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(examStartTime)) {
      examStartTime = slot.examStartTime;
    }
    if (!examStartTime) return { success: false, error: 'এই batch-এর exam সময় সেট করা নেই বা দেওয়া হয়নি' };

    if (session.role !== 'admin') {
      if (new Date(examStartIso(examDate, examStartTime)).getTime() <= Date.now()) {
        return { success: false, error: 'এই সময় পেরিয়ে গেছে — ভবিষ্যতের সময় দিন' };
      }
    }

    const picked = Array.from(new Set(parseIdList(req.examIds).map(s => s.trim()).filter(Boolean)));
    const libList = readSheet('library');
    const lib = {}; for (const it of libList) lib[String(it.id)] = it;

    const series = seriesNext(batch, libList).map(x => x.id);
    const seriesSet = new Set(series);
    const examIds = series.concat(picked.filter(id => !seriesSet.has(id) && !seriesOf((lib[id] || {}).title)));

    if (!examIds.length) return { success: false, error: 'অন্তত একটি exam বেছে নিন' };
    if (examIds.length > 25) return { success: false, error: 'একবারে সর্বোচ্চ 25টি exam' };

    for (const id of examIds) {
      if (!lib[id] || (!lib[id].quizData && String(lib[id].type) !== 'exam')) return { success: false, error: 'Exam পাওয়া যায়নি বা বৈধ নয়: ' + id };
      const act = lib[id].isActive;
      if (act === false || act === 'false') return { success: false, error: 'Examটি সক্রিয় নয়: ' + (lib[id].title || id) };
    }
    if (session.role !== 'admin') {
      const allEx = getAllExamsList(libList).map(x => x.id);
      const cand = examCandidates(batch, Date.now(), libList, null, { allowScheduled: true }).map(x => x.id);
      const allowed = new Set(cand.concat(series, allEx));
      const bad = examIds.filter(id => !allowed.has(id));
      if (bad.length) return { success: false, error: 'এই exam বেছে নেওয়া যাবে না: ' + bad.map(id => (lib[id] ? lib[id].title : id)).join(', ') };
    }

    // 1. Undo old schedule
    undoExamRequest(old, nowMs);

    // 2. Prepare new fields
    const [y, m, d] = examDate.split('-');
    const titles = examIds.map(id => lib[id].title || id);
    const outM = { missing: [] };
    examCandidates(batch, Date.now(), libList, outM);
    const missingTitles = outM.missing.map(m => m.title);

    const msg = (batch.name || '') + ' — ' + d + '/' + m + '/' + y + ' ' + examStartTime + '\n' + titles.map((t, i) => (i + 1) + '. ' + t).join('\n')
      + (missingTitles.length ? '\n\n⚠️ Exam এখনো তৈরি হয়নি (Admin দেখবেন):\n' + missingTitles.map(t => '• ' + t).join('\n') : '');

    const upd = {
      examDate,
      examStartTime,
      examIds: JSON.stringify(examIds),
      examTitles: JSON.stringify(titles),
      missingExams: JSON.stringify(missingTitles),
      message: msg,
      status: 'pending',
      title: 'Exam: ' + d + '/' + m + '/' + y,
      updatedAt: S.nowIso(),
    };
    updateRow('notifications', notifId, upd);

    // 3. Re-run scheduler
    const sched = runExamScheduler(nowMs);
    const after = S.findRowById('notifications', notifId);
    return { success: true, data: after ? after.obj : upd, scheduled: sched };
  } catch (err) { return { success: false, error: String(err) }; }
}

// Writes batches.scheduledStartTimeMap for every pending exam request. Caller owns the transaction.
function runExamScheduler(nowMs) {
  const pending = readSheet('notifications').filter(n => isExamReq(n) && n.status === 'pending');
  let done = 0, failed = 0;
  for (const n of pending) {
    const f = S.findRowById('batches', n.batchId);
    const fail = (msg) => { updateRow('notifications', n.id, { status: 'error', scheduleError: msg }); failed++; };
    if (!f) { fail('batch missing'); continue; }
    if (!isIsoDate(n.examDate)) { fail('bad date'); continue; }
    const slot = resolveBatchSlot(f.obj);
    const time = String(n.examStartTime || slot.examStartTime || '').trim();
    if (!time) { fail('batch exam time not set'); continue; }
    const startIso = examStartIso(n.examDate, time);
    const b = f.obj;
    const assigned = parseMap(b.assignedItemsMap), scheduled = parseMap(b.scheduledStartTimeMap);
    const added = [];
    for (const id of parseIdList(n.examIds)) {
      const it = S.findRowById('library', id);
      if (!it || String(it.obj.type) !== 'exam') continue;
      if (!assigned[id]) { assigned[id] = new Date(nowMs).toISOString(); added.push(id); }
      scheduled[id] = startIso;
    }
    updateRow('batches', b.id, { assignedItemsMap: JSON.stringify(assigned), scheduledStartTimeMap: JSON.stringify(scheduled) });
    updateRow('notifications', n.id, { status: 'scheduled', startIso, scheduledAt: new Date(nowMs).toISOString(), addedAssign: JSON.stringify(added), scheduleError: '' });
    done++;
  }
  // Late exams: a note was shared but its exam was not in the library when students posted.
  // As soon as the admin uploads that exam, add it to the (not yet started) request automatically.
  let late = 0;
  const reqs = readSheet('notifications').filter(n => isExamReq(n) && n.status === 'scheduled' && n.startIso && new Date(n.startIso).getTime() > nowMs && parseIdList(n.missingExams).length);
  if (reqs.length) {
    const exams = readSheet('library').filter(it => String(it.type) === 'exam' && isActiveItem(it) && !seriesOf(it.title)).map(e => ({ e, k: normTitle(e.title) }));
    for (const n of reqs) {
      const missing = parseIdList(n.missingExams);
      const f = S.findRowById('batches', n.batchId);
      if (!f) continue;
      const assigned = parseMap(f.obj.assignedItemsMap), scheduled = parseMap(f.obj.scheduledStartTimeMap);
      const ids = parseIdList(n.examIds), titles = parseIdList(n.examTitles), added = parseIdList(n.addedAssign);
      const still = [];
      for (const title of missing) {
        let hit = null;
        const matchingNote = exams.find(x => false) || readSheet('library').find(it => (it.type === 'note' || it.type === 'pdf') && (it.title === title || it.fileName === title));
        if (matchingNote) {
          const linked = Array.isArray(matchingNote.linkedExamIds) ? matchingNote.linkedExamIds : parseIdList(matchingNote.linkedExamIds);
          if (linked.length > 0) {
            const eItem = S.findRowById('library', linked[0]);
            if (eItem && String(eItem.obj.type) === 'exam' && isActiveItem(eItem.obj)) {
              hit = { e: eItem.obj };
            }
          }
        }
        if (!hit) {
          const nk = normTitle(title);
          hit = nk.length >= 4 && exams.find(x => (x.k === nk || x.k.startsWith(nk) || nk.startsWith(x.k)) && !scheduled[String(x.e.id)]);
        }
        if (!hit) { still.push(title); continue; }
        const id = String(hit.e.id);
        if (!assigned[id]) { assigned[id] = new Date(nowMs).toISOString(); added.push(id); }
        scheduled[id] = n.startIso;
        if (!ids.includes(id)) { ids.push(id); titles.push(hit.e.title || id); late++; }
      }
      if (still.length === missing.length) continue;
      updateRow('batches', f.obj.id, { assignedItemsMap: JSON.stringify(assigned), scheduledStartTimeMap: JSON.stringify(scheduled) });
      updateRow('notifications', n.id, { examIds: JSON.stringify(ids), examTitles: JSON.stringify(titles), addedAssign: JSON.stringify(added), missingExams: JSON.stringify(still) });
    }
  }
  return { done, failed, late };
}

// Admin deletes an exam request: undo its schedule only if the exam has not opened yet.
function undoExamRequest(n, nowMs) {
  if (!isExamReq(n) || n.status !== 'scheduled' || !n.startIso) return;
  if (new Date(n.startIso).getTime() <= nowMs) return;
  const f = S.findRowById('batches', n.batchId);
  if (!f) return;
  const assigned = parseMap(f.obj.assignedItemsMap), scheduled = parseMap(f.obj.scheduledStartTimeMap);
  const added = new Set(parseIdList(n.addedAssign));
  let changed = false;
  for (const id of parseIdList(n.examIds)) {
    if (scheduled[id] === n.startIso) { delete scheduled[id]; changed = true; if (added.has(id)) delete assigned[id]; }
  }
  if (changed) updateRow('batches', f.obj.id, { assignedItemsMap: JSON.stringify(assigned), scheduledStartTimeMap: JSON.stringify(scheduled) });
}

function auditUpcomingExamsInternal(nowMs, libIn, batchesIn, notifsIn) {
  const lib = libIn || readSheet('library');
  const libById = {}; for (const it of lib) libById[String(it.id)] = it;
  const batches = batchesIn || readSheet('batches');
  const batchesById = {}; for (const b of batches) batchesById[String(b.id)] = b;
  const notifs = notifsIn || readSheet('notifications');
  const todayIso = istDateStr(nowMs);

  const results = [];
  const upcomingReqs = notifs.filter(n => isExamReq(n) && n.status === 'scheduled' && n.examDate >= todayIso);

  for (const n of upcomingReqs) {
    const b = batchesById[String(n.batchId)];
    const bName = b ? (b.name || '') : String(n.batchName || n.batchId);
    if (!b) {
      results.push({
        batchId: String(n.batchId || ''),
        batchName: bName,
        date: n.examDate || '',
        time: n.examStartTime || '',
        examId: '',
        examTitle: 'Batch Missing',
        inMap: false,
        timeOk: false,
        visible: false,
        status: '✗',
        issueType: 'batch_missing',
        error: `Batch ${n.batchId} পাওয়া যায়নি`,
      });
      continue;
    }

    const assigned = parseMap(b.assignedItemsMap);
    const scheduled = parseMap(b.scheduledStartTimeMap);
    const examIds = parseIdList(n.examIds);

    for (const eid of examIds) {
      const it = libById[eid];
      const examTitle = it ? (it.title || eid) : eid;
      const existsAndActive = !!(it && String(it.type) === 'exam' && isActiveItem(it));
      
      const inMap = !!scheduled[eid];
      const timeOk = inMap && (scheduled[eid] === n.startIso || (n.examDate && n.examStartTime && scheduled[eid] === examStartIso(n.examDate, n.examStartTime)));
      
      let visible = !!assigned[eid];
      if (!visible && it) {
        let cur = it;
        let depth = 0;
        while (cur && cur.parentId && depth < 20) {
          if (assigned[String(cur.parentId)]) { visible = true; break; }
          cur = libById[String(cur.parentId)];
          depth++;
        }
      }

      let errorMsg = '';
      let issueType = '';
      if (!existsAndActive) {
        errorMsg = 'Exam library-তে পাওয়া যায়নি বা নিষ্ক্রিয়';
        issueType = 'exam_missing';
      } else if (!inMap) {
        errorMsg = 'scheduledStartTimeMap-এ exam নেই';
        issueType = 'not_in_map';
      } else if (!timeOk) {
        errorMsg = `scheduled time মিলছে না (scheduled=${scheduled[eid]}, expected=${n.startIso})`;
        issueType = 'bad_time';
      } else if (!visible) {
        errorMsg = 'Batch-এর ছাত্রছাত্রীদের কাছে exam দৃশ্যমান নয় (assignedItemsMap-এ নেই)';
        issueType = 'not_visible';
      }

      const status = (existsAndActive && inMap && timeOk && visible) ? '✓' : '✗';
      results.push({
        batchId: String(b.id),
        batchName: bName,
        date: n.examDate,
        time: n.examStartTime || '',
        examId: eid,
        examTitle,
        inMap,
        timeOk,
        visible,
        status,
        issueType,
        error: errorMsg,
      });
    }
  }

  return results;
}

function checkAndCreateAdminAlerts(nowMs) {
  const lib = readSheet('library');
  const libById = {}; for (const it of lib) libById[String(it.id)] = it;
  const batches = readSheet('batches');
  const batchesById = {}; for (const b of batches) batchesById[String(b.id)] = b;
  const notifs = readSheet('notifications');
  const todayIso = istDateStr(nowMs);

  // 1. Gather all active problems across batches and exam requests
  const activeProblems = new Map(); // problemKey -> { batch, itemTitle, issueDesc, issueKey, noteId }

  // A. Check notes with missing exams
  for (const b of batches) {
    const bId = String(b.id || '');
    if (!bId) continue;
    const outM = { missing: [] };
    examCandidates(b, nowMs, lib, outM);
    for (const m of outM.missing) {
      const noteItem = libById[String(m.id)];
      if (noteItem && (noteItem.noExamNeeded === true || String(noteItem.noExamNeeded).toLowerCase() === 'true')) {
        continue;
      }
      const linked = noteItem ? (Array.isArray(noteItem.linkedExamIds) ? noteItem.linkedExamIds : parseIdList(noteItem.linkedExamIds)) : [];
      if (linked.some(eid => libById[String(eid)] && String(libById[String(eid)].type) === 'exam' && isActiveItem(libById[String(eid)]))) {
        continue;
      }
      const issueKey = `note_no_exam:${m.id || m.title}`;
      const problemKey = `${bId}:${issueKey}`;
      activeProblems.set(problemKey, {
        batch: b,
        itemTitle: m.title,
        issueDesc: 'নোটের কোনো exam নেই',
        issueKey,
        noteId: m.id || '',
      });
    }

    // B. Check exam requests for this batch
    const reqs = notifs.filter(n => isExamReq(n) && String(n.batchId) === bId && n.status !== 'duplicate' && n.status !== 'error');
    const scheduled = parseMap(b.scheduledStartTimeMap);

    for (const n of reqs) {
      const examIds = parseIdList(n.examIds);
      const missingTitles = parseIdList(n.missingExams);

      for (const mt of missingTitles) {
        const matchingNote = lib.find(it => (it.type === 'note' || it.type === 'pdf') && (it.title === mt || it.fileName === mt));
        if (matchingNote) {
          if (matchingNote.noExamNeeded === true || String(matchingNote.noExamNeeded).toLowerCase() === 'true') {
            continue;
          }
          const linked = Array.isArray(matchingNote.linkedExamIds) ? matchingNote.linkedExamIds : parseIdList(matchingNote.linkedExamIds);
          if (linked.some(eid => libById[String(eid)] && String(libById[String(eid)].type) === 'exam' && isActiveItem(libById[String(eid)]))) {
            continue;
          }
        }
        const activeEx = lib.find(it => String(it.type) === 'exam' && isActiveItem(it) && (it.title === mt || normTitle(it.title) === normTitle(mt)));
        if (activeEx) continue;

        const issueKey = `missing_exam:${mt}`;
        const problemKey = `${bId}:${issueKey}`;
        activeProblems.set(problemKey, {
          batch: b,
          itemTitle: mt,
          issueDesc: 'exam পাওয়া যায়নি',
          issueKey,
          noteId: matchingNote ? matchingNote.id : '',
        });
      }

      for (const eid of examIds) {
        const item = libById[eid];
        if (!item || String(item.type) !== 'exam' || !isActiveItem(item)) {
          const issueKey = `exam_not_found:${eid}`;
          const problemKey = `${bId}:${issueKey}`;
          activeProblems.set(problemKey, {
            batch: b,
            itemTitle: eid,
            issueDesc: 'exam পাওয়া যায়নি',
            issueKey,
            noteId: '',
          });
          continue;
        }
        if (n.status === 'scheduled' && !scheduled[eid]) {
          const issueKey = `exam_not_scheduled:${eid}`;
          const problemKey = `${bId}:${issueKey}`;
          activeProblems.set(problemKey, {
            batch: b,
            itemTitle: item.title || eid,
            issueDesc: 'notification-এর exam scheduledStartTimeMap-এ নেই',
            issueKey,
            noteId: '',
          });
        }
      }
    }
  }

  // C. Audit upcoming exams across batches
  const upcomingAudits = auditUpcomingExamsInternal(nowMs, lib, batches, notifs);
  for (const aud of upcomingAudits) {
    if (aud.status === '✗') {
      const issueKey = `audit_upcoming_exam:${aud.examId}:${aud.issueType || 'error'}`;
      const problemKey = `${aud.batchId}:${issueKey}`;
      activeProblems.set(problemKey, {
        batch: batchesById[aud.batchId] || { id: aud.batchId, name: aud.batchName },
        itemTitle: aud.examTitle,
        issueDesc: aud.error || 'আসন্ন পরীক্ষার সেটিংসে ত্রুটি',
        issueKey,
        noteId: '',
      });
    }
  }

  // 2. AUTO-RESOLVE (DELETE) FIXED ALERTS
  const alertsDeleted = [];
  const existingAlertKeys = new Set();

  for (const n of notifs) {
    if (String(n.type) !== 'admin_alert') continue;

    let isFixed = false;

    // Check by noteId: if noteId is set, check whether this note has linkedExamIds or noExamNeeded
    if (n.noteId) {
      const noteItem = libById[String(n.noteId)];
      if (!noteItem) {
        isFixed = true; // Note deleted
      } else if (noteItem.noExamNeeded === true || String(noteItem.noExamNeeded).toLowerCase() === 'true') {
        isFixed = true; // Marked no exam needed
      } else {
        const linked = Array.isArray(noteItem.linkedExamIds) ? noteItem.linkedExamIds : parseIdList(noteItem.linkedExamIds);
        if (linked.some(eid => libById[String(eid)] && String(libById[String(eid)].type) === 'exam' && isActiveItem(libById[String(eid)]))) {
          isFixed = true; // Linked to active exam!
        }
      }
    }

    // Check by dedupKey or problemKey
    const dedup = String(n.dedupKey || '');
    if (!isFixed && dedup) {
      const lastColon = dedup.lastIndexOf(':');
      const problemKeyNoDate = lastColon > 0 ? dedup.slice(0, lastColon) : dedup;

      if (!activeProblems.has(problemKeyNoDate)) {
        if (dedup.includes(':note_no_exam:')) isFixed = true;
        else if (dedup.includes(':missing_exam:')) isFixed = true;
        else if (dedup.includes(':exam_not_found:')) isFixed = true;
        else if (dedup.includes(':exam_not_scheduled:')) isFixed = true;
        else if (dedup.includes(':audit_upcoming_exam:')) isFixed = true;
      }
    }

    // Fallback: check by message if "নোটের কোনো exam নেই"
    if (!isFixed && n.message && n.message.includes('নোটের কোনো exam নেই')) {
      const parts = n.message.split('—').map(s => s.trim());
      if (parts.length >= 2) {
        const noteTitle = parts[1];
        const noteItem = lib.find(it => (it.type === 'note' || it.type === 'pdf') && (it.title === noteTitle || it.fileName === noteTitle));
        if (noteItem) {
          if (noteItem.noExamNeeded === true || String(noteItem.noExamNeeded).toLowerCase() === 'true') isFixed = true;
          const linked = Array.isArray(noteItem.linkedExamIds) ? noteItem.linkedExamIds : parseIdList(noteItem.linkedExamIds);
          if (linked.some(eid => libById[String(eid)] && String(libById[String(eid)].type) === 'exam' && isActiveItem(libById[String(eid)]))) isFixed = true;
        } else {
          const ex = lib.find(it => String(it.type) === 'exam' && isActiveItem(it) && (it.title === noteTitle || normTitle(it.title) === normTitle(noteTitle)));
          if (ex) isFixed = true;
        }
      }
    }

    if (isFixed) {
      deleteRow('notifications', n.id);
      alertsDeleted.push(n);
    } else {
      if (dedup) existingAlertKeys.add(dedup);
    }
  }

  // 3. CREATE ALERTS FOR REMAINING ACTIVE PROBLEMS
  const alertsCreated = [];
  const alertedPairs = new Set();

  for (const [problemKey, p] of activeProblems.entries()) {
    const bId = String(p.batch.id || '');
    const bName = String(p.batch.name || 'Batch');
    const pairKey = `${bId}:${p.noteId || p.itemTitle}`;
    if (alertedPairs.has(pairKey)) continue;

    const dedupKey = `${bId}:${p.issueKey}:${todayIso}`;
    if (existingAlertKeys.has(dedupKey)) {
      alertedPairs.add(pairKey);
      continue;
    }

    const row = {
      type: 'admin_alert',
      target: 'admin',
      batchId: 'admin',
      sourceBatchId: bId,
      senderRole: 'system',
      senderName: 'System Alert',
      title: '⚠️ অ্যাডমিন সতর্কতা: ' + bName,
      message: `${bName} — ${p.itemTitle} — ${p.issueDesc}`,
      noteId: String(p.noteId || ''),
      dedupKey,
      date: todayIso,
      readers: '[]',
      createdAt: new Date(nowMs).toISOString(),
    };
    const saved = saveRow('notifications', row);
    existingAlertKeys.add(dedupKey);
    alertedPairs.add(pairKey);
    alertsCreated.push(saved);
  }

  alertsCreated.deleted = alertsDeleted;
  return alertsCreated;
}

function apiCheckAdminAlerts(session) {
  try {
    if (!session || session.role !== 'admin') {
      return { success: false, error: 'Unauthorized: Admin access required', code: 403 };
    }
    const alerts = checkAndCreateAdminAlerts(Date.now());
    return { success: true, alertsCount: alerts.length, alerts, deletedCount: (alerts.deleted || []).length, deleted: alerts.deleted || [] };
  } catch (err) {
    return { success: false, error: String(err) };
  }
}

function apiAuditUpcomingExams(session) {
  try {
    if (!session || session.role !== 'admin') {
      return { success: false, error: 'Unauthorized: Admin access required', code: 403 };
    }
    const results = auditUpcomingExamsInternal(Date.now());
    return { success: true, count: results.length, data: results };
  } catch (err) {
    return { success: false, error: String(err) };
  }
}

// Auto-cleanup: 60 minutes after a batch's tuition start time on its class day,
// deletes all notifications of that batch (exam requests, admin-to-batch notifications,
// and students' plain messages via ownerBatchId).
// For exam requests with startIso, deletes at startIso + 60 min.
// Never deletes notifications with batchId 'all' or of type 'admin_alert'.
// Preserves exam access in assignedItemsMap/scheduledStartTimeMap and preserves examResults.
// Archives deleted rows to /data/archive/notifications-YYYY-MM-DD.jsonl before deletion.
function cleanupBatchNotifications(nowMs) {
  nowMs = nowMs || Date.now();
  const SIXTY_MINUTES_MS = 60 * 60 * 1000;
  const notifs = readSheet('notifications');
  const batches = readSheet('batches');
  const batchesById = {};
  for (const b of batches) batchesById[String(b.id)] = b;

  const istDate = new Date(nowMs + IST_OFFSET_MS);
  const todayDow = String(istDate.getUTCDay());
  const todayDateStr = istDate.toISOString().slice(0, 10);

  // Identify batches whose regular class start time + 60 min has passed today
  const batchExpiredToday = new Set();
  for (const b of batches) {
    if (!b || !b.id) continue;
    const slot = resolveBatchSlot(b);
    if (slot && String(slot.classDay) === todayDow && slot.examStartTime) {
      try {
        const startIso = examStartIso(todayDateStr, slot.examStartTime);
        const startMs = new Date(startIso).getTime();
        if (!isNaN(startMs) && nowMs >= startMs + SIXTY_MINUTES_MS) {
          batchExpiredToday.add(String(b.id));
        }
      } catch (e) {}
    }
  }

  const expired = [];

  for (const n of notifs) {
    if (!n || !n.id) continue;
    const batchId = String(n.batchId || '').trim();
    const type = String(n.type || '').trim().toLowerCase();

    // Never delete notifications with batchId 'all' or of type admin_alert
    if (batchId.toLowerCase() === 'all' || type === 'admin_alert') {
      continue;
    }

    const isExam = isExamReq(n) || type === 'exam_request' || type === 'exam';

    if (isExam) {
      let startMs = null;
      if (n.startIso) {
        const t = new Date(n.startIso).getTime();
        if (!isNaN(t)) startMs = t;
      }
      if (startMs === null && n.examDate) {
        let time = String(n.examStartTime || '').trim();
        if (!time && n.batchId && batchesById[String(n.batchId)]) {
          const slot = resolveBatchSlot(batchesById[String(n.batchId)]);
          time = slot.examStartTime;
        }
        if (time) {
          try {
            const t = new Date(examStartIso(n.examDate, time)).getTime();
            if (!isNaN(t)) startMs = t;
          } catch (e) {}
        }
      }

      if (startMs !== null) {
        if (nowMs >= startMs + SIXTY_MINUTES_MS) {
          expired.push(n);
        }
      } else {
        if (batchId && batchExpiredToday.has(batchId)) {
          expired.push(n);
        }
      }
    } else {
      // Non-exam notifications (admin-to-batch, student plain message with ownerBatchId)
      const targetBatchId = (batchId && batchId !== 'admin') ? batchId : String(n.ownerBatchId || '').trim();
      if (targetBatchId && batchExpiredToday.has(targetBatchId)) {
        expired.push(n);
      }
    }
  }

  if (!expired.length) return { deleted: 0 };

  // Archive expired notifications before deleting
  const ARCHIVE_DIR = path.join(S.DATA_DIR, 'archive');
  try {
    if (!fs.existsSync(ARCHIVE_DIR)) fs.mkdirSync(ARCHIVE_DIR, { recursive: true, mode: 0o700 });
    const day = istDateStr(nowMs);
    const archiveFile = path.join(ARCHIVE_DIR, `notifications-${day}.jsonl`);
    const lines = expired.map(n => JSON.stringify(n)).join('\n') + '\n';
    fs.appendFileSync(archiveFile, lines, 'utf8');
  } catch (err) {
    console.error('[cleanup-notifs] archive error:', err);
  }

  let deleted = 0;
  for (const n of expired) {
    if (deleteRow('notifications', n.id)) deleted++;
  }

  return { deleted, archived: expired.length };
}

const cleanupExpiredExamNotifications = cleanupBatchNotifications;

// Weekly reset: Wipes all examResults and finished/old examSessions.
// Preserves users, batches, library/exams, notifications, attendance, payments, scheduledStartTimeMap.
// Before wipe: Full DB backup to /data/backups/weekly-pre-reset-YYYY-MM-DD.db
// + Results archive to /data/archive/examResults-YYYY-MM-DD.jsonl
// Prunes weekly backups keeping latest 8.
function runWeeklyReset(nowMs, isManual = false) {
  nowMs = nowMs || Date.now();
  const day = istDateStr(nowMs);
  const BACKUP_DIR = path.join(S.DATA_DIR, 'backups');
  const ARCHIVE_DIR = path.join(S.DATA_DIR, 'archive');

  // 1. Full DB Backup
  try {
    if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 });
    let backupFile = path.join(BACKUP_DIR, `weekly-pre-reset-${day}.db`);
    if (fs.existsSync(backupFile)) {
      backupFile = path.join(BACKUP_DIR, `weekly-pre-reset-${day}-${Date.now()}.db`);
    }
    S.backupTo(backupFile);
  } catch (err) {
    console.error('[weekly-reset] Backup error:', err);
    throw new Error('Weekly reset failed during DB backup: ' + err.message);
  }

  // 2. Archive results to JSONL
  let resultsCount = 0;
  try {
    if (!fs.existsSync(ARCHIVE_DIR)) fs.mkdirSync(ARCHIVE_DIR, { recursive: true, mode: 0o700 });
    const archiveFile = path.join(ARCHIVE_DIR, `examResults-${day}.jsonl`);
    const allResults = readSheet('examResults');
    resultsCount = allResults.length;
    if (allResults.length > 0) {
      const lines = allResults.map(r => JSON.stringify(r)).join('\n') + '\n';
      fs.appendFileSync(archiveFile, lines, 'utf8');
    }
  } catch (err) {
    console.error('[weekly-reset] Archive error:', err);
  }

  // 3. Prune old weekly backups (keep latest 8)
  try {
    const files = fs.readdirSync(BACKUP_DIR).filter(f => f.startsWith('weekly-pre-reset-')).sort();
    while (files.length > 8) {
      const old = files.shift();
      try { fs.unlinkSync(path.join(BACKUP_DIR, old)); } catch (e) {}
    }
  } catch (err) {
    console.error('[weekly-reset] Prune error:', err);
  }

  // 4. Atomic delete of examResults and finished/old examSessions in a single transaction
  let deletedSessions = 0;
  S.tx(() => {
    // Delete all rows in sheet examResults
    S.db.prepare("DELETE FROM rows WHERE sheet = 'examResults'").run();

    // Delete finished / old examSessions (keep active sessions created in last 12h)
    const TWELVE_HOURS = 12 * 60 * 60 * 1000;
    deletedSessions = S.deleteWhere('examSessions', s => {
      const isActive = s.isActive === true || s.isActive === 'true';
      const createdMs = s.createdAt ? new Date(s.createdAt).getTime() : 0;
      const isRecent = createdMs && (nowMs - createdMs < TWELVE_HOURS);
      return !(isActive && isRecent);
    });

    if (!isManual) {
      S.setProp('lastWeeklyResetDate', day);
    }
  });

  // 5. Invalidate caches
  try {
    invalidateExamSessionsCache();
    if (typeof invalidateAllCaches === 'function') invalidateAllCaches();
  } catch (e) {}

  return { success: true, wipedResults: resultsCount, deletedSessions, date: day, isManual };
}

function checkAndRunWeeklyReset(nowMs) {
  nowMs = nowMs || Date.now();
  const istDate = new Date(nowMs + IST_OFFSET_MS);
  const dow = istDate.getUTCDay(); // 6 is Saturday
  const hour = istDate.getUTCHours(); // 7 is 7:00-7:59 AM IST
  const day = istDate.toISOString().slice(0, 10);

  if (dow !== 6 || hour !== 7) return null;

  const lastReset = S.getProp('lastWeeklyResetDate');
  if (lastReset === day) return null; // Already executed today!

  console.log(`[weekly-reset] Triggering scheduled reset for Saturday 7 AM (${day})...`);
  return runWeeklyReset(nowMs, false);
}

function apiResetAllExamResults(session) {
  if (!session || session.role !== 'admin') {
    return { success: false, error: 'Unauthorized: Admin access required', code: 403 };
  }
  try {
    const res = runWeeklyReset(Date.now(), true);
    return { success: true, data: res };
  } catch (err) {
    return { success: false, error: String(err) };
  }
}

function startExamScheduler(intervalMs) {
  const tick = async () => {
    try {
      const nowMs = Date.now();
      
      let schedRes;
      try {
        schedRes = S.tx(() => runExamScheduler(nowMs));
      } catch (e) {
        console.error('[exam-scheduler-core]', e);
        schedRes = { done: 0, failed: 0, late: 0 };
      }

      await new Promise(r => setTimeout(r, 10)); // yield to event loop

      let alertsRes = [];
      try {
        alertsRes = S.tx(() => checkAndCreateAdminAlerts(nowMs));
      } catch (e) {
        console.error('[exam-scheduler-alerts]', e);
      }

      await new Promise(r => setTimeout(r, 10)); // yield to event loop

      let cleanupRes = { deleted: 0 };
      try {
        cleanupRes = S.tx(() => cleanupBatchNotifications(nowMs));
      } catch (e) {
        console.error('[exam-scheduler-cleanup]', e);
      }

      const r = { scheduler: schedRes, alerts: alertsRes.length, cleanup: cleanupRes };
      if (r.scheduler.done || r.scheduler.failed || r.scheduler.late || r.alerts || (r.cleanup && r.cleanup.deleted)) {
        console.log('[exam-scheduler]', JSON.stringify(r));
      }
      
      await new Promise(r => setTimeout(r, 10)); // yield

      const weeklyRes = checkAndRunWeeklyReset(nowMs);
      if (weeklyRes) {
        console.log('[weekly-reset]', JSON.stringify(weeklyRes));
      }
    } catch (e) {
      console.error('[exam-scheduler]', e);
    }
  };
  setTimeout(tick, 10 * 1000).unref();
  return setInterval(tick, intervalMs || 60 * 1000).unref();
}

// =========================================================================
// NOTIFICATIONS
// =========================================================================
function apiGetNotifications(session) {
  try {
    let all = readSheet("notifications");
    if (session && session.role !== 'admin') {
      const sid = String(session.userId || '').trim();
      const sbs = userBatchIds(session).map(x => x.toLowerCase());
      all = all.filter(n => {
        if (!n) return false;
        const type = String(n.type || '').trim().toLowerCase();
        const target = String(n.target || n.batchId || '').trim().toLowerCase();
        const tsid = String(n.studentId || n.recipientId || '').trim();
        if (target === 'all' || type === 'broadcast') return true;
        if (tsid && tsid === sid) return true;
        if (target && sbs.indexOf(target) !== -1) return true;
        if (String(n.senderId || n.studentId || '').trim() === sid) return true;
        return false;
      });
    }
    return { success: true, data: all };
  } catch (err) { return { success: false, error: String(err) }; }
}

function apiCreateNotification(notifData, session) {
  try {
    notifData = notifData || {};
    if (notifData.id) {
      const f = S.findRowById("notifications", notifData.id);
      if (f) {
        // existing row -> update in place (no duplicate rows with the same id)
        if (!session || session.role !== 'admin') {
          // students may only mark a notification as read
          const readers = parseIdList(f.obj.readers);
          if (session && readers.indexOf(String(session.userId)) === -1) readers.push(String(session.userId));
          return { success: true, data: updateRow("notifications", notifData.id, { readers: JSON.stringify(readers) }) };
        }
        const id = notifData.id; const upd = Object.assign({}, notifData); delete upd.id;
        if (isExamReq(f.obj)) delete upd.type; // admin edit keeps it an exam request
        return { success: true, data: updateRow("notifications", id, upd) };
      }
    }
    if (session && session.role !== 'admin') {
      notifData.senderRole = 'student';
      notifData.batchId = 'admin'; // a student's message goes to the admin only, never to the whole batch
      notifData.senderId = session.userId;
      notifData.type = 'student_to_admin';
      const bIds = userBatchIds(session);
      notifData.ownerBatchId = notifData.ownerBatchId || bIds[0] || '';
    }
    return { success: true, data: saveRow("notifications", notifData) };
  } catch (err) { return { success: false, error: String(err) }; }
}

function apiDeleteNotification(notifId, session) {
  try {
    if (!session || !session.userId) return { success: false, error: "Unauthorized access: Valid session required", code: 401 };
    if (session.role !== 'admin') {
      return { success: false, error: "শুধু Admin notification মুছতে পারেন", code: 403 };
    }
    const f = S.findRowById("notifications", notifId);
    if (f) undoExamRequest(f.obj, Date.now());
    return { success: deleteRow("notifications", notifId) };
  } catch (err) { return { success: false, error: String(err) }; }
}

// =========================================================================
// EXAMS
// =========================================================================
function apiGetExamSessions() {
  try {
    const now = Date.now();
    if (cachedExamSessions && (now - cachedExamSessionsTime < 30000)) {
      return { success: true, data: cachedExamSessions };
    }
    const list = readSheet("examSessions");
    list.forEach(item => {
      item.isActive = item.isActive === true || item.isActive === "true";
      item.codeEnabled = item.codeEnabled === true || item.codeEnabled === "true";
      try { item.participantUids = JSON.parse(item.participantUids || "[]"); } catch (e) { item.participantUids = []; }
      if (!Array.isArray(item.participantUids)) item.participantUids = [];
    });
    cachedExamSessions = list;
    cachedExamSessionsTime = now;
    return { success: true, data: list };
  } catch (err) { return { success: false, error: String(err) }; }
}

function apiCreateExamSession(sessionData) {
  try {
    invalidateExamSessionsCache();
    sessionData = sessionData || {};
    sessionData.isActive = true;
    sessionData.participantUids = sessionData.participantUids || [];
    return { success: true, data: saveRow("examSessions", sessionData) };
  } catch (err) { return { success: false, error: String(err) }; }
}

function apiEndExamSession(sessionId) {
  try {
    invalidateExamSessionsCache();
    return { success: true, data: updateRow("examSessions", sessionId, { isActive: false }) };
  }
  catch (err) { return { success: false, error: String(err) }; }
}

function apiJoinExamSession(sessionId, userId, studentName, studentPhone, enteredCode) {
  try {
    invalidateExamSessionsCache();
    const res = apiGetExamSessions();
    if (!res.success) return res;
    const session = res.data.find(s => s.id === sessionId);
    if (!session) return { success: false, error: "সেশন পাওয়া যায়নি (Session not found)" };
    if (!session.isActive) return { success: false, error: "সেশন সক্রিয় নয় (Session is inactive)" };
    const storedCode = String(session.code || "").trim().toUpperCase();
    const givenCode = String(enteredCode || "").trim().toUpperCase();
    if (session.codeEnabled && storedCode !== givenCode) return { success: false, error: "wrong_code" };
    const uids = session.participantUids || [];
    if (uids.indexOf(userId) === -1) {
      uids.push(userId);
      updateRow("examSessions", sessionId, { participantUids: JSON.stringify(uids) });
      saveRow("attendance", {
        sessionId, studentId: userId,
        studentName: studentName || "Student",
        studentPhone: studentPhone || "0000000000",
        joinedTime: S.nowIso(),
      });
    }
    return { success: true };
  } catch (err) { return { success: false, error: String(err) }; }
}

function apiSubmitExamResult(resultData, session) {
  try {
    if (!resultData) return { success: false, error: "No data provided" };
    if (!session || !session.userId) return { success: false, error: "Unauthorized access: Valid session required", code: 401 };
    resultData.studentId = String(session.userId);
    const rid = resultData.id || resultData.resultId;
    if (rid) {
      resultData.id = String(rid).trim();
      if (S.findRowById("examResults", resultData.id)) return { success: true, data: resultData, duplicate: true };
    }
    const saved = saveRow("examResults", resultData);
    // keep a small "last exam" summary on the student, so it survives old results being cleaned up
    try {
      const ex = S.findRowById("library", resultData.examId);
      const summary = {
        examId: String(resultData.examId || ''), title: ex ? String(ex.obj.title || '') : '',
        score: Number(resultData.score || 0), totalQuestions: Number(resultData.totalQuestions || 0),
        correct: Number(resultData.correctAnswers || 0), wrong: Number(resultData.wrongAnswers || 0), skipped: Number(resultData.skippedAnswers || 0),
        submittedAt: String(resultData.submittedAt || S.nowIso()),
      };
      if (S.findRowById("users", session.userId)) updateRow("users", session.userId, { lastExam: JSON.stringify(summary) });
    } catch (e) {}
    return { success: true, data: saved };
  } catch (err) { return { success: false, error: String(err) }; }
}

function apiGetStudentDashboardData(batchIds, studentId, session) {
  try {
    if (session && session.role !== 'admin') studentId = session.userId;
    const sid = String(studentId).trim();
    return {
      success: true,
      data: {
        results: readSheet("examResults").filter(r => String(r.studentId).trim() === sid),
        attendance: readSheet("attendance").filter(a => String(a.studentId).trim() === sid),
      },
    };
  } catch (err) { return { success: false, error: String(err) }; }
}

function apiGetExamResults(session) {
  try {
    let all = readSheet("examResults");
    if (session && session.role !== 'admin') all = all.filter(r => String(r.studentId).trim() === String(session.userId).trim());
    return { success: true, data: all };
  } catch (err) { return { success: false, error: String(err) }; }
}

function apiHasSubmitted(examId, studentId, session) {
  try {
    if (session && session.role !== 'admin') studentId = session.userId;
    if (!examId || !studentId) return { success: true, submitted: false };
    const e = String(examId).trim(), s = String(studentId).trim();
    const hit = readSheet("examResults").some(r => String(r.examId).trim() === e && String(r.studentId).trim() === s);
    return { success: true, submitted: hit };
  } catch (err) { return { success: false, error: String(err) }; }
}

function apiDeleteExamResult(resultId) {
  try { return { success: deleteRow("examResults", resultId) }; }
  catch (err) { return { success: false, error: String(err) }; }
}

function apiDeleteMultipleExamResults(resultIds) {
  try {
    if (!Array.isArray(resultIds) || resultIds.length === 0) return { success: true, count: 0 };
    const set = new Set(resultIds.map(String));
    return { success: true, count: S.deleteWhere("examResults", o => set.has(String(o.id))) };
  } catch (err) { return { success: false, error: String(err) }; }
}

function apiGetAttendance() {
  try { return { success: true, data: readSheet("attendance") }; }
  catch (err) { return { success: false, error: String(err) }; }
}

// =========================================================================
// ANNOUNCEMENT / SETTINGS
// =========================================================================
function apiGetAnnouncement() {
  try { return { success: true, data: S.getProp("announcement") || "" }; }
  catch (err) { return { success: false, error: String(err) }; }
}
function apiSaveAnnouncement(message) {
  try { S.setProp("announcement", message || ""); return { success: true }; }
  catch (err) { return { success: false, error: String(err) }; }
}
function apiGetSettings() {
  try {
    const saved = S.getProp("appSettings");
    if (saved) return { success: true, data: JSON.parse(saved) };
    return { success: true, data: { adminUpiId: "", adminPayeeName: "", enablePaymentSystem: true } };
  } catch (err) { return { success: false, error: String(err) }; }
}
function apiSaveSettings(settings) {
  try {
    const clean = {
      adminUpiId: String((settings && settings.adminUpiId) || "").trim(),
      adminPayeeName: String((settings && settings.adminPayeeName) || "").trim(),
      enablePaymentSystem: settings ? (settings.enablePaymentSystem !== false) : true,
    };
    S.setProp("appSettings", JSON.stringify(clean));
    return { success: true };
  } catch (err) { return { success: false, error: String(err) }; }
}
function apiVerifyGatewayPayment() {
  return { success: false, error: "Razorpay payment gateway has been disabled. Please submit payment via UPI or Cash." };
}

// PDF upload stays on Google Drive (the file server downloads from Drive by file id)
async function apiUploadFileToDrive(base64Data, fileName, folderId) {
  try { return await relay.uploadToDrive(base64Data, fileName, folderId); }
  catch (err) { return { success: false, error: String(err) }; }
}

function apiFixStudentId(oldId, newId) {
  try {
    let n = 0;
    for (const s of ["payments", "attendance", "examResults"]) {
      n += S.mapRows(s, o => { if (String(o.studentId === undefined ? '' : o.studentId).trim() === oldId) { o.studentId = newId; return o; } return null; });
    }
    return { success: true, updatedRows: n };
  } catch (err) { return { success: false, error: String(err) }; }
}

// =========================================================================
// DISPATCH (same allowlists as Code.gs doPost)
// =========================================================================
const PUBLIC_ACTIONS = ["apiGetPublicBatches", "apiLoginUser", "apiRegisterUser", "apiCheckApplicationStatus", "apiSendOTP", "apiVerifyOTPAndReset"];
const ADMIN_ACTIONS = ["apiGetUsers", "apiDeleteUser", "apiUpdateUserStatus", "apiAdminResetPasscode", "apiUpdateUserPasscode", "apiSaveBatch", "apiDeleteBatch", "apiSaveLibraryItem", "apiDeleteLibraryItem", "apiDeleteMultipleLibraryItems", "apiShareLibraryItem", "apiUpdateLibrarySequences", "apiUploadFileToDrive", "apiUpdatePaymentStatus", "apiDeleteExamResult", "apiDeleteMultipleExamResults", "apiSaveAnnouncement", "apiSaveSettings", "apiCreateExamSession", "apiEndExamSession", "apiBulkUpdatePaymentStatus", "apiSetStudentExcusedMonths", "apiDeletePayment", "apiGetMissingExams", "apiCheckAdminAlerts", "apiSetNoteExamLink", "apiAuditUpcomingExams", "apiResetAllExamResults"];
const USER_ACTIONS = ["apiGetSettings", "apiGetPayments", "apiGetPaymentProof", "apiGetAttendance", "apiGetExamResults", "apiGetLibraryItemDetails", "apiChangePasscode", "apiLogoutUser", "apiSaveUser", "apiJoinExamSession", "apiSubmitExamResult", "apiSubmitPaymentRequest", "apiGetStudentDashboardData", "apiHasSubmitted", "apiCreateNotification", "apiDeleteNotification", "apiGetNotifications", "apiGetMyProfile", "apiGetLibrary", "apiGetBatches", "apiGetExamSessions", "apiGetAnnouncement", "apiGetExamRequestOptions", "apiCreateExamNotification", "apiUpdateExamNotification"];
const ACTIONS_NEEDING_SESSION = ["apiGetSettings", "apiGetPayments", "apiGetPaymentProof", "apiGetAttendance", "apiGetExamResults", "apiGetLibraryItemDetails", "apiChangePasscode", "apiLogoutUser", "apiSaveUser", "apiJoinExamSession", "apiSubmitExamResult", "apiSubmitPaymentRequest", "apiGetStudentDashboardData", "apiUpdatePaymentStatus", "apiBulkUpdatePaymentStatus", "apiSetStudentExcusedMonths", "apiDeletePayment", "apiHasSubmitted", "apiCreateNotification", "apiDeleteNotification", "apiGetNotifications", "apiGetMyProfile", "apiGetExamRequestOptions", "apiCreateExamNotification", "apiUpdateExamNotification", "apiCheckAdminAlerts", "apiSetNoteExamLink", "apiAuditUpcomingExams", "apiResetAllExamResults"];
const READ_ONLY = new Set(["apiGetUsers", "apiGetBatches", "apiGetLibrary", "apiGetLibraryItemDetails", "apiGetPayments", "apiGetPaymentProof", "apiGetNotifications", "apiGetMyProfile", "apiGetExamSessions", "apiGetStudentDashboardData", "apiGetExamResults", "apiHasSubmitted", "apiGetAttendance", "apiGetAnnouncement", "apiGetSettings", "apiCheckApplicationStatus", "apiGetExamRequestOptions", "apiGetPublicBatches", "apiGetMissingExams", "apiAuditUpcomingExams"]);

const FUNCS = {
  apiLoginUser, apiRegisterUser, apiCheckApplicationStatus, apiSendOTP, apiVerifyOTPAndReset,
  apiGetUsers, apiDeleteUser, apiUpdateUserStatus, apiAdminResetPasscode, apiUpdateUserPasscode,
  apiSaveBatch, apiDeleteBatch, apiSaveLibraryItem, apiDeleteLibraryItem, apiDeleteMultipleLibraryItems,
  apiShareLibraryItem, apiUpdateLibrarySequences, apiUploadFileToDrive, apiUpdatePaymentStatus,
  apiDeleteExamResult, apiDeleteMultipleExamResults, apiSaveAnnouncement, apiSaveSettings,
  apiCreateExamSession, apiEndExamSession, apiBulkUpdatePaymentStatus, apiSetStudentExcusedMonths, apiDeletePayment,
  apiGetSettings, apiGetPayments, apiGetPaymentProof, apiGetAttendance, apiGetExamResults, apiGetLibraryItemDetails,
  apiChangePasscode, apiLogoutUser, apiSaveUser, apiJoinExamSession, apiSubmitExamResult, apiSubmitPaymentRequest,
  apiGetStudentDashboardData, apiHasSubmitted, apiCreateNotification, apiDeleteNotification, apiGetNotifications,
  apiGetMyProfile, apiGetLibrary, apiGetBatches, apiGetExamSessions, apiGetAnnouncement,
  apiGetExamRequestOptions, apiCreateExamNotification, apiUpdateExamNotification, apiGetPublicBatches, apiGetMissingExams, apiCheckAdminAlerts,
  apiSetNoteExamLink, apiAuditUpcomingExams, apiResetAllExamResults,
  // not allow-listed (same as GAS) but kept for parity
  apiHealStudentIds, apiFixStudentId, apiVerifyGatewayPayment,
};

const NOT_APPROVED_OK = new Set(["apiGetMyProfile", "apiLogoutUser", "apiSaveUser", "apiChangePasscode", "apiGetBatches", "apiGetSettings", "apiGetAnnouncement", "apiCreateNotification", "apiGetNotifications"]);

const CLIENT_SECURITY_TOKEN = process.env.CLIENT_SECURITY_TOKEN || 'MondalCoachingSecureToken2026!';

async function handleRpc(requestData) {
  const action = requestData && requestData.action;
  const args = Array.isArray(requestData && requestData.args) ? requestData.args.slice() : [];
  const token = requestData && requestData.token;
  const func = action && Object.prototype.hasOwnProperty.call(FUNCS, action) ? FUNCS[action] : null;
  if (!func) return { success: false, error: 'Forbidden: action not allowed', code: 404 };

  const isPublic = PUBLIC_ACTIONS.includes(action), isAdmin = ADMIN_ACTIONS.includes(action), isUser = USER_ACTIONS.includes(action);
  if (!isPublic && !isAdmin && !isUser) return { success: false, error: 'Forbidden: action not allowed', code: 403 };

  let session = null;
  if (isPublic) {
    if (token !== CLIENT_SECURITY_TOKEN) {
      session = validateSessionToken(token);
      if (!session) return { success: false, error: 'Unauthorized access: Invalid security token or session', code: 401 };
    }
  } else {
    if (!token || token === CLIENT_SECURITY_TOKEN) return { success: false, error: 'Unauthorized access: Valid session token required. Please login again.', code: 401, forceLogout: true };
    session = validateSessionToken(token);
    if (!session) return { success: false, error: 'Unauthorized access: Invalid or expired session token. Please login again.', code: 401, forceLogout: true };
    if (isAdmin && session.role !== 'admin') return { success: false, error: 'Forbidden: Admin access required', code: 403 };
  }
  // A student who is not yet approved (pending / rejected / incomplete / inactive) can only see his own profile
  if (session && session.role !== 'admin' && !isPublic && !NOT_APPROVED_OK.has(action)) {
    const me = S.findRowById("users", session.userId);
    const st = me ? String(me.obj.status || '').toLowerCase().trim() : '';
    if (st !== 'active') return { success: false, error: 'আপনার account এখনো অনুমোদিত হয়নি। Admin অনুমোদন করলে সব দেখতে পাবেন।', code: 403, notApproved: true };
  }
  if (ACTIONS_NEEDING_SESSION.includes(action)) args.push(session);

  let result;
  if (READ_ONLY.has(action) || action === 'apiUploadFileToDrive' || action === 'apiSendOTP' || action === 'apiResetAllExamResults') {
    result = await func.apply(null, args);
  } else {
    // every write runs inside one SQLite transaction: all-or-nothing
    result = S.tx(() => func.apply(null, args));
  }
  S.audit(action, session && session.userId, !(result && result.success === false));
  if (result && typeof result === 'object' && result.success === false) return result;
  return { success: true, data: result };
}

function invalidateAllCaches() {
  invalidateBatchesCache();
  invalidateLibraryCache();
  invalidateExamSessionsCache();
}

module.exports = {
  handleRpc, purgeExpiredSessions, startExamScheduler, invalidateAllCaches, FUNCS, validateSessionToken,
  apiUpdateExamNotification,
  _internal: {
    hashPasscode, cleanPhone, createSession, resolveBatchSlot, nextClassDate, runExamScheduler, examStartIso,
    checkAndCreateAdminAlerts, examCandidates, auditUpcomingExams: auditUpcomingExamsInternal, seriesNext, seriesOf,
    cleanupExpiredExamNotifications, cleanupBatchNotifications, runWeeklyReset, checkAndRunWeeklyReset,
    invalidateLibraryCache, contentVer, apiUpdateExamNotification, getAllExamsList
  }
};
