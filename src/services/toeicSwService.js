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
      // Thời gian học viên tự đặt khi luyện theo phần (phút); NULL là không giới hạn.
      const [limitColumn] = await db.query(
        `SELECT 1 FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sw_attempts' AND COLUMN_NAME = 'time_limit_min'`
      );
      if (!limitColumn.length) {
        await db.query("ALTER TABLE sw_attempts ADD COLUMN time_limit_min SMALLINT UNSIGNED NULL").catch((error) => {
          if (error.code !== "ER_DUP_FIELDNAME") throw error;
        });
      }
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

async function createAttempt(userId, test, mode, selectedGroups, timeLimitMin = null) {
  const available = groupsForTest(test).map((group) => group.slug);
  let chosen = available.filter((slug) => selectedGroups.includes(slug));
  if (!chosen.length) chosen = available;

  const questions = test.questions.filter((question) => chosen.includes(TASKS[question.type]?.group));
  const [result] = await db.query(
    `INSERT INTO sw_attempts (user_id, test_id, test_title, skill, mode, time_limit_min, questions_json)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [userId, test.id, test.title, test.skill, mode === "practice" ? "practice" : "exam", timeLimitMin, JSON.stringify(questions)]
  );
  return result.insertId;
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

// sw_answers.audio_file giữ id của bản thu trong sw_files.
async function saveAudioAnswer(attempt, question, buffer, mime) {
  await withTransaction(async (connection) => {
    const [previous] = await connection.query(
      "SELECT audio_file FROM sw_answers WHERE attempt_id = ? AND question_no = ? FOR UPDATE",
      [attempt.id, question.no]
    );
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

async function listUserAttempts(userId) {
  const [rows] = await db.query(
    `SELECT id, test_title, skill, mode, status, grader_id, grader_name, started_at, submitted_at, graded_at
     FROM sw_attempts WHERE user_id = ? ORDER BY id DESC LIMIT 200`,
    [userId]
  );
  return rows;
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
