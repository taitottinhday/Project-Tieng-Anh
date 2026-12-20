/**
 * Phần "học đều mỗi ngày" của từ vựng, gắn vào /vocab: trang Hôm nay, kiểm tra bài cũ bằng cách gõ,
 * lịch sử và đánh giá tiến bộ, nhắc học bằng thông báo đẩy (iPhone, Android, máy tính).
 */
const express = require("express");
const renderWithLayout = require("../utils/renderHelper");
const quiz = require("../services/vocabQuizService");
const push = require("../services/pushService");
const daily = require("../services/vocabDaily");
const vocab = require("../services/vocabService");
const audio = require("../services/vocabAudio");
const { NEW_PER_DAY_CHOICES, describeMission, missionFor } = require("../services/vocabPlan");

const router = express.Router();
const wrap = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
const url = (res, suffix = "") => `${res.locals.baseUrl || ""}/vocab${suffix}`;
const userIdOf = (req) => Number(req.session.user.id);
const idOf = (value) => (/^\d{1,9}$/.test(String(value)) ? Number(value) : 0);
const needJson = (req, res, next) => (req.is("json") ? next() : res.status(415).json({ ok: false, message: "Cần gửi dạng JSON." }));

router.use(wrap(async (req, res, next) => {
  await Promise.all([quiz.ensureSchema(), push.ensureSchema()]);
  next();
}));

/* ---------- Giọng đọc mẫu ---------- */

// Tạo sẵn giọng đọc trong nền cho từ mới hôm nay và ngày mai, để lúc học bấm là nghe ngay (không chờ, không làm trang chậm).
function warmAudio(userId, mission) {
  if (!audio.isEnabled() || !mission || mission.finishedPath) return;
  vocab.newWords(userId, null, Math.min(60, Math.max(0, Number(mission.need) || 0) + 25))
    .then(({ words }) => audio.warm(words.map((word) => word.term)))
    .catch(() => {});
}

// File âm thanh thật cho một từ (trình duyệt phát bằng thẻ audio, chạy cả khi iPhone gạt im lặng).
router.get("/api/tts", wrap(async (req, res) => {
  try {
    const clip = await audio.clipFor(userIdOf(req), req.query.term, req.query.accent, { prefetch: req.query.prefetch === "1" });
    if (!clip) return res.status(202).set("Cache-Control", "no-store").json({ ok: true, pending: true });
    res.set({ "Content-Type": clip.mime, "Content-Length": String(clip.data.length), "Cache-Control": "private, max-age=604800" });
    return res.send(clip.data);
  } catch (error) {
    if (!(error instanceof audio.AudioError)) throw error;
    res.set("Cache-Control", "no-store");
    return res.status(error.status >= 400 && error.status < 600 ? error.status : 502).json({ ok: false, message: error.message });
  }
}));

/* ---------- Hôm nay ---------- */

router.get("/today", wrap(async (req, res) => {
  const snap = await daily.snapshot(userIdOf(req));
  warmAudio(userIdOf(req), snap.mission);
  renderWithLayout(res, "vocab-today", { title: "Hôm nay - Từ vựng", snap });
}));

// Nút "Học tiếp" ở cuối lượt học: mục tiêu mỗi ngày chỉ là gợi ý, học xong vẫn học tiếp được ngay các từ kế theo lộ trình.
// `after`: số từ còn lại của lộ trình sau lượt đang học. Số từ thật được tính lúc bấm, khi các thẻ vừa xem đã được ghi là đã học.
function continueLink(res, after, perDay) {
  const count = Math.min(perDay, after);
  return count > 0 ? { href: url(res, `/today/more?count=${count}`), text: `Học tiếp ${count} từ nữa` } : null;
}

