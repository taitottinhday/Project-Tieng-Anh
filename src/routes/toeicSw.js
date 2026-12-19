const express = require("express");
const multer = require("multer");
const ensureSchemaReady = require("../middleware/ensureSchemaReady");
const renderWithLayout = require("../utils/renderHelper");
const { isLoggedIn, isAdmin, refreshSessionUser, redirectToRoleLogin } = require("./auth");
const sw = require("../services/toeicSwService");
const { buildReview } = require("../services/toeicSwReviewService");
const autoGrade = require("../services/toeicSwAutoGradeService");
const { ETS_PDF, GROUPS, TASKS } = require("../data/sw/catalog");
const lessons = require("../data/sw/lessons");
const sentenceTemplates = require("../data/sw/templates");

const router = express.Router();
const wrap = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
const withGradingFlags = (attempts) => attempts.map((attempt) => {
  const autoGraded = autoGrade.isAutoGraded(attempt);
  return { ...attempt, autoGraded, deletable: attempt.status !== "graded" || autoGraded };
});
const url = (res, suffix = "") => `${res.locals.baseUrl || ""}/toeic-sw${suffix}`;
const isStaff = (user) => Boolean(user && (user.role === "admin" || user.role === "teacher"));
// Lỗi nghiệp vụ (hết giờ, đã thu rồi...) trả về kèm mã để trang làm bài biết xử lý; lỗi khác để Express lo.
const sendConflict = (res, error) => {
  if (error.status !== 409) throw error;
  return res.status(409).json({ ok: false, code: error.code, message: error.message });
};

// Mô tả thời gian của từng phần, hiện ở trang chọn cách làm bài.
const PART_TIMING = {
  "read-aloud": "Chuẩn bị 45 giây · Đọc 45 giây mỗi câu",
  "describe-picture": "Chuẩn bị 45 giây · Nói 30 giây mỗi câu",
  "respond-questions": "Chuẩn bị 3 giây · Nói 15 giây, câu 7 nói 30 giây",
  "respond-information": "Đọc bảng 45 giây · Nói 15 giây, câu 10 nói 30 giây",
  "express-opinion": "Chuẩn bị 45 giây · Nói 60 giây",
  "write-sentence": "8 phút cho cả phần",
  "respond-request": "10 phút mỗi email",
  "opinion-essay": "30 phút · Nên viết từ 300 từ",
};

// Trả file lấy từ MySQL, có hỗ trợ Range để trình duyệt tua được (Safari bắt buộc có).
function sendStored(req, res, file) {
  const size = file.buffer.length;
  res.type(file.mime);
  res.setHeader("Accept-Ranges", "bytes");

  const range = req.headers.range ? req.range(size, { combine: true }) : null;
  if (range === -1) {
    res.setHeader("Content-Range", `bytes */${size}`);
    return res.status(416).end();
  }

  let body = file.buffer;
  if (Array.isArray(range) && range.type === "bytes" && range.length === 1) {
    const { start, end } = range[0];
    res.status(206);
    res.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
    body = file.buffer.subarray(start, end + 1);
  }

  res.setHeader("Content-Length", body.length);
  return res.end(body);
}

router.use(ensureSchemaReady);
router.param("dbId", (req, res, next, value) => (/^\d{1,12}$/.test(String(value)) ? next() : res.status(404).send("Không tìm thấy trang.")));
router.use(wrap(async (req, res, next) => {
  await sw.ensureSchema();
  next();
}));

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

// Nạp bài làm theo :id và kiểm tra quyền (chủ bài; hoặc giáo viên/admin nếu allowStaff).
function loadAttempt({ allowStaff = false, inProgress = false, json = false } = {}) {
  return wrap(async (req, res, next) => {
    const fail = (status, message) => (json ? res.status(status).json({ ok: false, message }) : res.status(status).send(message));
    const user = req.session?.user;
    if (!user?.id) return fail(401, "Phiên đăng nhập đã hết, vui lòng đăng nhập lại.");

    const attempt = await sw.getAttempt(req.params.id);
    const owner = attempt && Number(attempt.user_id) === Number(user.id);
    // Xem bài của người khác thì hỏi lại quyền trong DB: vai trò trong session có thể đã cũ.
    const staff = attempt && !owner && allowStaff && isStaff(await refreshSessionUser(req));
    if (!attempt || (!owner && !staff)) return fail(404, "Không tìm thấy bài làm.");
    if (inProgress && attempt.status !== "in_progress") return fail(409, "Bài này đã được nộp.");

    req.attempt = attempt;
    req.isAttemptOwner = owner;
    return next();
  });
}

