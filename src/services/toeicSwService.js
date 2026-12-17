const db = require("../models/db");
const { TASKS, GROUPS, STANDARD, builtInTests } = require("../data/sw/catalog");
const { createStudentNotification } = require("./studentNotificationService");

// File do người dùng tải lên nằm trong MySQL (ổ đĩa của Railway bị xoá mỗi lần deploy).
// Cắt nhỏ để mỗi câu INSERT vẫn lọt dưới max_allowed_packet = 1MB của XAMPP.
const CHUNK_SIZE = 256 * 1024;

const AUDIO_TYPES = {
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mp4": "m4a",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
};

let schemaPromise = null;

async function ensureColumn(name, definition) {
  const [rows] = await db.query(
    `SELECT 1 FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sw_attempts' AND COLUMN_NAME = ?`,
    [name]
  );
  if (rows.length) return;
  await db.query(`ALTER TABLE sw_attempts ADD COLUMN ${name} ${definition}`).catch((error) => {
    if (error.code !== "ER_DUP_FIELDNAME") throw error;
  });
}

function conflict(code, message) {
  return Object.assign(new Error(message), { userFacing: true, status: 409, code });
}

function ensureSchema() {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      await db.query(`
        CREATE TABLE IF NOT EXISTS sw_tests (
          id INT AUTO_INCREMENT PRIMARY KEY,
          skill ENUM('speaking','writing') NOT NULL,
          title VARCHAR(255) NOT NULL,
          description VARCHAR(500) NULL,
          questions_json MEDIUMTEXT NOT NULL,
          is_published TINYINT(1) NOT NULL DEFAULT 1,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) DEFAULT CHARSET=utf8mb4
      `);
      await db.query(`
        CREATE TABLE IF NOT EXISTS sw_attempts (
          id INT AUTO_INCREMENT PRIMARY KEY,
          user_id INT NOT NULL,
          test_id VARCHAR(100) NOT NULL,
          test_title VARCHAR(255) NOT NULL,
          skill ENUM('speaking','writing') NOT NULL,
          mode ENUM('exam','practice') NOT NULL DEFAULT 'exam',
          status ENUM('in_progress','submitted','graded') NOT NULL DEFAULT 'in_progress',
          questions_json MEDIUMTEXT NOT NULL,
          overall_feedback TEXT NULL,
          grader_id INT NULL,
          grader_name VARCHAR(150) NULL,
          started_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          submitted_at DATETIME NULL,
          graded_at DATETIME NULL,
          INDEX idx_sw_attempts_user (user_id, started_at),
          INDEX idx_sw_attempts_status (status, submitted_at),
          CONSTRAINT fk_sw_attempts_user FOREIGN KEY (user_id) REFERENCES users(id)
            ON DELETE CASCADE ON UPDATE CASCADE
        ) DEFAULT CHARSET=utf8mb4
      `);
      await db.query(`
        CREATE TABLE IF NOT EXISTS sw_answers (
          id INT AUTO_INCREMENT PRIMARY KEY,
          attempt_id INT NOT NULL,
          question_no INT NOT NULL,
          text_answer MEDIUMTEXT NULL,
          audio_file VARCHAR(255) NULL,
          audio_mime VARCHAR(80) NULL,
          score TINYINT NULL,
          feedback TEXT NULL,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uniq_sw_answer (attempt_id, question_no),
          CONSTRAINT fk_sw_answers_attempt FOREIGN KEY (attempt_id) REFERENCES sw_attempts(id)
            ON DELETE CASCADE ON UPDATE CASCADE
        ) DEFAULT CHARSET=utf8mb4
      `);
      // time_limit_min: thời gian học viên tự đặt khi luyện theo phần (phút), NULL là không giới hạn.
      // exam_state: giờ mở từng phần của bài thi Writing, giữ ở server để đổi máy hay xoá cache không được thêm giờ.
      await ensureColumn("time_limit_min", "SMALLINT UNSIGNED NULL");
      await ensureColumn("exam_state", "TEXT NULL");
      // attempt_id có giá trị: bản thu của học viên (riêng tư). NULL: ảnh và audio của đề do admin tải lên.
      await db.query(`
        CREATE TABLE IF NOT EXISTS sw_files (
          id INT AUTO_INCREMENT PRIMARY KEY,
          attempt_id INT NULL,
          mime VARCHAR(80) NOT NULL,
          size INT UNSIGNED NOT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT fk_sw_files_attempt FOREIGN KEY (attempt_id) REFERENCES sw_attempts(id)
            ON DELETE CASCADE ON UPDATE CASCADE
        ) DEFAULT CHARSET=utf8mb4
      `);
      await db.query(`
        CREATE TABLE IF NOT EXISTS sw_file_chunks (
          file_id INT NOT NULL,
          seq SMALLINT UNSIGNED NOT NULL,
          data MEDIUMBLOB NOT NULL,
          PRIMARY KEY (file_id, seq),
          CONSTRAINT fk_sw_file_chunks_file FOREIGN KEY (file_id) REFERENCES sw_files(id)
            ON DELETE CASCADE ON UPDATE CASCADE
        ) DEFAULT CHARSET=utf8mb4
      `);
    })().catch((error) => {
      schemaPromise = null;
      throw error;
    });
  }

  return schemaPromise;
}

