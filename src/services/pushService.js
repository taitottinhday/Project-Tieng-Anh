/**
 * Thông báo đẩy (Web Push) cho iPhone, Android và máy tính: lưu thiết bị đã bật thông báo,
 * giữ khoá VAPID, gửi tin, và chạy lịch nhắc học hằng ngày theo giờ Việt Nam.
 */
const crypto = require("crypto");
const webpush = require("web-push");
const db = require("../config/db");
const { DEFAULT_NEW_PER_DAY, NEW_PER_DAY_CHOICES } = require("./vocabPlan");

const VN_TIMEZONE = "Asia/Ho_Chi_Minh";
const MAX_DEVICES_PER_USER = 5;
const DEFAULT_REMINDER_MINUTE = 20 * 60; // 20:00: nhắc học vào buổi tối
const DAILY_CATCHUP_MINUTES = 180; // lỡ giờ (server khởi động lại) vẫn gửi bù trong 3 giờ, quá thì bỏ qua hôm đó
const FOLLOWUP_EARLIEST = 21 * 60;
const FOLLOWUP_LATEST = 23 * 60;
const FOLLOWUP_WINDOW_MINUTES = 120;
const DROP_AFTER_FAILURES = 5;

// Chỉ gửi tới máy chủ thông báo của Apple, Google, Mozilla, Microsoft: địa chỉ do người dùng gửi lên
// không được phép trỏ tới nơi khác, kẻo máy chủ bị lợi dụng gọi vào mạng nội bộ.
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/];

class PushInputError extends Error {}

let schemaPromise = null;

