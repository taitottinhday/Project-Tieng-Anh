/**
 * Giọng đọc mẫu cho từ vựng: nhờ Gemini đọc từ rồi lưu file âm thanh vào cơ sở dữ liệu để lần sau dùng lại.
 * Trình duyệt phát bằng thẻ <audio> nên chạy được cả trên iPhone đang gạt im lặng (giọng speechSynthesis thì không).
 *
 * Key Gemini miễn phí chỉ cho vài lượt mỗi phút cho mỗi model (hiện là 3), nên:
 *  - mỗi model có "giỏ lượt" riêng, hết lượt thì không gọi nữa (khỏi bị Google chặn cả key);
 *  - những từ người học sắp gặp được tạo sẵn dần dần trong nền (hàng đợi), chừa lại lượt cho người đang bấm nghe;
 *  - từ chưa có tiếng thì trình duyệt tạm đọc bằng giọng của máy, lần sau đã có file thật.
 * Chỉ đọc những từ có thật trong bộ từ đã đăng, mỗi người bị giới hạn số lần xin tạo mới,
 * và kho âm thanh có trần dung lượng (xoá bớt file lâu không dùng).
 */
const crypto = require("crypto");
const db = require("../config/db");
const { spokenText } = require("../../public/js/vocab-speech.js");

const DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";
const DEFAULT_MODELS = "gemini-2.5-flash-preview-tts,gemini-3.1-flash-tts-preview";
const DEFAULT_VOICE = "Kore";
const DEFAULT_RPM = 3; // key miễn phí: 3 lượt/phút/model
const ACCENTS = { "en-US": "a standard American English accent", "en-GB": "a standard British English accent" };
const MAX_TERM_LENGTH = 200;
const MAX_SPOKEN_LENGTH = 160;
const REQUEST_TIMEOUT_MS = 25000;
const MAX_PARALLEL = 3;
const NEW_CLIPS_PER_WINDOW = 40; // mỗi người, mỗi 5 phút (lấy lại từ kho thì không tính)
const WINDOW_MS = 5 * 60 * 1000;
const DEFAULT_MAX_CACHE_BYTES = 60 * 1024 * 1024;
const SAMPLE_RATE = 24000;
const QUEUE_LIMIT = 300;
const PUMP_EVERY_MS = 5000;
const BACKGROUND_RESERVE = 1; // nền chỉ dùng lượt khi còn dư ít nhất 1 lượt cho người đang bấm nghe
const GIVE_UP_AFTER = 2;

class AudioError extends Error {
  constructor(message, status = 502, retryMs = 0) {
    super(message);
    this.status = status;
    this.retryMs = retryMs;
  }
}

const list = (value) => String(value || "").split(",").map((item) => item.trim()).filter(Boolean);

function config() {
  const models = list(process.env.GEMINI_TTS_MODEL);
  const limit = Number(process.env.VOCAB_TTS_MAX_MB);
  const rpm = Number(process.env.GEMINI_TTS_RPM);
  return {
    key: String(process.env.GEMINI_API_KEY || "").trim(),
    baseUrl: String(process.env.GEMINI_API_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, ""),
    models: models.length ? models : list(DEFAULT_MODELS),
    voice: String(process.env.GEMINI_TTS_VOICE || DEFAULT_VOICE).trim() || DEFAULT_VOICE,
    rpm: rpm > 0 ? rpm : DEFAULT_RPM,
    maxBytes: limit > 0 ? Math.floor(limit * 1024 * 1024) : DEFAULT_MAX_CACHE_BYTES,
    off: String(process.env.VOCAB_TTS || "").toLowerCase() === "off",
  };
}

const isEnabled = () => {
  const cfg = config();
  return Boolean(cfg.key) && !cfg.off;
};

let schemaPromise = null;
function ensureSchema() {
  schemaPromise ||= db.query(`
    CREATE TABLE IF NOT EXISTS vocab_audio (
      id CHAR(64) NOT NULL PRIMARY KEY,
      accent VARCHAR(8) NOT NULL,
      spoken VARCHAR(200) NOT NULL,
      mime VARCHAR(40) NOT NULL,
      bytes INT UNSIGNED NOT NULL,
      data MEDIUMBLOB NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      last_used_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      KEY idx_vocab_audio_used (last_used_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `).catch((error) => {
    schemaPromise = null;
    throw error;
  });
  return schemaPromise;
}

/* ---------- Âm thanh: PCM → WAV, cắt khoảng lặng ---------- */

function wavFromPcm(pcm, rate = SAMPLE_RATE) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

