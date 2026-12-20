const express = require("express");
const ensureSchemaReady = require("../middleware/ensureSchemaReady");
const renderWithLayout = require("../utils/renderHelper");
const { isLoggedIn, refreshSessionUser, redirectToRoleLogin } = require("./auth");
const vocab = require("../services/vocabService");

const router = express.Router();
const wrap = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
const url = (res, suffix = "") => `${res.locals.baseUrl || ""}/vocab${suffix}`;
const isStaff = (user) => Boolean(user && (user.role === "admin" || user.role === "teacher"));
const userIdOf = (req) => Number(req.session.user.id);
const idOf = (value) => (/^\d{1,9}$/.test(String(value)) ? Number(value) : 0);

router.use(ensureSchemaReady);
router.use(wrap(async (req, res, next) => {
  await vocab.ensureSchema();
  next();
}));
router.use(isLoggedIn);
// Trang Hôm nay, kiểm tra bài cũ, lịch sử học và nhắc học bằng thông báo.
router.use(require("./vocabReview"));

async function requireStaff(req, res, next) {
  try {
    const user = await refreshSessionUser(req);
    if (!user) return redirectToRoleLogin(req, res, "teacher");
    if (!isStaff(user)) return res.status(403).send("Chỉ giáo viên hoặc quản trị viên mới xem được trang này.");
    return next();
  } catch (error) {
    return next(error);
  }
}

// Từ mới lấy ở nhóm nào: đi hết nhóm trước rồi mới sang nhóm sau, theo thứ tự nhóm giáo viên sắp (ví dụ Tập Sự của cô Phạm Linh trước, rồi mới tới TOEIC A).
function planFor(decks) {
  const groups = new Map();
  for (const deck of decks) {
    const group = groups.get(deck.group) || { name: deck.group, total: 0, studied: 0 };
    group.total += deck.total;
    group.studied += deck.studied;
    groups.set(deck.group, group);
  }
  const open = [...groups.values()].filter((group) => group.studied < group.total);
  const pick = open[0] || null;
  const left = (group) => group.total - group.studied;
  return {
    group: pick ? pick.name : null,
    label: pick ? pick.name || "Bộ từ khác" : "",
    next: pick ? Math.min(vocab.NEW_PER_SESSION, left(pick)) : 0,
    remaining: pick ? left(pick) : 0,
    byGroup: Object.fromEntries(open.map((group) => [group.name, left(group)])),
  };
}

router.get("/", wrap(async (req, res) => {
  const userId = userIdOf(req);
  const [decks, summary] = await Promise.all([vocab.listDecks(userId), vocab.summaryFor(userId)]);
  renderWithLayout(res, "vocab-hub", {
    title: "Ôn từ vựng",
    decks,
    summary,
    plan: planFor(decks),
    staff: isStaff(req.session.user),
  });
}));

router.get("/new", wrap(async (req, res) => {
  const group = typeof req.query.group === "string" ? req.query.group : null;
  const { words } = await vocab.newWords(userIdOf(req), group);
  if (!words.length) return res.redirect(url(res));
  return renderWithLayout(res, "vocab-study", {
    title: "Từ mới hôm nay - Từ vựng",
    heading: "Từ mới hôm nay",
    eyebrow: group || "Các từ kế tiếp bạn chưa học",
    deckKey: `new-${group ?? "all"}`,
    startMode: "cards",
    next: { href: url(res, "/today/more"), text: "Học tiếp các từ kế tiếp" },
    words,
  });
}));

router.get("/hard", wrap(async (req, res) => {
  const words = await vocab.hardWords(userIdOf(req));
  if (!words.length) return res.redirect(url(res));
  return renderWithLayout(res, "vocab-study", {
    title: "Từ hay sai - Từ vựng",
    heading: "Từ hay sai",
    eyebrow: "Những từ bạn làm sai nhiều lần",
    deckKey: "hard",
    startMode: "learn",
    words,
  });
}));

router.get("/api/search", wrap(async (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ ok: true, results: await vocab.searchWords(req.query.q) });
}));

router.get("/decks/:id", wrap(async (req, res) => {
  const deck = idOf(req.params.id) ? await vocab.getDeck(idOf(req.params.id)) : null;
  if (!deck || (!deck.published && !isStaff(req.session.user))) return res.status(404).send("Không tìm thấy bộ từ.");
  const all = await vocab.wordsOfDeck(deck.id, userIdOf(req));
  const repeated = all.filter((word) => word.seenIn);
  const showAll = req.query.all === "1" || repeated.length === all.length;
  // Học xong bài này thì sang bài kế ngay (ưu tiên bài còn từ chưa học), không phải chờ sang ngày khác.
  const order = await vocab.listDecks(userIdOf(req));
  const at = order.findIndex((item) => item.id === deck.id);
  const later = at < 0 ? [] : order.slice(at + 1).filter((item) => item.total > 0);
  const following = later.find((item) => item.studied < item.total) || later[0] || null;
  return renderWithLayout(res, "vocab-study", {
    title: `${deck.title} - Từ vựng`,
    heading: deck.title,
    eyebrow: deck.group || "Từ vựng",
    deckKey: `deck-${deck.id}`,
    startMode: "cards",
    words: showAll ? all : all.filter((word) => !word.seenIn),
    // Từ đang ẩn vẫn dùng làm phương án nhiễu cho câu trắc nghiệm, kẻo bài còn ít từ thì thiếu lựa chọn.
    pool: showAll ? [] : repeated.map(({ id, term, meaning }) => ({ id, term, meaning })),
    repeated: { count: repeated.length, total: all.length, showAll },
    next: following ? { href: url(res, `/decks/${following.id}`), text: `Học tiếp bài kế: ${following.title}` } : null,
  });
}));