router.get("/", wrap(async (req, res) => {
  const tests = await sw.listTests();
  const userId = req.session?.user?.id;
  renderWithLayout(res, "sw-hub", {
    title: "TOEIC Speaking & Writing",
    tests,
    myTests: userId ? sw.testStatusOf(await sw.listUserAttempts(userId)) : {},
    groups: GROUPS,
    lessons,
  });
}));

router.get("/lessons/:slug", wrap(async (req, res) => {
  const group = GROUPS.find((item) => item.slug === req.params.slug);
  if (!group) return res.status(404).send("Không tìm thấy bài học.");

  const tests = (await sw.listTests()).filter(
    (test) => test.questions.some((question) => TASKS[question.type]?.group === group.slug)
  );

  return renderWithLayout(res, "sw-lesson", {
    title: `${group.titleVi} - TOEIC ${group.skill === "speaking" ? "Speaking" : "Writing"}`,
    group,
    groups: GROUPS,
    lesson: lessons[group.slug],
    templates: sentenceTemplates[group.slug] || null,
    tests,
    etsUrl: `${ETS_PDF}#page=${group.etsPage}`,
  });
}));

router.get("/tests/:testId", wrap(async (req, res) => {
  const test = await sw.findTest(req.params.testId);
  if (!test) return res.status(404).send("Không tìm thấy đề.");

  const groups = sw.groupsForTest(test);
  const siblings = (await sw.listTests()).filter(
    (item) => item.skill === test.skill && (item.kind === "practice") === (test.kind === "practice")
  );
  const at = siblings.findIndex((item) => item.id === test.id);
  const userId = req.session?.user?.id;

  return renderWithLayout(res, "sw-test-start", {
    title: test.title,
    test,
    unfinished: userId ? await sw.findUnfinished(userId, test.id) : null,
    minutes: sw.estimateMinutes(test.questions),
    related: at < 0 ? [] : [...siblings.slice(at + 1), ...siblings.slice(0, at)].slice(0, 4),
    selectedGroup: groups.find((group) => group.slug === req.query.group)?.slug || null,
    testGroups: groups.map((group) => {
      const questions = test.questions.filter((question) => TASKS[question.type]?.group === group.slug);
      return {
        ...group,
        count: questions.length,
        minutes: sw.estimateMinutes(questions),
        timing: PART_TIMING[group.slug] || "",
      };
    }),
  });
}));

router.get("/tests/:testId/login", isLoggedIn, (req, res) => {
  const query = req.query.group ? `?group=${encodeURIComponent(req.query.group)}` : "";
  res.redirect(url(res, `/tests/${encodeURIComponent(req.params.testId)}${query}`));
});

router.post("/tests/:testId/start", isLoggedIn, wrap(async (req, res) => {
  const test = await sw.findTest(req.params.testId);
  if (!test) return res.status(404).send("Không tìm thấy đề.");

  // Thi đủ đề luôn lấy mọi phần; chỉ luyện theo phần mới chọn phần và tự đặt giờ.
  const practice = req.body.mode === "practice";
  const selected = practice ? [].concat(req.body.groups || []).map(String) : [];
  let timeLimit = practice ? Number.parseInt(req.body.time_limit, 10) : NaN;
  if (!(timeLimit >= 1 && timeLimit <= 240)) timeLimit = null;

  const attemptId = await sw.createAttempt(req.session.user.id, test, practice ? "practice" : "exam", selected, timeLimit);
  return res.redirect(url(res, `/attempts/${attemptId}/take`));
}));