// Gemini để khoảng lặng ~0.3 giây ở đầu: cắt bớt để bấm là nghe ngay, chừa lại một chút cho tự nhiên.
function trimSilence(pcm, rate = SAMPLE_RATE) {
  const samples = Math.floor(pcm.length / 2);
  const threshold = 500;
  let first = 0;
  while (first < samples && Math.abs(pcm.readInt16LE(first * 2)) < threshold) first += 1;
  if (first >= samples) return pcm; // toàn khoảng lặng: để nguyên, đừng cắt thành rỗng
  let last = samples - 1;
  while (last > first && Math.abs(pcm.readInt16LE(last * 2)) < threshold) last -= 1;
  const head = Math.floor(rate * 0.06);
  const tail = Math.floor(rate * 0.15);
  const from = Math.max(0, first - head);
  const to = Math.min(samples, last + 1 + tail);
  return pcm.subarray(from * 2, to * 2);
}

function audioFromResponse(data) {
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const part = parts.find((item) => item?.inlineData?.data);
  if (!part) return null;
  const raw = Buffer.from(part.inlineData.data, "base64");
  const mime = String(part.inlineData.mimeType || "");
  if (!raw.length) return null;
  if (/wav/i.test(mime) || raw.subarray(0, 4).toString("latin1") === "RIFF") return raw; // đã là file WAV hoàn chỉnh
  const rate = Number((/rate=(\d+)/i.exec(mime) || [])[1]) || SAMPLE_RATE;
  return wavFromPcm(trimSilence(raw, rate), rate);
}

/* ---------- Giỏ lượt gọi Gemini cho từng model ---------- */

const buckets = new Map(); // model -> { tokens, at, until }

function takeToken(cfg, { reserve = 0, skip } = {}) {
  const now = Date.now();
  let best = null;
  for (const model of cfg.models) {
    if (skip && skip.has(model)) continue;
    let bucket = buckets.get(model);
    if (!bucket) {
      bucket = { tokens: cfg.rpm, at: now, until: 0 };
      buckets.set(model, bucket);
    }
    bucket.tokens = Math.min(cfg.rpm, bucket.tokens + ((now - bucket.at) * cfg.rpm) / 60000);
    bucket.at = now;
    if (now < bucket.until || bucket.tokens < 1 + reserve) continue;
    if (!best || bucket.tokens > best.bucket.tokens) best = { model, bucket };
  }
  if (!best) return null;
  best.bucket.tokens -= 1;
  return best.model;
}

// Google báo "đợi N giây" thì model đó nghỉ đúng chừng ấy, khỏi gọi tiếp làm dài thêm thời gian bị chặn.
function blockModel(model, ms) {
  const bucket = buckets.get(model);
  if (!bucket) return;
  bucket.tokens = 0;
  bucket.until = Date.now() + Math.min(Math.max(ms || 30000, 5000), 120000);
}

const retryDelayMs = (data) => {
  const details = Array.isArray(data?.error?.details) ? data.error.details : [];
  const info = details.find((item) => item && typeof item.retryDelay === "string");
  const seconds = info ? parseFloat(info.retryDelay) : NaN;
  return Number.isFinite(seconds) ? Math.ceil(seconds * 1000) : 0;
};

/* ---------- Gọi Gemini ---------- */

let running = 0;
const waiting = [];
async function withSlot(job) {
  if (running >= MAX_PARALLEL) await new Promise((resolve) => waiting.push(resolve));
  running += 1;
  try {
    return await job();
  } finally {
    running -= 1;
    const next = waiting.shift();
    if (next) next();
  }
}