router.get("/review", wrap(async (req, res) => {
  const words = await vocab.dueWords(userIdOf(req));
  if (!words.length) return res.redirect(url(res));
  return renderWithLayout(res, "vocab-study", {
    title: "Ôn hôm nay - Từ vựng",
    heading: "Ôn hôm nay",
    eyebrow: "Các từ đã đến hẹn ôn lại",
    deckKey: "review",
    startMode: "learn",
    words,
  });
}));

router.get("/starred", wrap(async (req, res) => {
  const words = await vocab.starredWords(userIdOf(req));
  if (!words.length) return res.redirect(url(res));
  return renderWithLayout(res, "vocab-study", {
    title: "Từ đã gắn sao - Từ vựng",
    heading: "Từ đã gắn sao",
    eyebrow: "Danh sách của riêng bạn",
    deckKey: "starred",
    startMode: "cards",
    words,
  });
}));

router.post("/api/answers", wrap(async (req, res) => {
  const saved = await vocab.recordResults(userIdOf(req), vocab.cleanResults(req.body));
  res.json({ ok: true, saved });
}));

router.post("/api/star", wrap(async (req, res) => {
  const wordId = req.body?.id;
  if (!Number.isInteger(wordId) || typeof req.body?.starred !== "boolean") {
    return res.status(400).json({ ok: false });
  }
  const ok = await vocab.setStar(userIdOf(req), wordId, req.body.starred);
  return res.status(ok ? 200 : 404).json({ ok });
}));

/* ---------- Giáo viên, quản trị viên ---------- */

router.get("/manage", requireStaff, wrap(async (req, res) => {
  renderWithLayout(res, "vocab-manage", {
    title: "Bộ từ vựng",
    editing: false,
    decks: await vocab.listDecks(userIdOf(req), { includeHidden: true }),
    groupOrder: await vocab.listGroupOrder(),
  });
}));

router.get("/manage/progress", requireStaff, wrap(async (req, res) => {
  renderWithLayout(res, "vocab-progress", {
    title: "Tiến độ từ vựng",
    students: await vocab.studentOverview(),
  });
}));

router.get("/manage/new", requireStaff, wrap(async (req, res) => {
  const decks = await vocab.listDecks(userIdOf(req), { includeHidden: true });
  renderWithLayout(res, "vocab-manage", {
    title: "Thêm bộ từ",
    editing: true,
    deck: null,
    words: [],
    groups: [...new Set(decks.map((deck) => deck.group).filter(Boolean))],
  });
}));

router.get("/manage/:id/edit", requireStaff, wrap(async (req, res) => {
  const deck = idOf(req.params.id) ? await vocab.getDeck(idOf(req.params.id)) : null;
  if (!deck) return res.status(404).send("Không tìm thấy bộ từ.");
  const decks = await vocab.listDecks(userIdOf(req), { includeHidden: true });
  return renderWithLayout(res, "vocab-manage", {
    title: "Sửa bộ từ",
    editing: true,
    deck,
    words: await vocab.wordsForEditing(deck.id),
    groups: [...new Set(decks.map((item) => item.group).filter(Boolean))],
  });
}));

// Lưu thứ tự các nhóm (danh sách tên nhóm từ trên xuống dưới).
router.post("/manage/groups/order", requireStaff, wrap(async (req, res) => {
  try {
    const result = await vocab.reorderGroups(req.body?.order);
    return res.json({ ok: true, ...result });
  } catch (error) {
    if (!(error instanceof vocab.InputError)) throw error;
    return res.status(400).json({ ok: false, message: error.message });
  }
}));

router.post("/manage/preview", requireStaff, (req, res) => {
  res.json({ ok: true, ...vocab.parsePasted(req.body?.text) });
});

const save = wrap(async (req, res) => {
  const deckId = req.params.id ? idOf(req.params.id) : null;
  if (req.params.id && !deckId) return res.status(404).json({ ok: false, message: "Không tìm thấy bộ từ." });
  try {
    const id = await vocab.saveDeck(deckId, vocab.cleanDeckInput(req.body), userIdOf(req));
    return res.json({ ok: true, id, next: url(res, "/manage") });
  } catch (error) {
    if (!(error instanceof vocab.InputError)) throw error;
    return res.status(400).json({ ok: false, message: error.message });
  }
});
router.post("/manage", requireStaff, save);
router.post("/manage/:id", requireStaff, save);

router.post("/manage/:id/delete", requireStaff, wrap(async (req, res) => {
  if (idOf(req.params.id)) await vocab.deleteDeck(idOf(req.params.id));
  res.redirect(url(res, "/manage"));
}));

module.exports = router;