// Đúng những từ mới còn thiếu của hôm nay, hiện thành thẻ lật để học ngay trên điện thoại.
router.get("/today/learn", wrap(async (req, res) => {
  const userId = userIdOf(req);
  const snap = await daily.snapshot(userId);
  const { mission } = snap;
  if (mission.finishedPath || mission.need <= 0) return res.redirect(url(res, "/today"));
  const { words } = await vocab.newWords(userId, null, mission.need);
  if (!words.length) return res.redirect(url(res, "/today"));
  audio.warm(words.map((word) => word.term));
  return renderWithLayout(res, "vocab-study", {
    title: "Từ mới hôm nay - Từ vựng",
    heading: `Học ${words.length} từ mới`,
    eyebrow: `Hôm nay · ${mission.items[0].groupLabel}`,
    deckKey: "today",
    startMode: "cards",
    backHref: url(res, "/today"),
    backText: "← Hôm nay",
    next: continueLink(res, snap.path.left - words.length, snap.reminder.newPerDay),
    words,
  });
}));

// Học tiếp ngay sau khi đủ mục tiêu ngày (hoặc muốn học nhiều hơn): lấy các từ kế theo lộ trình, không bị chặn bởi mục tiêu.
router.get("/today/more", wrap(async (req, res) => {
  const userId = userIdOf(req);
  const snap = await daily.snapshot(userId);
  const asked = Number.parseInt(req.query.count, 10);
  const count = Math.max(5, Math.min(60, Number.isFinite(asked) ? asked : snap.reminder.newPerDay));
  const batch = missionFor(snap.path, { target: count, freshToday: 0 });
  if (batch.finishedPath || batch.need <= 0) return res.redirect(url(res, "/today"));
  const { words } = await vocab.newWords(userId, null, batch.need);
  if (!words.length) return res.redirect(url(res, "/today"));
  audio.warm(words.map((word) => word.term));
  return renderWithLayout(res, "vocab-study", {
    title: "Học tiếp từ mới - Từ vựng",
    heading: `Học tiếp ${words.length} từ mới`,
    eyebrow: describeMission(batch),
    deckKey: "more",
    startMode: "cards",
    backHref: url(res, "/today"),
    backText: "← Hôm nay",
    next: continueLink(res, snap.path.left - words.length, snap.reminder.newPerDay),
    words,
  });
}));

/* ---------- Kiểm tra bài cũ ---------- */

router.get("/quiz", wrap(async (req, res) => {
  const userId = userIdOf(req);
  const [info, reminder] = await Promise.all([quiz.overview(userId), push.getReminder(userId)]);
  renderWithLayout(res, "vocab-quiz", {
    title: "Kiểm tra bài cũ - Từ vựng",
    info,
    sizes: quiz.QUIZ_SIZES,
    defaults: quiz.cleanOptions(req.query),
    empty: req.query.empty === "1",
    reminder,
  });
}));

router.post("/quiz/start", wrap(async (req, res) => {
  const id = await quiz.startSession(userIdOf(req), req.body);
  return res.redirect(url(res, id ? `/quiz/${id}` : "/quiz?empty=1"));
}));

router.get("/quiz/:id", wrap(async (req, res) => {
  const userId = userIdOf(req);
  const found = idOf(req.params.id) ? await quiz.getSession(userId, idOf(req.params.id)) : null;
  if (!found) return res.status(404).send("Không tìm thấy bài kiểm tra.");
  if (found.session.status === "open") {
    return renderWithLayout(res, "vocab-quiz-take", { title: "Đang kiểm tra - Từ vựng", session: found.session, questions: found.questions });
  }
  const previous = await quiz.previousSession(userId, found.session);
  return renderWithLayout(res, "vocab-quiz-result", { title: "Kết quả kiểm tra - Từ vựng", session: found.session, items: found.items, previous });
}));

router.post("/quiz/:id/submit", needJson, wrap(async (req, res) => {
  const id = idOf(req.params.id);
  const outcome = id ? await quiz.submitSession(userIdOf(req), id, req.body?.answers) : { found: false };
  if (!outcome.found) return res.status(404).json({ ok: false, message: "Không tìm thấy bài kiểm tra." });
  return res.json({ ok: true, next: url(res, `/quiz/${id}`) });
}));