router.get("/attempts/:id/take", isLoggedIn, loadAttempt(), (req, res) => {
  const { attempt } = req;
  if (attempt.status !== "in_progress") return res.redirect(url(res, `/attempts/${attempt.id}`));

  // app.js chặn micro cho toàn site; riêng phòng thi cần mở cho chính domain này.
  res.setHeader("Permissions-Policy", "camera=(), microphone=(self), geolocation=()");
  res.setHeader("Cache-Control", "no-store");
  return res.render("sw-take", {
    exam: {
      id: attempt.id,
      title: attempt.test_title,
      skill: attempt.skill,
      mode: attempt.mode,
      timeLimit: attempt.time_limit_min || null,
      elapsed: Math.max(0, Number(attempt.elapsed_sec) || 0),
      wav: autoGrade.isEnabled(),
      base: res.locals.baseUrl || "",
      // Mẫu câu chỉ dành cho luyện tập: bài thi không nhận dữ liệu này.
      templates: attempt.mode === "practice"
        ? Object.fromEntries(attempt.questions.map((q) => [q.group.slug, sentenceTemplates[q.group.slug]]))
        : null,
      api: url(res, `/attempts/${attempt.id}`),
      loginUrl: `${res.locals.baseUrl || ""}/login`,
      exitUrl: url(res),
      questions: attempt.questions.map((q) => ({
        no: q.no,
        type: q.type,
        task: q.task,
        group: q.group,
        text: q.text || "",
        prompt: q.prompt || "",
        info: q.info || "",
        words: q.words || "",
        image: q.image ? `${res.locals.baseUrl || ""}${q.image}` : "",
        audio: q.audio ? `${res.locals.baseUrl || ""}${q.audio}` : "",
        source: q.source || null,
        answerText: q.answerText,
        hasAudio: q.hasAudio,
      })),
    },
  });
});

router.put("/attempts/:id/answers/:no", loadAttempt({ inProgress: true, json: true }), wrap(async (req, res) => {
  const question = req.attempt.questions.find((q) => q.no === Number(req.params.no));
  if (!question || req.attempt.skill !== "writing") return res.status(400).json({ ok: false, message: "Câu hỏi không hợp lệ." });

  const text = String(req.body.text || "");
  if (text.length > 30000) return res.status(413).json({ ok: false, message: "Bài viết quá dài." });

  const locked = sw.writingLock(req.attempt, question.no);
  if (locked) return sendConflict(res, locked);

  await sw.saveTextAnswer(req.attempt.id, question.no, text);
  return res.json({ ok: true });
}));

// Bài thi Writing: hỏi phần đang làm và số giây còn lại, hoặc mở phần kế tiếp.
router.post("/attempts/:id/section", loadAttempt({ inProgress: true, json: true }), wrap(async (req, res) => {
  if (req.attempt.mode !== "exam" || req.attempt.skill !== "writing") return res.status(400).json({ ok: false, message: "Bài này không chia giờ theo phần." });

  const key = req.body.key === undefined || req.body.key === null ? null : Number(req.body.key);
  try {
    return res.json({ ok: true, ...(await sw.enterSection(req.attempt.id, key)) });
  } catch (error) {
    return sendConflict(res, error);
  }
}));

const audioUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 1 } }).single("audio");

router.post("/attempts/:id/answers/:no/audio", loadAttempt({ inProgress: true, json: true }), (req, res, next) => {
  audioUpload(req, res, (error) => (error ? res.status(400).json({ ok: false, message: "Không nhận được file thu âm." }) : next()));
}, wrap(async (req, res) => {
  const question = req.attempt.questions.find((q) => q.no === Number(req.params.no));
  if (!question || req.attempt.skill !== "speaking") return res.status(400).json({ ok: false, message: "Câu hỏi không hợp lệ." });

  const mime = String(req.file?.mimetype || "").split(";")[0].trim().toLowerCase();
  if (!req.file?.size || !sw.AUDIO_TYPES[mime] || !sw.looksLikeAudio(req.file.buffer)) return res.status(400).json({ ok: false, message: "File thu âm không hợp lệ." });

  try {
    await sw.saveAudioAnswer(req.attempt, question, req.file.buffer, mime);
  } catch (error) {
    return sendConflict(res, error);
  }
  return res.json({ ok: true });
}));