function ensureSchema() {
  schemaPromise ||= (async () => {
    await db.query(`
      CREATE TABLE IF NOT EXISTS app_secrets (
        name VARCHAR(60) NOT NULL PRIMARY KEY,
        value TEXT NOT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    await db.query(`
      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NOT NULL,
        endpoint VARCHAR(1000) NOT NULL,
        endpoint_hash CHAR(64) NOT NULL,
        p256dh VARCHAR(255) NOT NULL,
        auth VARCHAR(255) NOT NULL,
        user_agent VARCHAR(255) NOT NULL DEFAULT '',
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        last_ok_at DATETIME NULL,
        failures INT NOT NULL DEFAULT 0,
        UNIQUE KEY uq_push_endpoint (endpoint_hash),
        KEY idx_push_user (user_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    await db.query(`
      CREATE TABLE IF NOT EXISTS vocab_reminders (
        user_id INT NOT NULL PRIMARY KEY,
        enabled TINYINT(1) NOT NULL DEFAULT 1,
        remind_minute SMALLINT NOT NULL DEFAULT ${DEFAULT_REMINDER_MINUTE},
        followup TINYINT(1) NOT NULL DEFAULT 1,
        new_per_day SMALLINT NOT NULL DEFAULT ${DEFAULT_NEW_PER_DAY},
        last_daily DATE NULL,
        last_followup DATE NULL,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    const [perDay] = await db.query("SHOW COLUMNS FROM vocab_reminders LIKE 'new_per_day'");
    if (!perDay.length) {
      await db.query(`ALTER TABLE vocab_reminders ADD COLUMN new_per_day SMALLINT NOT NULL DEFAULT ${DEFAULT_NEW_PER_DAY} AFTER followup`);
    }
  })().catch((error) => {
    schemaPromise = null;
    throw error;
  });
  return schemaPromise;
}

/* ---------- Giờ Việt Nam ---------- */

// { date: "2026-12-18", minutes: 1140 }: ngày và số phút kể từ 0 giờ, theo giờ Việt Nam.
function vnClock(at = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: VN_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(at).map((part) => [part.type, part.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

const formatMinutes = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

function parseTime(value) {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(value || "").trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/* ---------- Khoá VAPID ---------- */

function vapidSubject() {
  const explicit = process.env.VAPID_SUBJECT;
  if (explicit) return explicit;
  const domain = process.env.RAILWAY_PUBLIC_DOMAIN;
  if (domain) return `https://${domain}`;
  return "mailto:noreply@localhost.localdomain";
}

let vapidPromise = null;

// Khoá lấy từ biến môi trường VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY; không có thì tự tạo một lần và lưu vào database,
// nên triển khai lại không làm mất đăng ký thông báo của học viên.
function getVapid() {
  vapidPromise ||= (async () => {
    const fromEnv = [process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY];
    if (fromEnv[0] || fromEnv[1]) {
      if (!fromEnv[0] || !fromEnv[1]) throw new Error("Cần khai báo cả VAPID_PUBLIC_KEY và VAPID_PRIVATE_KEY.");
      return { subject: vapidSubject(), publicKey: fromEnv[0], privateKey: fromEnv[1] };
    }
    await ensureSchema();
    const read = async () => {
      const [rows] = await db.query("SELECT name, value FROM app_secrets WHERE name IN ('vapid_public', 'vapid_private')");
      const map = Object.fromEntries(rows.map((row) => [row.name, row.value]));
      return map.vapid_public && map.vapid_private ? { publicKey: map.vapid_public, privateKey: map.vapid_private } : null;
    };
    let keys = await read();
    if (!keys) {
      const fresh = webpush.generateVAPIDKeys();
      await db.query("INSERT IGNORE INTO app_secrets (name, value) VALUES ('vapid_public', ?), ('vapid_private', ?)", [fresh.publicKey, fresh.privateKey]);
      keys = await read();
    }
    return { subject: vapidSubject(), ...keys };
  })().catch((error) => {
    vapidPromise = null;
    throw error;
  });
  return vapidPromise;
}

async function publicKey() {
  return (await getVapid()).publicKey;
}

/* ---------- Thiết bị đã bật thông báo ---------- */

const BASE64URL = /^[A-Za-z0-9_-]+$/;

function cleanSubscription(input) {
  const endpoint = String(input?.endpoint || "");
  const p256dh = String(input?.keys?.p256dh || "");
  const auth = String(input?.keys?.auth || "");
  let url;
  try {
    url = new URL(endpoint);
  } catch (error) {
    throw new PushInputError("Địa chỉ nhận thông báo không hợp lệ.");
  }
  const insecureOk = process.env.PUSH_ALLOW_ANY_ENDPOINT === "1"; // chỉ để kiểm thử trên máy
  if (endpoint.length > 1000 || (!insecureOk && (url.protocol !== "https:" || !PUSH_HOSTS.some((host) => host.test(url.hostname))))) {
    throw new PushInputError("Trình duyệt này dùng dịch vụ thông báo mà web chưa hỗ trợ.");
  }
  if (!BASE64URL.test(p256dh) || p256dh.length < 80 || p256dh.length > 100 || !BASE64URL.test(auth) || auth.length < 20 || auth.length > 30) {
    throw new PushInputError("Khoá của thiết bị không hợp lệ.");
  }
  return { endpoint, p256dh, auth };
}

const hashOf = (endpoint) => crypto.createHash("sha256").update(endpoint).digest("hex");

async function saveSubscription(userId, input, { userAgent = "", replaces = null } = {}) {
  await ensureSchema();
  const sub = cleanSubscription(input);
  await db.query(
    `INSERT INTO push_subscriptions (user_id, endpoint, endpoint_hash, p256dh, auth, user_agent)
     VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE user_id = VALUES(user_id), p256dh = VALUES(p256dh), auth = VALUES(auth),
       user_agent = VALUES(user_agent), failures = 0`,
    [userId, sub.endpoint, hashOf(sub.endpoint), sub.p256dh, sub.auth, String(userAgent).slice(0, 255)]
  );
  if (replaces && typeof replaces === "string" && replaces !== sub.endpoint) {
    await db.query("DELETE FROM push_subscriptions WHERE endpoint_hash = ? AND user_id = ?", [hashOf(replaces), userId]);
  }
  // Mỗi người tối đa vài thiết bị: máy cũ nhất bị bỏ khi vượt.
  const [rows] = await db.query("SELECT id FROM push_subscriptions WHERE user_id = ? ORDER BY id DESC", [userId]);
  if (rows.length > MAX_DEVICES_PER_USER) {
    await db.query("DELETE FROM push_subscriptions WHERE id IN (?)", [rows.slice(MAX_DEVICES_PER_USER).map((row) => row.id)]);
  }
  // Bật thông báo lần đầu thì tự bật lịch nhắc 20:00 mỗi ngày. Ghi rõ giờ, không dựa vào giá trị mặc định của bảng (bảng đã tạo từ trước có thể còn mặc định cũ).
  await db.query("INSERT IGNORE INTO vocab_reminders (user_id, remind_minute) VALUES (?, ?)", [userId, DEFAULT_REMINDER_MINUTE]);
  return sub.endpoint;
}

async function removeSubscription(userId, endpoint) {
  await ensureSchema();
  const [result] = await db.query("DELETE FROM push_subscriptions WHERE endpoint_hash = ? AND user_id = ?", [hashOf(String(endpoint || "")), userId]);
  return result.affectedRows > 0;
}

async function listSubscriptions(userId) {
  await ensureSchema();
  const [rows] = await db.query(
    "SELECT id, endpoint, p256dh, auth, user_agent AS userAgent, failures FROM push_subscriptions WHERE user_id = ? ORDER BY id",
    [userId]
  );
  return rows;
}

async function hasSubscription(userId, endpoint) {
  await ensureSchema();
  const [rows] = await db.query("SELECT id FROM push_subscriptions WHERE endpoint_hash = ? AND user_id = ?", [hashOf(String(endpoint || "")), userId]);
  return rows.length > 0;
}

/* ---------- Gửi thông báo ---------- */

// Tên thiết bị rút gọn cho người dùng đọc: "iPhone", "Android", "Máy tính".
function deviceName(userAgent) {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return "iPhone/iPad";
  if (/Android/i.test(userAgent)) return "Android";
  return "Máy tính";
}

async function sendToSubscription(sub, payload, { ttl = 6 * 3600, urgency = "normal", topic } = {}) {
  const vapid = await getVapid();
  return webpush.sendNotification(
    { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
    JSON.stringify(payload),
    { vapidDetails: vapid, TTL: ttl, urgency, topic, timeout: 10000 }
  );
}

// Gửi tới mọi thiết bị của một người. Thiết bị đã gỡ thông báo (404/410) bị xoá khỏi danh sách.
async function sendToUser(userId, payload, options = {}) {
  const subs = await listSubscriptions(userId);
  const result = { devices: subs.length, sent: 0, removed: 0, failed: 0, details: [] };
  for (const sub of subs) {
    try {
      const response = await sendToSubscription(sub, payload, options);
      await db.query("UPDATE push_subscriptions SET last_ok_at = NOW(), failures = 0 WHERE id = ?", [sub.id]);
      result.sent += 1;
      result.details.push({ device: deviceName(sub.userAgent), ok: true, status: response.statusCode });
    } catch (error) {
      const status = Number(error?.statusCode) || 0;
      if (status === 404 || status === 410) {
        await db.query("DELETE FROM push_subscriptions WHERE id = ?", [sub.id]);
        result.removed += 1;
      } else {
        await db.query("UPDATE push_subscriptions SET failures = failures + 1 WHERE id = ?", [sub.id]);
        await db.query("DELETE FROM push_subscriptions WHERE id = ? AND failures >= ?", [sub.id, DROP_AFTER_FAILURES]);
        result.failed += 1;
      }
      result.details.push({ device: deviceName(sub.userAgent), ok: false, status, message: String(error?.body || error?.message || "").slice(0, 160) });
    }
  }
  return result;
}

/* ---------- Cài đặt nhắc học ---------- */

async function getReminder(userId) {
  await ensureSchema();
  const [[row]] = await db.query(
    "SELECT enabled, remind_minute AS minute, followup, new_per_day AS newPerDay FROM vocab_reminders WHERE user_id = ?",
    [userId]
  );
  const minute = row ? Number(row.minute) : DEFAULT_REMINDER_MINUTE;
  return {
    exists: Boolean(row),
    enabled: row ? Boolean(row.enabled) : false,
    time: formatMinutes(minute),
    followupTime: followupMinute(minute) === null ? null : formatMinutes(followupMinute(minute)),
    followup: row ? Boolean(row.followup) : true,
    newPerDay: row ? Number(row.newPerDay) : DEFAULT_NEW_PER_DAY,
  };
}

async function saveReminder(userId, input) {
  await ensureSchema();
  const minute = parseTime(input?.time);
  if (minute === null) throw new PushInputError("Giờ nhắc không hợp lệ.");
  const enabled = input?.enabled !== false ? 1 : 0;
  const followup = input?.followup === false ? 0 : 1;
  const asked = Number.parseInt(input?.newPerDay, 10);
  const newPerDay = NEW_PER_DAY_CHOICES.includes(asked) ? asked : DEFAULT_NEW_PER_DAY;
  await db.query(
    `INSERT INTO vocab_reminders (user_id, enabled, remind_minute, followup, new_per_day) VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE enabled = VALUES(enabled), remind_minute = VALUES(remind_minute), followup = VALUES(followup), new_per_day = VALUES(new_per_day)`,
    [userId, enabled, minute, followup, newPerDay]
  );
  return getReminder(userId);
}

/* ---------- Lịch nhắc hằng ngày ---------- */

const followupMinute = (remindMinute) => {
  const at = Math.max(FOLLOWUP_EARLIEST, remindMinute + 120);
  return at <= FOLLOWUP_LATEST ? at : null;
};

// Việc cần làm ở thời điểm `clock` của một người: gửi nhắc hằng ngày, nhắc lại, hoặc chưa tới giờ.
function dueKind(row, clock) {
  const remind = Number(row.remind_minute);
  if (row.last_daily !== clock.date && clock.minutes >= remind && clock.minutes - remind <= DAILY_CATCHUP_MINUTES) return "daily";
  const again = followupMinute(remind);
  if (row.followup && again !== null && row.last_followup !== clock.date && row.last_daily === clock.date
    && clock.minutes >= again && clock.minutes - again <= FOLLOWUP_WINDOW_MINUTES) return "followup";
  return null;
}

async function runReminders(build, { now = new Date(), log = console } = {}) {
  await ensureSchema();
  const clock = vnClock(now);
  const [rows] = await db.query(
    `SELECT r.user_id, r.remind_minute, r.followup,
            DATE_FORMAT(r.last_daily, '%Y-%m-%d') AS last_daily, DATE_FORMAT(r.last_followup, '%Y-%m-%d') AS last_followup
       FROM vocab_reminders r
       JOIN users u ON u.id = r.user_id
      WHERE r.enabled = 1 AND EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = r.user_id)`
  );

  const summary = { checked: rows.length, sent: 0, skipped: 0, failed: 0 };
  for (const row of rows) {
    const kind = dueKind(row, clock);
    if (!kind) continue;
    const column = kind === "daily" ? "last_daily" : "last_followup";
    const previous = row[column];
    // Giành quyền gửi trước: hai tiến trình chạy chồng nhau (lúc triển khai) cũng chỉ gửi một tin.
    const [claim] = await db.query(
      `UPDATE vocab_reminders SET ${column} = ? WHERE user_id = ? AND (${column} IS NULL OR ${column} < ?)`,
      [clock.date, row.user_id, clock.date]
    );
    if (claim.affectedRows !== 1) continue;

    try {
      const message = await build(row.user_id, kind);
      if (!message) {
        summary.skipped += 1;
        continue;
      }
      const result = await sendToUser(row.user_id, message, { topic: kind === "daily" ? "vocab-daily" : "vocab-again" });
      if (result.sent > 0) {
        summary.sent += 1;
      } else if (result.failed > 0) {
        summary.failed += 1;
        await db.query(`UPDATE vocab_reminders SET ${column} = ? WHERE user_id = ?`, [previous, row.user_id]); // thử lại phút sau
      }
    } catch (error) {
      summary.failed += 1;
      log.error(`[push] Lỗi khi nhắc người dùng ${row.user_id}:`, error);
      await db.query(`UPDATE vocab_reminders SET ${column} = ? WHERE user_id = ?`, [previous, row.user_id]);
    }
  }
  return summary;
}

function startScheduler(build, { intervalMs = 60000, log = console } = {}) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const summary = await runReminders(build, { log });
      if (summary.sent || summary.failed) log.log(`[push] Nhắc học: gửi ${summary.sent}, lỗi ${summary.failed}, bỏ qua ${summary.skipped}.`);
    } catch (error) {
      log.error("[push] Lịch nhắc học bị lỗi:", error);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}

module.exports = {
  PushInputError,
  deviceName,
  dueKind,
  ensureSchema,
  followupMinute,
  formatMinutes,
  getReminder,
  hasSubscription,
  listSubscriptions,
  parseTime,
  publicKey,
  removeSubscription,
  runReminders,
  saveReminder,
  saveSubscription,
  sendToUser,
  startScheduler,
  vnClock,
};