router.post("/quiz/:id/items/:itemId/accept", needJson, wrap(async (req, res) => {
  const ok = idOf(req.params.id) && idOf(req.params.itemId)
    ? await quiz.acceptItem(userIdOf(req), idOf(req.params.id), idOf(req.params.itemId))
    : false;
  res.status(ok ? 200 : 404).json({ ok });
}));

/* ---------- Lịch sử ---------- */

router.get("/history", wrap(async (req, res) => {
  renderWithLayout(res, "vocab-history", { title: "Lịch sử học - Từ vựng", report: await quiz.history(userIdOf(req)) });
}));

/* ---------- Nhắc học bằng thông báo ---------- */

router.get("/reminders", wrap(async (req, res) => {
  const userId = userIdOf(req);
  const [reminder, devices, key] = await Promise.all([push.getReminder(userId), push.listSubscriptions(userId), push.publicKey()]);
  renderWithLayout(res, "vocab-reminders", {
    title: "Nhắc học hằng ngày - Từ vựng",
    reminder,
    devices: devices.map((device) => push.deviceName(device.userAgent)),
    perDayChoices: NEW_PER_DAY_CHOICES,
    key,
  });
}));

router.post("/reminders", needJson, wrap(async (req, res) => {
  try {
    return res.json({ ok: true, reminder: await push.saveReminder(userIdOf(req), req.body) });
  } catch (error) {
    if (!(error instanceof push.PushInputError)) throw error;
    return res.status(400).json({ ok: false, message: error.message });
  }
}));

router.get("/push/key", wrap(async (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ ok: true, key: await push.publicKey() });
}));

router.post("/push/subscribe", needJson, wrap(async (req, res) => {
  try {
    await push.saveSubscription(userIdOf(req), req.body?.subscription, {
      userAgent: req.get("user-agent") || "",
      replaces: typeof req.body?.replaces === "string" ? req.body.replaces : null,
    });
    return res.json({ ok: true, reminder: await push.getReminder(userIdOf(req)) });
  } catch (error) {
    if (!(error instanceof push.PushInputError)) throw error;
    return res.status(400).json({ ok: false, message: error.message });
  }
}));

router.post("/push/unsubscribe", needJson, wrap(async (req, res) => {
  res.json({ ok: true, removed: await push.removeSubscription(userIdOf(req), req.body?.endpoint) });
}));

// Máy này còn được đăng ký không (người dùng có thể đã xoá ứng dụng hoặc tắt thông báo ở Cài đặt).
router.post("/push/check", needJson, wrap(async (req, res) => {
  const userId = userIdOf(req);
  const [subscribed, devices] = await Promise.all([push.hasSubscription(userId, req.body?.endpoint), push.listSubscriptions(userId)]);
  res.json({ ok: true, subscribed, devices: devices.length });
}));

const lastTest = new Map();
router.post("/push/test", needJson, wrap(async (req, res) => {
  const userId = userIdOf(req);
  if (Date.now() - (lastTest.get(userId) || 0) < 10000) {
    return res.status(429).json({ ok: false, message: "Vừa gửi xong, đợi vài giây rồi thử lại nhé." });
  }
  lastTest.set(userId, Date.now());
  const real = await daily.buildReminder(userId, "daily");
  const message = real
    ? { ...real, title: `Thử thông báo · ${real.title}`, tag: "vocab-test" }
    : { title: "Thử thông báo", body: "Thông báo đã hoạt động. Hôm nay bạn không còn việc gì cần làm.", url: "vocab/today", tag: "vocab-test", badge: 0 };
  const result = await push.sendToUser(userId, message);
  res.status(result.devices ? 200 : 409).json({
    ok: result.sent > 0,
    message: !result.devices
      ? "Chưa có thiết bị nào bật thông báo."
      : result.sent > 0 ? "Đã gửi, vài giây nữa thông báo sẽ hiện lên." : "Gửi chưa được, thiết bị có thể đã tắt thông báo. Hãy bật lại ở trang này.",
    ...result,
  });
}));

module.exports = router;