router.post("/attempts/:id/submit", loadAttempt({ inProgress: true, json: true }), wrap(async (req, res) => {
  await sw.submitAttempt(req.attempt.id);
  // Bài đã nộp xong rồi: chấm tự động có trục trặc thì trang kết quả sẽ cho bấm chấm lại.
  await autoGrade.start(req.attempt).catch((error) => console.error("[sw-autograde] không xếp được bài vào hàng chấm:", error));
  return res.json({ ok: true, redirect: url(res, `/attempts/${req.attempt.id}`) });
}));

router.post("/attempts/:id/autograde", loadAttempt({ allowStaff: true, json: true }), wrap(async (req, res) => {
  if (req.attempt.status !== "submitted") {
    return res.status(409).json({ ok: false, message: req.attempt.status === "graded" ? "Bài này đã có điểm." : "Bài này chưa nộp." });
  }
  const result = await autoGrade.start(req.attempt, { staff: isStaff(req.session.user) });
  return res.status(result.ok ? 200 : 409).json(result);
}));

router.get("/attempts/:id/grading-status", loadAttempt({ allowStaff: true, json: true }), wrap(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const { state } = await autoGrade.describe(req.attempt);
  return res.json({ ok: true, status: req.attempt.status, state });
}));

router.post("/attempts/:id/delete", isLoggedIn, loadAttempt(), wrap(async (req, res) => {
  if (req.attempt.status === "graded" && !autoGrade.isAutoGraded(req.attempt)) return res.status(409).send("Bài giáo viên đã chấm không thể xoá.");
  await sw.deleteAttempt(req.attempt);
  return res.redirect(url(res, "/history"));
}));

router.get("/attempts/:id/audio/:no", isLoggedIn, loadAttempt({ allowStaff: true }), wrap(async (req, res) => {
  const question = req.attempt.questions.find((q) => q.no === Number(req.params.no));
  const file = question?.audioFile ? await sw.readRecording(req.attempt.id, question.audioFile) : null;
  if (!file) return res.status(404).send("Không có bản thu.");

  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  return sendStored(req, res, file);
}));

router.get("/media/:fileId", wrap(async (req, res) => {
  const file = await sw.readMedia(req.params.fileId);
  if (!file) return res.status(404).send("Không tìm thấy file.");

  res.setHeader("Cache-Control", "public, max-age=604800, immutable");
  res.setHeader("X-Content-Type-Options", "nosniff");
  return sendStored(req, res, file);
}));

router.get("/attempts/:id", isLoggedIn, loadAttempt({ allowStaff: true }), wrap(async (req, res) => {
  const { attempt } = req;
  if (attempt.status === "in_progress" && req.isAttemptOwner) return res.redirect(url(res, `/attempts/${attempt.id}/take`));

  // Phần "Luyện nói theo" trong review thu âm ngay tại trình duyệt, nên trang này cũng cần micro.
  if (attempt.skill === "speaking") res.setHeader("Permissions-Policy", "camera=(), microphone=(self), geolocation=()");

  const ai = await autoGrade.describe(attempt);
  return renderWithLayout(res, "sw-result", {
    title: `Bài làm: ${attempt.test_title}`,
    attempt,
    summary: sw.summarizeAttempt(attempt),
    ai,
    review: attempt.status === "in_progress" ? null : buildReview(attempt, { assetBase: res.locals.baseUrl || "", root: url(res), ai }),
    canGrade: isStaff(req.session.user) && attempt.status !== "in_progress",
    isAdminViewer: req.session.user.role === "admin",
    retryCount: req.isAttemptOwner ? sw.retryQuestions(attempt).length : 0,
  });
}));

router.post("/attempts/:id/retry", isLoggedIn, loadAttempt(), wrap(async (req, res) => {
  try {
    return res.redirect(url(res, `/attempts/${await sw.createRetryAttempt(req.attempt)}/take`));
  } catch (error) {
    if (error.code !== "nothing_to_retry") throw error;
    req.flash("error_msg", error.message);
    return res.redirect(url(res, `/attempts/${req.attempt.id}`));
  }
}));

router.get("/history", isLoggedIn, wrap(async (req, res) => {
  const attempts = withGradingFlags(await sw.listUserAttempts(req.session.user.id));
  renderWithLayout(res, "sw-history", {
    title: "Bài Speaking & Writing của tôi",
    mode: "history",
    attempts,
    progress: sw.progressOf(attempts),
  });
}));