function parseQuestions(value) {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    return [];
  }
}

function mapCustomTest(row) {
  return {
    id: `center-${row.id}`,
    dbId: row.id,
    kind: "center",
    skill: row.skill,
    title: row.title,
    description: row.description || "",
    external: false,
    isPublished: Boolean(row.is_published),
    questions: parseQuestions(row.questions_json),
  };
}

async function listCustomTests({ publishedOnly = true } = {}) {
  const [rows] = await db.query(
    `SELECT * FROM sw_tests ${publishedOnly ? "WHERE is_published = 1" : ""} ORDER BY id DESC`
  );
  return rows.map(mapCustomTest);
}

async function getCustomTest(dbId) {
  const [rows] = await db.query("SELECT * FROM sw_tests WHERE id = ? LIMIT 1", [dbId]);
  return rows[0] ? mapCustomTest(rows[0]) : null;
}

async function findTest(testId) {
  const custom = /^center-(\d+)$/.exec(String(testId || ""));
  if (custom) {
    const test = await getCustomTest(Number(custom[1]));
    return test && test.isPublished ? test : null;
  }

  return builtInTests.find((test) => test.id === testId) || null;
}

async function listTests() {
  const custom = await listCustomTests();
  custom.sort((a, b) => a.title.localeCompare(b.title, "vi", { numeric: true }));
  return [...custom, ...builtInTests];
}

// Thời lượng hiển thị cho học viên. Đề đủ câu dùng con số ETS công bố, còn lại cộng từ thời gian từng câu.
function estimateMinutes(questions) {
  if (!questions.length) return 0;
  const { skill } = TASKS[questions[0].type];
  if (questions.length === STANDARD[skill].length) return skill === "speaking" ? 20 : 60;

  if (skill === "writing") {
    const shared = new Set();
    return questions.reduce((sum, question) => {
      const task = TASKS[question.type];
      if (task.sharedTimer && shared.has(task.group)) return sum;
      shared.add(task.group);
      return sum + task.minutes;
    }, 0);
  }

  const read = new Set();
  const seconds = questions.reduce((sum, question) => {
    const task = TASKS[question.type];
    let extra = task.speak ? 15 : 5;
    if (task.read && !read.has(task.group)) {
      read.add(task.group);
      extra += task.read;
    }
    return sum + task.prep + task.answer + extra;
  }, 0);
  return Math.ceil(seconds / 60);
}

function groupsForTest(test) {
  const slugs = new Set(test.questions.map((question) => TASKS[question.type]?.group));
  return GROUPS.filter((group) => slugs.has(group.slug));
}