async function callModel(cfg, model, prompt) {
  let response;
  try {
    response = await fetch(`${cfg.baseUrl}/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": cfg.key },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: cfg.voice } } },
        },
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    console.error(`[vocab-audio] ${model} không phản hồi: ${error.name} ${error.cause?.code || ""}`);
    throw new AudioError("Máy đọc mẫu đang chậm.", 504);
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    console.error(`[vocab-audio] ${model} trả về ${response.status}: ${String(data?.error?.message || "").slice(0, 120)}`);
    throw new AudioError("Máy đọc mẫu chưa dùng được.", response.status === 429 ? 429 : 502, retryDelayMs(data));
  }
  const audio = audioFromResponse(data);
  if (!audio) {
    console.error(`[vocab-audio] ${model} không trả về âm thanh (${data?.candidates?.[0]?.finishReason || "không rõ lý do"})`);
    throw new AudioError("Máy đọc mẫu không trả về âm thanh.");
  }
  return audio;
}

async function synthesize(spoken, accent, { reserve = 0 } = {}) {
  const cfg = config();
  const prompt = `Say clearly, in ${ACCENTS[accent]}: ${spoken}`;
  const skip = new Set();
  let lastError = null;
  for (let attempt = 0; attempt < cfg.models.length + 1; attempt += 1) {
    const model = takeToken(cfg, { reserve, skip });
    if (!model) break;
    try {
      return await withSlot(() => callModel(cfg, model, prompt));
    } catch (error) {
      if (!(error instanceof AudioError)) throw error;
      lastError = error;
      if (error.status === 429) {
        blockModel(model, error.retryMs);
        skip.add(model);
      }
    }
  }
  throw lastError || new AudioError("Máy đọc mẫu đang bận, lát nữa nghe được nhé.", 429);
}

/* ---------- Kho âm thanh ---------- */

const keyOf = (accent, spoken) => crypto.createHash("sha256").update(`${accent}\n${spoken.toLowerCase()}`).digest("hex");

async function trimStore(maxBytes) {
  const [[{ total }]] = await db.query("SELECT COALESCE(SUM(bytes), 0) AS total FROM vocab_audio");
  let over = Number(total) - maxBytes;
  if (over <= 0) return 0;
  const [rows] = await db.query("SELECT id, bytes FROM vocab_audio ORDER BY last_used_at ASC, created_at ASC LIMIT 500");
  const doomed = [];
  for (const row of rows) {
    if (over <= 0) break;
    doomed.push(row.id);
    over -= row.bytes;
  }
  if (doomed.length) await db.query("DELETE FROM vocab_audio WHERE id IN (?)", [doomed]);
  return doomed.length;
}

const inflight = new Map();
const recent = new Map(); // userId -> các lần xin tạo mới gần đây

function takeAllowance(userId) {
  const now = Date.now();
  const stamps = (recent.get(userId) || []).filter((at) => now - at < WINDOW_MS);
  if (stamps.length >= NEW_CLIPS_PER_WINDOW) {
    recent.set(userId, stamps);
    return false;
  }
  stamps.push(now);
  recent.set(userId, stamps);
  if (recent.size > 2000) for (const [id, times] of recent) if (!times.some((at) => now - at < WINDOW_MS)) recent.delete(id);
  return true;
}

// Từ có thật trong một bộ từ đã đăng thì mới được đọc.
async function isKnownTerm(term) {
  const [rows] = await db.query(
    `SELECT 1 FROM vocab_words w JOIN vocab_decks d ON d.id = w.deck_id AND d.is_published = 1 WHERE w.term = ? LIMIT 1`,
    [term]
  );
  return rows.length > 0;
}

// Chuẩn hoá một từ thành thứ cần đọc; trả null nếu không có phần tiếng Anh nào để đọc.
function describe(rawTerm, rawAccent) {
  const term = String(rawTerm || "").normalize("NFC").trim();
  const accent = Object.prototype.hasOwnProperty.call(ACCENTS, rawAccent) ? rawAccent : "en-US";
  if (!term || term.length > MAX_TERM_LENGTH) return { error: "Từ không hợp lệ." };
  const spoken = spokenText(term).trim();
  if (!spoken || spoken.length > MAX_SPOKEN_LENGTH || !/[a-z]/i.test(spoken)) return { error: "Từ này không có phần tiếng Anh để đọc." };
  return { term, accent, spoken, id: keyOf(accent, spoken) };
}

async function stored(id) {
  const [found] = await db.query("SELECT mime, data FROM vocab_audio WHERE id = ?", [id]);
  if (!found[0]) return null;
  db.query("UPDATE vocab_audio SET last_used_at = NOW() WHERE id = ? AND last_used_at < NOW() - INTERVAL 1 DAY", [id]).catch(() => {});
  return { mime: found[0].mime, data: found[0].data };
}

// Tạo và lưu một clip (gộp các yêu cầu trùng nhau thành một lần gọi).
function generate(item, options) {
  let job = inflight.get(item.id);
  if (!job) {
    job = (async () => {
      const data = await synthesize(item.spoken, item.accent, options);
      await db.query(
        `INSERT INTO vocab_audio (id, accent, spoken, mime, bytes, data) VALUES (?, ?, ?, 'audio/wav', ?, ?)
         ON DUPLICATE KEY UPDATE last_used_at = NOW()`,
        [item.id, item.accent, item.spoken.slice(0, 200), data.length, data]
      );
      trimStore(config().maxBytes).catch((error) => console.error("[vocab-audio] dọn kho lỗi:", error.message));
      return { mime: "audio/wav", data };
    })().finally(() => inflight.delete(item.id));
    inflight.set(item.id, job);
  }
  return job;
}

/* ---------- Hàng đợi tạo sẵn trong nền ---------- */

const queue = []; // { id, term, accent, spoken, fails }
const queued = new Set();
let pumpTimer = null;
let pumping = false;

function startPump() {
  if (pumpTimer) return;
  pumpTimer = setInterval(() => { pump().catch((error) => console.error("[vocab-audio] hàng đợi lỗi:", error.message)); }, PUMP_EVERY_MS);
  pumpTimer.unref();
}

function enqueueItems(items, { front = false } = {}) {
  const fresh = items.filter((item) => !queued.has(item.id) && !inflight.has(item.id));
  for (const item of front ? fresh.reverse() : fresh) {
    if (queue.length >= QUEUE_LIMIT) break;
    queued.add(item.id);
    if (front) queue.unshift({ ...item, fails: 0 });
    else queue.push({ ...item, fails: 0 });
  }
  if (queue.length) startPump();
  return fresh.length;
}

/** Xếp hàng tạo sẵn giọng đọc cho các từ (những từ đã có file thì bỏ qua). Không chờ, không ném lỗi. */
async function warm(terms, accent = "en-US", options = {}) {
  try {
    if (!isEnabled()) return 0;
    await ensureSchema();
    const seen = new Set();
    const items = [];
    for (const term of terms || []) {
      const item = describe(term, accent);
      if (item.error || seen.has(item.id)) continue;
      seen.add(item.id);
      items.push(item);
      if (items.length >= 80) break;
    }
    if (!items.length) return 0;
    const [have] = await db.query("SELECT id FROM vocab_audio WHERE id IN (?)", [items.map((item) => item.id)]);
    const known = new Set(have.map((row) => row.id));
    return enqueueItems(items.filter((item) => !known.has(item.id)), options);
  } catch (error) {
    console.error("[vocab-audio] xếp hàng lỗi:", error.message);
    return 0;
  }
}

async function pump() {
  if (pumping || !queue.length) return;
  if (!isEnabled()) { queue.length = 0; queued.clear(); return; }
  pumping = true;
  try {
    const item = queue[0];
    try {
      await generate(item, { reserve: BACKGROUND_RESERVE });
    } catch (error) {
      if (!(error instanceof AudioError)) throw error;
      if (error.status === 429) return; // chưa có lượt: giữ nguyên hàng, lần sau thử lại
      item.fails += 1;
      if (item.fails < GIVE_UP_AFTER) return;
    }
    queue.shift();
    queued.delete(item.id);
  } finally {
    pumping = false;
  }
}

/* ---------- Dùng cho đường dẫn /vocab/api/tts ---------- */

/**
 * Trả { mime, data } nếu đã có file; hoặc null nếu mới chỉ xếp hàng (prefetch, chưa có lượt gọi).
 * Ném AudioError với status 400/404/429/503/50x khi không đọc được.
 */
async function clipFor(userId, rawTerm, rawAccent, { prefetch = false } = {}) {
  const cfg = config();
  if (!cfg.key || cfg.off) throw new AudioError("Giọng đọc mẫu chưa được bật.", 503);
  const item = describe(rawTerm, rawAccent);
  if (item.error) throw new AudioError(item.error, 400);
  if (!(await isKnownTerm(item.term))) throw new AudioError("Không tìm thấy từ này.", 404);

  await ensureSchema();
  const found = await stored(item.id);
  if (found) return found;

  if (prefetch) {
    enqueueItems([item]);
    return null;
  }
  if (!inflight.has(item.id) && !takeAllowance(userId)) throw new AudioError("Bạn đang xin quá nhiều từ mới cùng lúc, đợi vài phút nhé.", 429);
  try {
    return await generate(item);
  } catch (error) {
    if (error instanceof AudioError && error.status === 429) enqueueItems([item], { front: true }); // hết lượt: để nền làm, lần sau có sẵn
    throw error;
  }
}

function queueSize() {
  return queue.length;
}

// Chỉ dùng trong kiểm thử: xoá giỏ lượt, hàng đợi và bộ đếm để mỗi bài thử bắt đầu sạch.
function resetState() {
  buckets.clear();
  queue.length = 0;
  queued.clear();
  recent.clear();
}

module.exports = {
  AudioError, isEnabled, ensureSchema, clipFor, warm, pump, queueSize, resetState,
  wavFromPcm, trimSilence, audioFromResponse, trimStore, config,
};