router.get("/grading", requireStaff, wrap(async (req, res) => {
  renderWithLayout(res, "sw-history", {
    title: "Chấm Speaking & Writing",
    mode: "grading",
    attempts: withGradingFlags(await sw.listAttemptsForGrading()),
  });
}));

router.post("/grading/:id", requireStaff, loadAttempt({ allowStaff: true }), wrap(async (req, res) => {
  if (req.attempt.status === "in_progress") return res.status(409).send("Học viên chưa nộp bài này.");

  try {
    await sw.gradeAttempt(req.attempt, req.session.user, req.body);
    req.flash("success_msg", "Đã lưu điểm và gửi thông báo cho học viên.");
    return res.redirect(url(res, "/grading"));
  } catch (error) {
    if (!error.userFacing) throw error;
    req.flash("error_msg", error.message);
    return res.redirect(url(res, `/attempts/${req.attempt.id}`));
  }
}));

/* ---------- Admin: tự thêm / sửa đề của trung tâm ---------- */

const IMAGE_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" };
const PROMPT_AUDIO_TYPES = {
  "audio/mpeg": "audio/mpeg", "audio/mp3": "audio/mpeg",
  "audio/mp4": "audio/mp4", "audio/x-m4a": "audio/mp4", "audio/m4a": "audio/mp4",
  "audio/wav": "audio/wav", "audio/x-wav": "audio/wav", "audio/wave": "audio/wav",
  "audio/ogg": "audio/ogg", "audio/webm": "audio/webm",
};
const mediaUpload = multer({
  storage: multer.memoryStorage(),
  fileFilter: (req, file, done) => {
    const allowed = file.fieldname.startsWith("audio_") ? PROMPT_AUDIO_TYPES : IMAGE_TYPES;
    if (allowed[file.mimetype]) return done(null, true);
    return done(Object.assign(new Error(`File "${file.originalname}" không đúng định dạng.`), { userFacing: true }));
  },
  limits: { fileSize: 15 * 1024 * 1024, files: 120 },
}).any();