async function insertAttempt(userId, { testId, title, skill, mode, timeLimitMin, questions }) {
  const json = JSON.stringify(questions);
  return withTransaction(async (connection) => {
    // Khoá dòng của học viên để hai lần bấm "Bắt đầu" sát nhau xếp hàng, không đẻ ra hai bài.
    await connection.query("SELECT id FROM users WHERE id = ? FOR UPDATE", [userId]);
    const [blank] = await connection.query(
      `SELECT a.id FROM sw_attempts a
       WHERE a.user_id = ? AND a.test_id = ? AND a.mode = ? AND a.status = 'in_progress'
         AND a.time_limit_min <=> ? AND a.questions_json = ? AND a.exam_state IS NULL
         AND NOT EXISTS (SELECT 1 FROM sw_answers s WHERE s.attempt_id = a.id)
       ORDER BY a.id DESC LIMIT 1`,
      [userId, testId, mode, timeLimitMin, json]
    );
    if (blank[0]) {
      await connection.query("UPDATE sw_attempts SET started_at = NOW() WHERE id = ?", [blank[0].id]);
      return blank[0].id;
    }

    const [result] = await connection.query(
      `INSERT INTO sw_attempts (user_id, test_id, test_title, skill, mode, time_limit_min, questions_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [userId, testId, title, skill, mode, timeLimitMin, json]
    );
    return result.insertId;
  });
}

function createAttempt(userId, test, mode, selectedGroups, timeLimitMin = null) {
  const available = groupsForTest(test).map((group) => group.slug);
  let chosen = available.filter((slug) => selectedGroups.includes(slug));
  if (!chosen.length) chosen = available;

  return insertAttempt(userId, {
    testId: test.id,
    title: test.title,
    skill: test.skill,
    mode: mode === "practice" ? "practice" : "exam",
    timeLimitMin,
    questions: test.questions.filter((question) => chosen.includes(TASKS[question.type]?.group)),
  });
}

// Các câu nên luyện lại từ một bài đã chấm. Câu 8–10 dùng chung một bảng nên đi cùng nhau.
function retryQuestions(attempt) {
  if (attempt.status !== "graded") return [];
  const weak = attempt.questions.filter((question) => question.score !== null && question.score < question.task.maxScore);
  const isInfo = (question) => /^info_/.test(question.type);
  const withInfoSet = weak.some(isInfo);
  return attempt.questions.filter((question) => weak.includes(question) || (withInfoSet && isInfo(question)));
}

function createRetryAttempt(attempt) {
  const questions = retryQuestions(attempt);
  if (!questions.length) throw conflict("nothing_to_retry", "Bài này không có câu nào cần luyện lại.");

  return insertAttempt(attempt.user_id, {
    testId: attempt.test_id,
    title: attempt.test_title,
    skill: attempt.skill,
    mode: "practice",
    timeLimitMin: null,
    questions: questions.map(({ no, type, text, prompt, info, words, image, audio, source }) => ({ no, type, text, prompt, info, words, image, audio, source })),
  });
}

// Bài làm dở gần nhất của học viên ở một đề (bỏ qua bài mới bấm vào chưa làm gì).
async function findUnfinished(userId, testId) {
  const [rows] = await db.query(
    `SELECT a.id, a.mode, a.started_at, a.questions_json,
            (SELECT COUNT(*) FROM sw_answers s
             WHERE s.attempt_id = a.id AND (s.audio_file IS NOT NULL OR TRIM(COALESCE(s.text_answer, '')) <> '')) AS answered
     FROM sw_attempts a
     WHERE a.user_id = ? AND a.test_id = ? AND a.status = 'in_progress'
     ORDER BY a.id DESC LIMIT 20`,
    [userId, testId]
  );
  const row = rows.find((candidate) => Number(candidate.answered) > 0);
  if (!row) return null;
  return { id: row.id, mode: row.mode, startedAt: row.started_at, answered: Number(row.answered), total: parseQuestions(row.questions_json).length };
}

/* ---------- Giờ từng phần của bài thi Writing ---------- */

// Bài viết gửi muộn vài giây vì mạng chậm vẫn được nhận.
const SECTION_GRACE_MS = 20000;

function writingSections(questions) {
  const sections = [];
  for (const question of [...questions].sort((a, b) => a.no - b.no)) {
    const task = TASKS[question.type];
    const last = sections[sections.length - 1];
    if (last && task.sharedTimer && last.group === task.group) last.nos.push(question.no);
    else sections.push({ key: question.no, group: task.group, ms: task.minutes * 60000, nos: [question.no] });
  }
  return sections;
}

function openedSections(value) {
  try {
    const parsed = JSON.parse(value || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch (error) {
    return {};
  }
}

// key = null: trả về phần đang làm (chưa mở phần nào thì mở phần đầu). key = số câu đầu của phần: mở phần đó.
function enterSection(attemptId, key = null) {
  return withTransaction(async (connection) => {
    const [rows] = await connection.query("SELECT questions_json, exam_state FROM sw_attempts WHERE id = ? FOR UPDATE", [attemptId]);
    const sections = writingSections(parseQuestions(rows[0].questions_json));
    const opened = openedSections(rows[0].exam_state);
    const last = sections.reduce((found, section, index) => (opened[section.key] ? index : found), -1);

    const target = key === null ? Math.max(last, 0) : sections.findIndex((section) => section.key === key);
    if (target < 0 || (target !== last && target !== last + 1)) throw conflict("section_closed", "Các phần của bài thi phải làm theo thứ tự.");

    const section = sections[target];
    if (!opened[section.key]) {
      opened[section.key] = Date.now();
      await connection.query("UPDATE sw_attempts SET exam_state = ? WHERE id = ?", [JSON.stringify(opened), attemptId]);
    }
    return { key: section.key, remainingMs: Math.max(0, opened[section.key] + section.ms - Date.now()) };
  });
}

// null nếu được phép lưu bài viết cho câu này; ngược lại là lý do bị từ chối.
function writingLock(attempt, questionNo) {
  if (attempt.mode !== "exam" || attempt.skill !== "writing") return null;
  const sections = writingSections(attempt.questions);
  const index = sections.findIndex((section) => section.nos.includes(questionNo));
  const opened = openedSections(attempt.exam_state);
  const startedAt = opened[sections[index].key];

  if (!startedAt) return conflict("section_not_open", "Phần này chưa bắt đầu.");
  if (sections.slice(index + 1).some((section) => opened[section.key])) return conflict("section_closed", "Bạn đã sang phần sau nên không sửa được phần này.");
  if (Date.now() > startedAt + sections[index].ms + SECTION_GRACE_MS) return conflict("section_time_up", "Đã hết giờ phần này.");
  return null;
}

async function getAttempt(attemptId) {
  const id = Number(attemptId);
  if (!Number.isInteger(id) || id <= 0) return null;

  const [rows] = await db.query(
    `SELECT a.*, TIMESTAMPDIFF(SECOND, a.started_at, NOW()) AS elapsed_sec,
            u.username AS student_name, u.email AS student_email
     FROM sw_attempts a JOIN users u ON u.id = a.user_id
     WHERE a.id = ? LIMIT 1`,
    [id]
  );
  if (!rows[0]) return null;

  const [answers] = await db.query(
    "SELECT * FROM sw_answers WHERE attempt_id = ? ORDER BY question_no",
    [id]
  );
  const byNo = new Map(answers.map((answer) => [answer.question_no, answer]));
  const questions = parseQuestions(rows[0].questions_json).map((question) => {
    const answer = byNo.get(question.no) || {};
    return {
      ...question,
      task: TASKS[question.type],
      group: GROUPS.find((group) => group.slug === TASKS[question.type]?.group),
      answerText: answer.text_answer || "",
      hasAudio: Boolean(answer.audio_file),
      audioFile: answer.audio_file || null,
      audioMime: answer.audio_mime || null,
      score: answer.score === null || answer.score === undefined ? null : Number(answer.score),
      feedback: answer.feedback || "",
    };
  });

  return { ...rows[0], questions };
}

// Bậc năng lực theo ETS "TOEIC Speaking & Writing Score User Guide": [điểm thấp nhất, bậc].
const PROFICIENCY_LEVELS = {
  speaking: [[190, 8], [160, 7], [130, 6], [110, 5], [80, 4], [60, 3], [40, 2], [0, 1]],
  writing: [[200, 9], [170, 8], [140, 7], [110, 6], [90, 5], [70, 4], [50, 3], [40, 2], [0, 1]],
};
// Điểm tối thiểu cho từng bậc CEFR, cũng theo tài liệu trên.
const CEFR_MINIMUMS = {
  speaking: [[180, "C1"], [160, "B2"], [120, "B1"], [90, "A2"], [50, "A1"]],
  writing: [[180, "C1"], [150, "B2"], [120, "B1"], [70, "A2"], [30, "A1"]],
};

function summarizeAttempt(attempt) {
  const max = attempt.questions.reduce((sum, q) => sum + q.task.maxScore, 0);
  const raw = attempt.questions.reduce((sum, q) => sum + (q.score || 0), 0);
  const isFullTest = attempt.questions.length === STANDARD[attempt.skill].length;

  // ETS không công bố bảng quy đổi, nên đây chỉ là ước tính tuyến tính ra thang 200.
  const estimated = attempt.status === "graded" && isFullTest && max ? Math.round((raw / max) * 20) * 10 : null;
  const bandOf = (table) => (estimated === null ? null : table.find(([min]) => estimated >= min)?.[1] ?? null);
  const levels = PROFICIENCY_LEVELS[attempt.skill];

  return {
    raw,
    max,
    isFullTest,
    estimated,
    level: bandOf(levels),
    maxLevel: levels[0][1],
    cefr: bandOf(CEFR_MINIMUMS[attempt.skill]),
  };
}

async function saveTextAnswer(attemptId, questionNo, text) {
  await db.query(
    `INSERT INTO sw_answers (attempt_id, question_no, text_answer) VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE text_answer = VALUES(text_answer)`,
    [attemptId, questionNo, text]
  );
}

async function withTransaction(work) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function insertFile(connection, attemptId, buffer, mime) {
  const [result] = await connection.query(
    "INSERT INTO sw_files (attempt_id, mime, size) VALUES (?, ?, ?)",
    [attemptId, mime, buffer.length]
  );
  for (let seq = 0, offset = 0; offset < buffer.length; seq += 1, offset += CHUNK_SIZE) {
    await connection.query(
      "INSERT INTO sw_file_chunks (file_id, seq, data) VALUES (?, ?, ?)",
      [result.insertId, seq, buffer.subarray(offset, offset + CHUNK_SIZE)]
    );
  }
  return result.insertId;
}

async function readFile(fileId, attemptId) {
  const id = Number(fileId);
  if (!Number.isInteger(id) || id <= 0) return null;

  const [files] = await db.query(
    "SELECT mime FROM sw_files WHERE id = ? AND attempt_id <=> ? LIMIT 1",
    [id, attemptId]
  );
  if (!files[0]) return null;

  const [chunks] = await db.query("SELECT data FROM sw_file_chunks WHERE file_id = ? ORDER BY seq", [id]);
  return { mime: files[0].mime, buffer: Buffer.concat(chunks.map((chunk) => chunk.data)) };
}

// Kiểu MIME do trình duyệt tự khai, nên xem thêm vài byte đầu có đúng là file âm thanh không.
function looksLikeAudio(buffer) {
  if (!buffer || buffer.length < 12) return false;
  const tag = (start, end) => buffer.toString("latin1", start, end);
  if (buffer.readUInt32BE(0) === 0x1a45dfa3) return true; // webm
  if (tag(0, 4) === "OggS" || tag(4, 8) === "ftyp" || tag(0, 3) === "ID3") return true; // ogg, mp4, mp3 có thẻ
  if (tag(0, 4) === "RIFF" && tag(8, 12) === "WAVE") return true;
  return buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0; // mp3 không thẻ
}

// sw_answers.audio_file giữ id của bản thu trong sw_files.
async function saveAudioAnswer(attempt, question, buffer, mime) {
  await withTransaction(async (connection) => {
    const [previous] = await connection.query(
      "SELECT audio_file FROM sw_answers WHERE attempt_id = ? AND question_no = ? FOR UPDATE",
      [attempt.id, question.no]
    );
    if (attempt.mode === "exam" && previous[0]?.audio_file) throw conflict("already_recorded", "Ở chế độ thi, mỗi câu chỉ thu âm một lần.");
    const fileId = await insertFile(connection, attempt.id, buffer, mime);
    await connection.query(
      `INSERT INTO sw_answers (attempt_id, question_no, audio_file, audio_mime) VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE audio_file = VALUES(audio_file), audio_mime = VALUES(audio_mime)`,
      [attempt.id, question.no, String(fileId), mime]
    );
    if (previous[0]?.audio_file) {
      await connection.query("DELETE FROM sw_files WHERE id = ? AND attempt_id = ?", [Number(previous[0].audio_file), attempt.id]);
    }
  });
}

function readRecording(attemptId, fileId) {
  return readFile(fileId, attemptId);
}

async function saveMedia(buffer, mime) {
  const id = await withTransaction((connection) => insertFile(connection, null, buffer, mime));
  return `/toeic-sw/media/${id}`;
}

function readMedia(fileId) {
  return readFile(fileId, null);
}

async function submitAttempt(attemptId) {
  await db.query(
    "UPDATE sw_attempts SET status = 'submitted', submitted_at = NOW() WHERE id = ? AND status = 'in_progress'",
    [attemptId]
  );
}

async function deleteAttempt(attempt) {
  // Bản thu xoá theo nhờ ON DELETE CASCADE.
  await db.query("DELETE FROM sw_attempts WHERE id = ?", [attempt.id]);
}

// Bài làm của một học viên, kèm điểm từng bài để hiện ở lịch sử, kho đề và phần tiến bộ.
async function listUserAttempts(userId) {
  const [rows] = await db.query(
    `SELECT id, test_id, test_title, skill, mode, status, grader_id, grader_name, questions_json, started_at, submitted_at, graded_at
     FROM sw_attempts WHERE user_id = ? ORDER BY id DESC LIMIT 200`,
    [userId]
  );
  if (!rows.length) return [];

  const [answers] = await db.query(
    `SELECT attempt_id, question_no, score,
            (audio_file IS NOT NULL OR TRIM(COALESCE(text_answer, '')) <> '') AS answered
     FROM sw_answers WHERE attempt_id IN (?)`,
    [rows.map((row) => row.id)]
  );
  const byQuestion = new Map(answers.map((answer) => [`${answer.attempt_id}:${answer.question_no}`, answer]));

  return rows.map(({ questions_json: json, ...row }) => {
    const questions = parseQuestions(json).filter((question) => TASKS[question.type]).map((question) => {
      const answer = byQuestion.get(`${row.id}:${question.no}`);
      return {
        task: TASKS[question.type],
        answered: Boolean(Number(answer?.answered || 0)),
        score: answer?.score === null || answer?.score === undefined ? null : Number(answer.score),
      };
    });
    return {
      ...row,
      questions,
      answered: questions.filter((question) => question.answered).length,
      summary: summarizeAttempt({ status: row.status, skill: row.skill, questions }),
    };
  });
}

/**
 * Tổng hợp tiến bộ từ danh sách bài của học viên (kết quả của listUserAttempts, mới nhất trước).
 * Điểm từng dạng chỉ tính những câu đã làm, để phần chưa đụng tới không bị coi là phần yếu.
 */
function progressOf(attempts) {
  return ["speaking", "writing"].map((skill) => {
    // Bài nộp trắng không nói gì về trình độ nên không tính vào tiến bộ.
    const graded = attempts.filter((attempt) => attempt.skill === skill && attempt.status === "graded" && attempt.answered > 0).reverse();
    const totals = new Map();
    for (const attempt of graded) {
      for (const question of attempt.questions) {
        if (!question.answered || question.score === null) continue;
        const total = totals.get(question.task.group) || { score: 0, max: 0, count: 0 };
        total.score += question.score;
        total.max += question.task.maxScore;
        total.count += 1;
        totals.set(question.task.group, total);
      }
    }
    const parts = GROUPS.filter((group) => group.skill === skill).map((group) => {
      const total = totals.get(group.slug);
      return {
        slug: group.slug,
        title: group.titleVi,
        range: group.range,
        count: total ? total.count : 0,
        percent: total ? Math.round((total.score / total.max) * 100) : null,
      };
    });
    const practised = parts.filter((part) => part.percent !== null);
    const scores = graded
      .filter((attempt) => attempt.summary.estimated !== null)
      .map((attempt) => ({ id: attempt.id, title: attempt.test_title, score: attempt.summary.estimated, at: attempt.submitted_at || attempt.graded_at }));

    return {
      skill,
      graded: graded.length,
      parts,
      weakest: practised.length > 1 ? practised.reduce((low, part) => (part.percent < low.percent ? part : low)) : null,
      scores: scores.slice(-12),
      best: scores.length ? Math.max(...scores.map((item) => item.score)) : null,
    };
  });
}

// Trạng thái từng đề với học viên này, cho các thẻ ở kho đề.
function testStatusOf(attempts) {
  const status = {};
  for (const attempt of attempts) {
    const entry = (status[attempt.test_id] ||= { done: 0, best: null, resumeId: null });
    if (attempt.status === "in_progress") {
      if (!entry.resumeId && attempt.answered > 0) entry.resumeId = attempt.id;
      continue;
    }
    entry.done += 1;
    const { estimated } = attempt.summary;
    if (estimated !== null && attempt.answered > 0 && (entry.best === null || estimated > entry.best)) entry.best = estimated;
  }
  return status;
}

async function listAttemptsForGrading() {
  const [rows] = await db.query(
    `SELECT a.id, a.test_title, a.skill, a.mode, a.status, a.submitted_at, a.graded_at, a.grader_id, a.grader_name,
            u.username AS student_name, u.email AS student_email
     FROM sw_attempts a JOIN users u ON u.id = a.user_id
     WHERE a.status <> 'in_progress'
     ORDER BY a.status = 'graded', a.submitted_at DESC LIMIT 500`
  );
  return rows;
}

async function gradeAttempt(attempt, grader, body) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();

    for (const question of attempt.questions) {
      const score = Number(body[`score_${question.no}`]);
      if (body[`score_${question.no}`] === "" || !Number.isInteger(score) || score < 0 || score > question.task.maxScore) {
        const error = new Error(`Vui lòng chọn điểm hợp lệ cho câu ${question.no}.`);
        error.userFacing = true;
        throw error;
      }

      await connection.query(
        `INSERT INTO sw_answers (attempt_id, question_no, score, feedback) VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE score = VALUES(score), feedback = VALUES(feedback)`,
        [attempt.id, question.no, score, String(body[`feedback_${question.no}`] || "").trim().slice(0, 5000) || null]
      );
    }

    await connection.query(
      `UPDATE sw_attempts
       SET status = 'graded', graded_at = NOW(), grader_id = ?, grader_name = ?, overall_feedback = ?
       WHERE id = ?`,
      [grader.id, grader.username || grader.email || "Giáo viên", String(body.overall_feedback || "").trim().slice(0, 5000) || null, attempt.id]
    );

    await createStudentNotification(
      {
        userId: attempt.user_id,
        title: "Bài Speaking & Writing đã được chấm",
        message: `Bài "${attempt.test_title}" của bạn đã có điểm và nhận xét.`,
        href: `/toeic-sw/attempts/${attempt.id}`,
      },
      connection
    );

    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function saveCustomTest(dbId, { skill, title, description, questions, isPublished }) {
  const params = [skill, title, description || null, JSON.stringify(questions), isPublished ? 1 : 0];
  if (dbId) {
    await db.query(
      "UPDATE sw_tests SET skill = ?, title = ?, description = ?, questions_json = ?, is_published = ? WHERE id = ?",
      [...params, dbId]
    );
    return dbId;
  }

  const [result] = await db.query(
    "INSERT INTO sw_tests (skill, title, description, questions_json, is_published) VALUES (?, ?, ?, ?, ?)",
    params
  );
  return result.insertId;
}

async function deleteCustomTest(dbId) {
  await db.query("DELETE FROM sw_tests WHERE id = ?", [dbId]);
}

module.exports = {
  AUDIO_TYPES,
  createAttempt,
  createRetryAttempt,
  enterSection,
  findUnfinished,
  looksLikeAudio,
  progressOf,
  retryQuestions,
  testStatusOf,
  writingLock,
  deleteAttempt,
  deleteCustomTest,
  ensureSchema,
  estimateMinutes,
  findTest,
  getAttempt,
  getCustomTest,
  gradeAttempt,
  groupsForTest,
  listAttemptsForGrading,
  listCustomTests,
  listTests,
  listUserAttempts,
  readMedia,
  readRecording,
  saveAudioAnswer,
  saveCustomTest,
  saveMedia,
  saveTextAnswer,
  submitAttempt,
  summarizeAttempt,
};
