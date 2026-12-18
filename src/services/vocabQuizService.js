/**
 * Kiểm tra bài cũ bằng cách gõ (Anh → Việt, Việt → Anh), lưu kết quả từng ngày để xem lại và đánh giá tiến bộ.
 */
const db = require("../config/db");
const vocab = require("./vocabService");
const { glossOf, gradeTyped, lengthHint, promptMeaning, termVariants } = require("./vocabGrade");
const report = require("./vocabReport");

const DIRECTIONS = ["mixed", "en2vi", "vi2en"];
const QUIZ_SIZES = [10, 20, 30, 50];
const DEFAULT_SIZE = 20;
const MAX_QUESTIONS = 50;
const MAX_ANSWER_LENGTH = 300;
const SCOPES = ["due", "deck", "retry", "hard"];

class QuizInputError extends Error {}

let schemaPromise = null;

function ensureSchema() {
  schemaPromise ||= (async () => {
    await db.query(`
      CREATE TABLE IF NOT EXISTS vocab_quiz_sessions (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NOT NULL,
        quiz_day DATE NOT NULL,
        scope VARCHAR(12) NOT NULL DEFAULT 'due',
        scope_label VARCHAR(190) NOT NULL DEFAULT '',
        direction VARCHAR(8) NOT NULL DEFAULT 'mixed',
        status VARCHAR(8) NOT NULL DEFAULT 'open',
        total SMALLINT NOT NULL DEFAULT 0,
        correct SMALLINT NOT NULL DEFAULT 0,
        wrong SMALLINT NOT NULL DEFAULT 0,
        seconds INT NOT NULL DEFAULT 0,
        started_at DATETIME NOT NULL,
        finished_at DATETIME NULL,
        KEY idx_quiz_user (user_id, status, quiz_day)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    await db.query(`
      CREATE TABLE IF NOT EXISTS vocab_quiz_items (
        id INT AUTO_INCREMENT PRIMARY KEY,
        session_id INT NOT NULL,
        seq SMALLINT NOT NULL,
        word_id INT NOT NULL,
        dir VARCHAR(5) NOT NULL,
        term VARCHAR(255) NOT NULL,
        meaning VARCHAR(600) NOT NULL,
        pos VARCHAR(60) NOT NULL DEFAULT '',
        ipa VARCHAR(190) NOT NULL DEFAULT '',
        typed VARCHAR(400) NOT NULL DEFAULT '',
        correct TINYINT(1) NULL,
        note VARCHAR(12) NOT NULL DEFAULT '',
        KEY idx_quiz_item_session (session_id, seq),
        KEY idx_quiz_item_word (word_id),
        CONSTRAINT fk_quiz_item_session FOREIGN KEY (session_id) REFERENCES vocab_quiz_sessions(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
  })().catch((error) => {
    schemaPromise = null;
    throw error;
  });
  return schemaPromise;
}

const shuffle = (list) => {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
};

const IPA_OF = `COALESCE(NULLIF(w.ipa, ''), (SELECT x.ipa FROM vocab_words x WHERE x.dup_of = w.id AND x.ipa <> '' ORDER BY x.id LIMIT 1), '')`;
const quizWord = (row) => ({ id: Number(row.id), term: row.term, meaning: row.meaning, pos: row.pos || "", ipa: row.ipa || "" });

/* ---------- Từ đến hạn kiểm tra ---------- */

// Từ đến hạn: đã học, và hẹn ôn rơi vào hôm nay hoặc trước đó (hẹn tính theo ngày lịch giờ Việt Nam).
async function countDue(userId) {
  const [[row]] = await db.query(
    `SELECT COUNT(*) AS n
       FROM vocab_progress p
       JOIN vocab_words w ON w.id = p.word_id
       JOIN vocab_decks d ON d.id = w.deck_id AND d.is_published = 1
      WHERE p.user_id = ? AND p.due_at <= NOW()`,
    [userId]
  );
  return Number(row.n);
}

async function dueList(userId, limit) {
  const [rows] = await db.query(
    `SELECT w.id, w.term, w.meaning, w.pos, ${IPA_OF} AS ipa
       FROM vocab_progress p
       JOIN vocab_words w ON w.id = p.word_id
       JOIN vocab_decks d ON d.id = w.deck_id AND d.is_published = 1
      WHERE p.user_id = ? AND p.due_at <= NOW()
      ORDER BY p.due_at, p.wrong_count DESC, w.id
      LIMIT ?`,
    [userId, limit]
  );
  return rows.map(quizWord);
}

// Các bài (Day) đã học ít nhất một từ, để chọn kiểm tra lại cả bài.
async function studiedDecks(userId) {
  const [rows] = await db.query(
    `SELECT d.id, d.title, d.group_name AS \`group\`, d.group_rank AS \`rank\`, COUNT(*) AS studied
       FROM vocab_progress p
       JOIN vocab_words w ON w.id = p.word_id AND w.dup_of IS NULL
       JOIN vocab_decks d ON d.id = w.deck_id AND d.is_published = 1
      WHERE p.user_id = ? AND p.due_at IS NOT NULL
      GROUP BY d.id, d.title, d.group_name, d.group_rank`,
    [userId]
  );
  const order = new Intl.Collator("vi", { numeric: true, sensitivity: "base" });
  return rows
    .map((row) => ({ id: row.id, title: row.title, group: row.group, rank: row.rank, studied: Number(row.studied) }))
    .sort((a, b) => a.rank - b.rank || order.compare(a.group, b.group) || order.compare(a.title, b.title));
}

async function pickWords(userId, { scope, deckId, from }, limit) {
  if (scope === "due") return { words: await dueList(userId, limit), label: "Bài cũ đến hạn kiểm tra" };

  if (scope === "hard") {
    const words = await vocab.hardWords(userId, limit);
    return { words: words.map((word) => ({ id: word.id, term: word.term, meaning: word.meaning, pos: word.pos || "", ipa: word.ipa || "" })), label: "Từ hay sai" };
  }

  if (scope === "deck") {
    const [[deck]] = await db.query("SELECT id, title FROM vocab_decks WHERE id = ? AND is_published = 1", [deckId]);
    if (!deck) return { words: [], label: "" };
    const [rows] = await db.query(
      `SELECT w.id, w.term, w.meaning, w.pos, ${IPA_OF} AS ipa
         FROM vocab_progress p
         JOIN vocab_words w ON w.id = p.word_id AND w.dup_of IS NULL
        WHERE p.user_id = ? AND p.due_at IS NOT NULL AND w.deck_id = ?`,
      [userId, deck.id]
    );
    return { words: shuffle(rows.map(quizWord)).slice(0, limit), label: deck.title };
  }

  if (scope === "retry") {
    const [rows] = await db.query(
      `SELECT i.word_id AS id, i.term, i.meaning, i.pos, i.ipa
         FROM vocab_quiz_items i
         JOIN vocab_quiz_sessions s ON s.id = i.session_id
        WHERE s.id = ? AND s.user_id = ? AND s.status = 'done' AND i.correct = 0
        ORDER BY i.seq`,
      [from, userId]
    );
    return { words: rows.map(quizWord).slice(0, limit), label: "Làm lại các từ sai" };
  }
  return { words: [], label: "" };
}

/** Số từ có thể kiểm tra theo từng cách chọn, cho trang chọn bài. */
async function overview(userId) {
  const [due, decks, [[hard]], [[open]]] = await Promise.all([
    countDue(userId),
    studiedDecks(userId),
    db.query(
      `SELECT COUNT(*) AS n FROM vocab_progress p
         JOIN vocab_words w ON w.id = p.word_id AND w.dup_of IS NULL
         JOIN vocab_decks d ON d.id = w.deck_id AND d.is_published = 1
        WHERE p.user_id = ? AND p.due_at IS NOT NULL AND p.wrong_count >= 2 AND p.box < ?`,
      [userId, vocab.MASTERED_BOX]
    ),
    db.query(
      `SELECT id, total FROM vocab_quiz_sessions
        WHERE user_id = ? AND status = 'open' AND started_at > ? ORDER BY id DESC LIMIT 1`,
      [userId, new Date(Date.now() - 12 * 3600 * 1000)]
    ),
  ]);
  return { due, decks, hard: Number(hard.n), open: open ? { id: open.id, total: open.total } : null };
}

/* ---------- Làm bài ---------- */

function cleanOptions(input = {}) {
  const scope = SCOPES.includes(input.scope) ? input.scope : "due";
  const direction = DIRECTIONS.includes(input.direction) ? input.direction : "mixed";
  const asked = Number.parseInt(input.count, 10);
  const count = QUIZ_SIZES.includes(asked) ? asked : DEFAULT_SIZE;
  const deckId = /^\d{1,9}$/.test(String(input.deck ?? "")) ? Number(input.deck) : 0;
  const from = /^\d{1,9}$/.test(String(input.from ?? "")) ? Number(input.from) : 0;
  return { scope, direction, count, deckId, from };
}

function directionsFor(direction, count) {
  if (direction !== "mixed") return new Array(count).fill(direction);
  const half = Math.floor(count / 2);
  return shuffle([...new Array(half).fill("en2vi"), ...new Array(count - half).fill("vi2en")]);
}

async function startSession(userId, input) {
  await ensureSchema();
  const options = cleanOptions(input);
  const { words, label } = await pickWords(userId, options, Math.min(options.count, MAX_QUESTIONS));
  if (!words.length) return null;

  const unique = [...new Map(words.map((word) => [word.id, word])).values()];
  const order = shuffle(unique);
  const dirs = directionsFor(options.direction, order.length);
  const now = new Date();

  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    // Bài làm dở từ hôm kia trở về trước không còn ai quay lại làm, dọn đi cho gọn.
    await connection.query("DELETE FROM vocab_quiz_sessions WHERE user_id = ? AND status = 'open' AND started_at < ?", [userId, new Date(Date.now() - 2 * 86400000)]);
    const [created] = await connection.query(
      `INSERT INTO vocab_quiz_sessions (user_id, quiz_day, scope, scope_label, direction, total, started_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [userId, vocab.vietnamDay(), options.scope, label.slice(0, 190), options.direction, order.length, now]
    );
    await connection.query(
      "INSERT INTO vocab_quiz_items (session_id, seq, word_id, dir, term, meaning, pos, ipa) VALUES ?",
      [order.map((word, index) => [created.insertId, index + 1, word.id, dirs[index], word.term, word.meaning, word.pos.slice(0, 60), word.ipa.slice(0, 190)])]
    );
    await connection.commit();
    return created.insertId;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

const sessionRow = (row) => ({
  id: row.id,
  day: row.day,
  scope: row.scope,
  label: row.scope_label,
  direction: row.direction,
  status: row.status,
  total: Number(row.total),
  correct: Number(row.correct),
  wrong: Number(row.wrong),
  seconds: Number(row.seconds),
  startedAt: row.started_at,
  finishedAt: row.finished_at,
});

const SESSION_COLUMNS = "id, DATE_FORMAT(quiz_day, '%Y-%m-%d') AS day, scope, scope_label, direction, status, total, correct, wrong, seconds, started_at, finished_at";

// Câu hỏi gửi cho trình duyệt: chỉ có đề, không có đáp án.
function toQuestion(item) {
  const word = { term: item.term, meaning: item.meaning };
  if (item.dir === "vi2en") {
    return { id: item.id, n: item.seq, dir: "vi2en", prompt: promptMeaning(word), sub: item.pos, hint: lengthHint(item.term) };
  }
  return { id: item.id, n: item.seq, dir: "en2vi", prompt: item.term, sub: [item.pos, item.ipa].filter(Boolean).join(" · "), hint: "" };
}

async function getSession(userId, id) {
  await ensureSchema();
  const [[row]] = await db.query(`SELECT ${SESSION_COLUMNS} FROM vocab_quiz_sessions WHERE id = ? AND user_id = ?`, [id, userId]);
  if (!row) return null;
  const session = sessionRow(row);
  const [items] = await db.query(
    "SELECT id, seq, word_id AS wordId, dir, term, meaning, pos, ipa, typed, correct, note FROM vocab_quiz_items WHERE session_id = ? ORDER BY seq",
    [id]
  );
  if (session.status === "open") return { session, questions: items.map(toQuestion), items: [] };
  return {
    session,
    questions: [],
    items: items.map((item) => ({
      id: item.id,
      seq: item.seq,
      wordId: item.wordId,
      dir: item.dir,
      term: item.term,
      pos: item.pos,
      ipa: item.ipa,
      gloss: glossOf(item.meaning),
      prompt: item.dir === "vi2en" ? promptMeaning(item) : item.term,
      expected: item.dir === "vi2en" ? termVariants(item.term)[0] : glossOf(item.meaning),
      typed: item.typed,
      correct: Boolean(item.correct),
      note: item.note,
    })),
  };
}

/** Nộp bài: chấm từng câu, lưu kết quả và cập nhật tiến độ ghi nhớ của các từ. */
async function submitSession(userId, id, answers) {
  await ensureSchema();
  const given = new Map();
  for (const answer of Array.isArray(answers) ? answers.slice(0, MAX_QUESTIONS) : []) {
    if (Number.isInteger(answer?.id)) given.set(answer.id, String(answer.text ?? "").normalize("NFC").trim().slice(0, MAX_ANSWER_LENGTH));
  }

  const connection = await db.getConnection();
  let results;
  try {
    await connection.beginTransaction();
    const [[session]] = await connection.query("SELECT id, status, started_at FROM vocab_quiz_sessions WHERE id = ? AND user_id = ? FOR UPDATE", [id, userId]);
    if (!session) {
      await connection.rollback();
      return { found: false };
    }
    if (session.status !== "open") {
      await connection.rollback();
      return { found: true, already: true };
    }
    const [items] = await connection.query("SELECT id, word_id AS wordId, dir, term, meaning FROM vocab_quiz_items WHERE session_id = ? ORDER BY seq", [id]);
    results = items.map((item) => {
      const typed = given.get(item.id) ?? "";
      const verdict = gradeTyped(item.dir, item, typed);
      return { itemId: item.id, wordId: item.wordId, typed, correct: verdict.correct, note: verdict.note };
    });
    for (const result of results) {
      await connection.query("UPDATE vocab_quiz_items SET typed = ?, correct = ?, note = ? WHERE id = ?", [result.typed, result.correct ? 1 : 0, result.note, result.itemId]);
    }
    const correct = results.filter((result) => result.correct).length;
    const finished = new Date();
    const seconds = Math.max(0, Math.min(86400, Math.round((finished - new Date(session.started_at)) / 1000)));
    await connection.query(
      "UPDATE vocab_quiz_sessions SET status = 'done', total = ?, correct = ?, wrong = ?, seconds = ?, finished_at = ? WHERE id = ?",
      [results.length, correct, results.length - correct, seconds, finished, id]
    );
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }

  // Tiến độ ghi nhớ cập nhật theo kết quả bài kiểm tra: đúng thì lâu hơn mới hỏi lại, sai thì hỏi lại sớm.
  const outcome = new Map();
  for (const result of results) outcome.set(result.wordId, result.correct && outcome.get(result.wordId) !== false);
  await vocab.recordResults(userId, outcome);
  return { found: true, already: false };
}

/** "Mình đã đúng": nghĩa tương tự hoặc cách viết khác mà bộ chấm chưa biết. */
async function acceptItem(userId, sessionId, itemId) {
  await ensureSchema();
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [[row]] = await connection.query(
      `SELECT i.id, i.word_id AS wordId, i.correct
         FROM vocab_quiz_items i
         JOIN vocab_quiz_sessions s ON s.id = i.session_id
        WHERE i.id = ? AND s.id = ? AND s.user_id = ? AND s.status = 'done'
        FOR UPDATE`,
      [itemId, sessionId, userId]
    );
    if (!row || row.correct) {
      await connection.rollback();
      return Boolean(row);
    }
    await connection.query("UPDATE vocab_quiz_items SET correct = 1, note = 'accepted' WHERE id = ?", [itemId]);
    await connection.query("UPDATE vocab_quiz_sessions SET correct = correct + 1, wrong = GREATEST(wrong - 1, 0) WHERE id = ?", [sessionId]);
    // Lúc nộp bài từ này đã bị tính sai (hộp 0, hỏi lại ngay): sửa lại thành đúng và hẹn ôn ngày mai.
    await connection.query(
      "UPDATE vocab_progress SET wrong_count = GREATEST(wrong_count - 1, 0), correct_count = correct_count + 1 WHERE user_id = ? AND word_id = COALESCE((SELECT dup_of FROM vocab_words WHERE id = ?), ?)",
      [userId, row.wordId, row.wordId]
    );
    await connection.query(
      `UPDATE vocab_progress SET box = 1, due_at = NOW() + INTERVAL ? SECOND
        WHERE user_id = ? AND word_id = COALESCE((SELECT dup_of FROM vocab_words WHERE id = ?), ?) AND box = 0`,
      [vocab.dueDelaySeconds(1), userId, row.wordId, row.wordId]
    );
    await connection.commit();
    return true;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

/* ---------- Lịch sử và đánh giá ---------- */

async function doneSessions(userId, limit = 400) {
  await ensureSchema();
  const [rows] = await db.query(
    `SELECT ${SESSION_COLUMNS} FROM vocab_quiz_sessions WHERE user_id = ? AND status = 'done' ORDER BY finished_at DESC, id DESC LIMIT ?`,
    [userId, limit]
  );
  return rows.map((row) => {
    const session = sessionRow(row);
    return { ...session, at: session.finishedAt || session.startedAt, pct: report.percent(session.correct, session.total) };
  });
}

async function dailyRows(userId, limit = 120) {
  const [rows] = await db.query(
    "SELECT DATE_FORMAT(study_day, '%Y-%m-%d') AS day, answers, fresh FROM vocab_daily WHERE user_id = ? ORDER BY study_day DESC LIMIT ?",
    [userId, limit]
  );
  return rows.map((row) => ({ day: row.day, answers: Number(row.answers), fresh: Number(row.fresh) }));
}

async function history(userId) {
  const today = vocab.vietnamDay();
  const [sessions, daily, activity, [wordRows], [hardRows]] = await Promise.all([
    doneSessions(userId),
    dailyRows(userId),
    vocab.activityFor(userId),
    db.query(
      `SELECT i.word_id AS wordId, i.correct, s.id AS sid, COALESCE(s.finished_at, s.started_at) AS at
         FROM vocab_quiz_items i JOIN vocab_quiz_sessions s ON s.id = i.session_id
        WHERE s.user_id = ? AND s.status = 'done' AND s.quiz_day >= ? AND i.correct IS NOT NULL
        ORDER BY s.id DESC LIMIT 5000`,
      [userId, report.addDays(today, -90)]
    ),
    db.query(
      `SELECT i.word_id AS wordId, MAX(i.term) AS term, MAX(i.meaning) AS meaning,
              SUM(i.correct = 0) AS wrong, COUNT(*) AS asked
         FROM vocab_quiz_items i JOIN vocab_quiz_sessions s ON s.id = i.session_id
        WHERE s.user_id = ? AND s.status = 'done' AND s.quiz_day >= ? AND i.correct IS NOT NULL
        GROUP BY i.word_id HAVING wrong > 0
        ORDER BY wrong DESC, asked ASC, i.word_id LIMIT 8`,
      [userId, report.addDays(today, -90)]
    ),
  ]);

  const fixed = report.fixedWords(wordRows);
  const evaluation = report.evaluate(sessions, today, { fixed: fixed.length });
  const all = report.sum(sessions);
  return {
    today,
    evaluation,
    days: report.mergeDays(sessions, daily, today),
    trend: report.trend(sessions),
    stats: {
      quizzes: all.count,
      questions: all.total,
      pct: all.pct,
      best: sessions.reduce((best, session) => Math.max(best, session.pct ?? 0), 0),
      streak: activity.streak,
      fixed: fixed.length,
    },
    hardest: hardRows.map((row) => ({ wordId: row.wordId, term: row.term, gloss: glossOf(row.meaning), wrong: Number(row.wrong), asked: Number(row.asked) })),
  };
}

// Bài kiểm tra xong ngay trước bài này, để so điểm "hơn/kém lần trước".
async function previousSession(userId, session) {
  const [[row]] = await db.query(
    `SELECT id, DATE_FORMAT(quiz_day, '%Y-%m-%d') AS day, total, correct FROM vocab_quiz_sessions
      WHERE user_id = ? AND status = 'done' AND id < ? ORDER BY id DESC LIMIT 1`,
    [userId, session.id]
  );
  return row ? { id: row.id, day: row.day, total: Number(row.total), correct: Number(row.correct), pct: report.percent(Number(row.correct), Number(row.total)) } : null;
}

// Số bài kiểm tra đã làm xong hôm nay và bài gần nhất, cho trang "Hôm nay" và nội dung thông báo.
async function quizToday(userId) {
  await ensureSchema();
  const [rows] = await db.query(
    `SELECT ${SESSION_COLUMNS} FROM vocab_quiz_sessions
      WHERE user_id = ? AND status = 'done' ORDER BY finished_at DESC, id DESC LIMIT 5`,
    [userId]
  );
  const sessions = rows.map(sessionRow).map((session) => ({ ...session, pct: report.percent(session.correct, session.total) }));
  const today = vocab.vietnamDay();
  return { doneToday: sessions.filter((session) => session.day === today).length, last: sessions[0] || null };
}

module.exports = {
  DEFAULT_SIZE,
  DIRECTIONS,
  QUIZ_SIZES,
  QuizInputError,
  acceptItem,
  cleanOptions,
  countDue,
  directionsFor,
  ensureSchema,
  getSession,
  history,
  overview,
  previousSession,
  quizToday,
  startSession,
  submitSession,
};