function parseSubmittedTest(req) {
  const bad = (message) => Object.assign(new Error(message), { userFacing: true });
  const skill = req.body.skill === "writing" ? "writing" : "speaking";
  const title = String(req.body.title || "").trim().slice(0, 255);
  if (!title) throw bad("Vui lòng nhập tên đề.");

  let raw;
  try {
    raw = JSON.parse(req.body.questions || "[]");
  } catch (error) {
    throw bad("Danh sách câu hỏi không hợp lệ.");
  }
  if (!Array.isArray(raw) || !raw.length) throw bad("Đề cần ít nhất 1 câu hỏi.");
  if (raw.length > 60) throw bad("Một đề tối đa 60 câu.");

  const files = new Map((req.files || []).map((file) => [file.fieldname, file]));
  const clean = (value) => String(value || "").trim().slice(0, 20000);
  const seen = new Set();

  const questions = raw.map((item) => {
    const task = TASKS[item.type];
    const no = Number(item.no);
    if (!task || task.skill !== skill) throw bad(`Câu ${item.no}: dạng câu không thuộc kỹ năng đã chọn.`);
    if (!Number.isInteger(no) || no < 1 || seen.has(no)) throw bad("Số thứ tự câu phải là số nguyên dương và không trùng nhau.");
    seen.add(no);

    const upload = files.get(`image_${item.key}`);
    let image = upload ? "" : clean(item.image);
    if (image && !/^\/(toeic-sw\/media\/\d+|sw\/images\/[\w.-]+)$/.test(image)) image = "";
    const hasImage = Boolean(image || upload);

    const audioUpload = task.speak ? files.get(`audio_${item.key}`) : null;
    let audio = task.speak && !audioUpload ? clean(item.audio) : "";
    if (audio && !/^\/toeic-sw\/media\/\d+$/.test(audio)) audio = "";
    const hasQuestion = Boolean(clean(item.prompt) || audio || audioUpload);

    const question = { no, type: item.type, text: clean(item.text), prompt: clean(item.prompt), info: clean(item.info), words: clean(item.words), image, audio };
    if (upload) question.upload = upload;
    if (audioUpload) question.audioUpload = audioUpload;
    if (clean(item.sourceName)) {
      const sourceUrl = clean(item.sourceUrl);
      question.source = { name: clean(item.sourceName), url: /^https?:\/\//i.test(sourceUrl) ? sourceUrl : "" };
    }

    const missing = {
      read_aloud: !question.text && "đoạn văn cần đọc",
      describe_picture: !hasImage && "ảnh",
      respond_short: !hasQuestion && "câu hỏi (chữ hoặc file audio)",
      respond_long: !hasQuestion && "câu hỏi (chữ hoặc file audio)",
      info_short: (!hasQuestion && "câu hỏi (chữ hoặc file audio)") || (!question.info && !hasImage && "thông tin cho sẵn"),
      info_long: (!hasQuestion && "câu hỏi (chữ hoặc file audio)") || (!question.info && !hasImage && "thông tin cho sẵn"),
      opinion: !hasQuestion && "câu hỏi (chữ hoặc file audio)",
      write_sentence: (!hasImage && "ảnh") || (!question.words && "2 từ cho sẵn"),
      email: !question.prompt && "nội dung email",
      essay: !question.prompt && "đề bài",
    }[item.type];
    if (missing) throw bad(`Câu ${no}: thiếu ${missing}.`);
    return question;
  }).sort((a, b) => a.no - b.no);

  return {
    skill,
    title,
    description: String(req.body.description || "").trim().slice(0, 500),
    isPublished: req.body.is_published === "1",
    questions,
  };
}

function renderEditor(res, test) {
  return renderWithLayout(res, "sw-manage", {
    title: test ? "Sửa đề Speaking & Writing" : "Thêm đề Speaking & Writing",
    editing: true,
    test,
    tests: [],
  });
}

router.get("/manage", isLoggedIn, isAdmin, wrap(async (req, res) => {
  renderWithLayout(res, "sw-manage", {
    title: "Quản lý đề Speaking & Writing",
    editing: false,
    test: null,
    tests: await sw.listCustomTests({ publishedOnly: false }),
  });
}));

router.get("/manage/new", isLoggedIn, isAdmin, (req, res) => renderEditor(res, null));

router.get("/manage/:dbId/edit", isLoggedIn, isAdmin, wrap(async (req, res) => {
  const test = await sw.getCustomTest(Number(req.params.dbId));
  if (!test) return res.status(404).send("Không tìm thấy đề.");
  return renderEditor(res, test);
}));

const saveHandler = wrap(async (req, res) => {
  const dbId = req.params.dbId ? Number(req.params.dbId) : null;
  if (dbId && !(await sw.getCustomTest(dbId))) return res.status(404).json({ ok: false, message: "Không tìm thấy đề." });

  let data;
  try {
    data = parseSubmittedTest(req);
  } catch (error) {
    if (!error.userFacing) throw error;
    return res.status(400).json({ ok: false, message: error.message });
  }

  for (const question of data.questions) {
    if (question.upload) question.image = await sw.saveMedia(question.upload.buffer, question.upload.mimetype);
    if (question.audioUpload) question.audio = await sw.saveMedia(question.audioUpload.buffer, PROMPT_AUDIO_TYPES[question.audioUpload.mimetype]);
    delete question.upload;
    delete question.audioUpload;
  }

  await sw.saveCustomTest(dbId, data);
  req.flash("success_msg", "Đã lưu đề.");
  return res.json({ ok: true, redirect: url(res, "/manage") });
});

function withMedia(req, res, next) {
  mediaUpload(req, res, (error) => {
    if (!error) return next();
    return res.status(400).json({ ok: false, message: error.userFacing ? error.message : "Không tải được file lên (tối đa 15MB mỗi file)." });
  });
}

router.post("/manage", isLoggedIn, isAdmin, withMedia, saveHandler);
router.post("/manage/:dbId", isLoggedIn, isAdmin, withMedia, saveHandler);

router.post("/manage/:dbId/delete", isLoggedIn, isAdmin, wrap(async (req, res) => {
  await sw.deleteCustomTest(Number(req.params.dbId));
  req.flash("success_msg", "Đã xoá đề.");
  return res.redirect(url(res, "/manage"));
}));

module.exports = router;
