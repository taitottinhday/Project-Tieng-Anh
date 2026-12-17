const db = require("../config/db");

const MAX_WORDS_PER_DECK = 500;
// Ôn ngắt quãng kiểu hộp Leitner: nhớ đúng thì lên một hộp và lâu hơn mới hỏi lại, sai thì về hộp 0 và hỏi lại ngay.
const INTERVAL_DAYS = [0, 1, 3, 7, 14, 30];
const MAX_BOX = INTERVAL_DAYS.length - 1;
const MASTERED_BOX = 3;

let schemaPromise = null;

function ensureSchema() {
  schemaPromise ||= (async () => {
    await db.query(`
      CREATE TABLE IF NOT EXISTS vocab_decks (
        id INT AUTO_INCREMENT PRIMARY KEY,
        title VARCHAR(190) NOT NULL,
        group_name VARCHAR(120) NOT NULL DEFAULT '',
        is_published TINYINT(1) NOT NULL DEFAULT 1,
        created_by INT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    await db.query(`
      CREATE TABLE IF NOT EXISTS vocab_words (
        id INT AUTO_INCREMENT PRIMARY KEY,
        deck_id INT NOT NULL,
        term VARCHAR(255) NOT NULL,
        ipa VARCHAR(190) NOT NULL DEFAULT '',
        pos VARCHAR(60) NOT NULL DEFAULT '',
        meaning VARCHAR(600) NOT NULL,
        image_url VARCHAR(600) NOT NULL DEFAULT '',
        sort_order INT NOT NULL DEFAULT 0,
        KEY idx_vocab_words_deck (deck_id, sort_order),
        CONSTRAINT fk_vocab_words_deck FOREIGN KEY (deck_id) REFERENCES vocab_decks(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    await db.query(`
      CREATE TABLE IF NOT EXISTS vocab_progress (
        user_id INT NOT NULL,
        word_id INT NOT NULL,
        box TINYINT NOT NULL DEFAULT 0,
        due_at DATETIME NULL,
        correct_count INT NOT NULL DEFAULT 0,
        wrong_count INT NOT NULL DEFAULT 0,
        starred TINYINT(1) NOT NULL DEFAULT 0,
        PRIMARY KEY (user_id, word_id),
        KEY idx_vocab_progress_due (user_id, due_at),
        CONSTRAINT fk_vocab_progress_word FOREIGN KEY (word_id) REFERENCES vocab_words(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
  })().catch((error) => {
    schemaPromise = null;
    throw error;
  });
  return schemaPromise;
}

/* ---------- Đọc chữ người dùng dán vào ---------- */

const POS_WORD = /^(n|v|vt|vi|a|adj|adv|prep|conj|pron|det|phr|phrase|phrasal|idiom|num|interj|modal|aux|np|vp|noun|verb)$/i;
const clean = (value) => String(value ?? "").normalize("NFC").replace(/\s+/g, " ").trim();

// "/læk/ (v) thiếu" -> { ipa: "/læk/", pos: "v", meaning: "thiếu" }
function splitDefinition(raw) {
  let rest = clean(raw);
  let ipa = "";
  let pos = "";
  for (;;) {
    const sound = /^(\/[^/]{1,80}\/|\[[^\]]{1,80}\])[\s,;:]*/.exec(rest);
    if (sound) {
      ipa = ipa ? `${ipa} ${sound[1]}` : sound[1];
      rest = rest.slice(sound[0].length);
      continue;
    }
    const tag = /^\(([^()]{1,40})\)[\s,;:]*/.exec(rest);
    const words = tag ? tag[1].split(/[\s,./&+-]+/).filter(Boolean) : [];
    if (tag && words.length && words.every((word) => POS_WORD.test(word))) {
      pos = pos ? `${pos}, ${clean(tag[1])}` : clean(tag[1]);
      rest = rest.slice(tag[0].length);
      continue;
    }
    break;
  }
  return { ipa, pos, meaning: rest.replace(/^[-–—:=]\s*/, "") };
}

const NOISE_LINE = /^(terms in this set|thuật ngữ trong học phần này|click the card to flip|nhấp vào thẻ để lật)\b/i;
const DASH_LINE = /^(.+?)(?:\s+[-–—=]\s+|\s*:\s+)(.+)$/;

// Nhận ba kiểu: file xuất của Quizlet (từ TAB nghĩa), "lack - thiếu" mỗi dòng một từ,
// hoặc bôi đen danh sách từ trên trang Quizlet rồi dán (từ, dòng phiên âm, dòng nghĩa).
function parsePasted(text) {
  const lines = String(text || "")
    .split(/\r?\n/)
    .map((line) => line.replace(/^[  ]+|[  ]+$/g, ""))
    .filter((line) => line.trim() && !NOISE_LINE.test(line.trim()));

  const pairs = [];
  const skipped = [];
  if (lines.some((line) => line.includes("\t"))) {
    for (const line of lines) {
      const at = line.indexOf("\t");
      if (at >= 0) pairs.push([line.slice(0, at), line.slice(at + 1)]);
      else if (pairs.length) pairs[pairs.length - 1][1] += ` ${line}`;
      else skipped.push(line);
    }
  } else if (lines.length && lines.filter((line) => DASH_LINE.test(line)).length >= lines.length * 0.7) {
    for (const line of lines) {
      const match = DASH_LINE.exec(line);
      if (match) pairs.push([match[1], match[2]]);
      else skipped.push(line);
    }
  } else {
    let current = null;
    for (const line of lines) {
      if (!current) {
        current = [line, ""];
        continue;
      }
      current[1] = clean(`${current[1]} ${line}`);
      // Mới có phiên âm hoặc từ loại thì nghĩa còn ở dòng sau.
      if (splitDefinition(current[1]).meaning) {
        pairs.push(current);
        current = null;
      }
    }
    if (current) skipped.push(clean(current.join(" ")));
  }

  const words = [];
  for (const [rawTerm, rawDefinition] of pairs) {
    const term = clean(rawTerm);
    const word = { term, ...splitDefinition(rawDefinition), image: "" };
    if (term && word.meaning) words.push(word);
    else skipped.push(clean(`${rawTerm} ${rawDefinition}`));
  }
  return { words, skipped };
}

/* ---------- Bộ từ ---------- */

class InputError extends Error {}

function cleanDeckInput(body) {
  const title = clean(body?.title);
  if (!title) throw new InputError("Bạn chưa đặt tên cho bộ từ.");
  if (title.length > 190) throw new InputError("Tên bộ từ dài quá 190 ký tự.");
  const group = clean(body?.group);
  if (group.length > 120) throw new InputError("Tên nhóm dài quá 120 ký tự.");

  const rows = Array.isArray(body?.words) ? body.words : [];
  if (!rows.length) throw new InputError("Bộ từ chưa có từ nào.");
  if (rows.length > MAX_WORDS_PER_DECK) throw new InputError(`Một bộ tối đa ${MAX_WORDS_PER_DECK} từ.`);

  const words = rows.map((row, index) => {
    const word = {
      id: Number.isInteger(row?.id) && row.id > 0 ? row.id : null,
      term: clean(row?.term),
      ipa: clean(row?.ipa),
      pos: clean(row?.pos),
      meaning: clean(row?.meaning),
      image: clean(row?.image),
    };
    const where = `Dòng ${index + 1}`;
    if (!word.term) throw new InputError(`${where}: chưa có từ tiếng Anh.`);
    if (!word.meaning) throw new InputError(`${where} (${word.term}): chưa có nghĩa.`);
    if (word.term.length > 255 || word.ipa.length > 190 || word.pos.length > 60 || word.meaning.length > 600) {
      throw new InputError(`${where} (${word.term.slice(0, 40)}): có ô dài quá giới hạn.`);
    }
    if (word.image && (word.image.length > 600 || !/^https:\/\/[^\s"'<>]+$/i.test(word.image))) {
      throw new InputError(`${where} (${word.term}): link ảnh phải bắt đầu bằng https://`);
    }
    return word;
  });

  return { title, group, published: body?.published !== false, words };
}

async function saveDeck(deckId, input, userId) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    let id = deckId;
    let existing = new Set();
    if (id) {
      const [decks] = await connection.query("SELECT id FROM vocab_decks WHERE id = ? FOR UPDATE", [id]);
      if (!decks.length) throw new InputError("Bộ từ này không còn nữa.");
      await connection.query(
        "UPDATE vocab_decks SET title = ?, group_name = ?, is_published = ? WHERE id = ?",
        [input.title, input.group, input.published ? 1 : 0, id]
      );
      const [rows] = await connection.query("SELECT id FROM vocab_words WHERE deck_id = ?", [id]);
      existing = new Set(rows.map((row) => row.id));
    } else {
      const [result] = await connection.query(
        "INSERT INTO vocab_decks (title, group_name, is_published, created_by) VALUES (?, ?, ?, ?)",
        [input.title, input.group, input.published ? 1 : 0, userId || null]
      );
      id = result.insertId;
    }

    // Từ đã có thì sửa tại chỗ để tiến độ của học viên còn nguyên; chỉ từ bị xoá khỏi bảng mới mất tiến độ.
    const kept = new Set();
    for (const [index, word] of input.words.entries()) {
      const values = [word.term, word.ipa, word.pos, word.meaning, word.image, index];
      if (word.id && existing.has(word.id) && !kept.has(word.id)) {
        kept.add(word.id);
        await connection.query(
          "UPDATE vocab_words SET term = ?, ipa = ?, pos = ?, meaning = ?, image_url = ?, sort_order = ? WHERE id = ?",
          [...values, word.id]
        );
      } else {
        await connection.query(
          "INSERT INTO vocab_words (term, ipa, pos, meaning, image_url, sort_order, deck_id) VALUES (?, ?, ?, ?, ?, ?, ?)",
          [...values, id]
        );
      }
    }
    const removed = [...existing].filter((wordId) => !kept.has(wordId));
    if (removed.length) await connection.query("DELETE FROM vocab_words WHERE id IN (?)", [removed]);

    await connection.commit();
    return id;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function deleteDeck(deckId) {
  await db.query("DELETE FROM vocab_decks WHERE id = ?", [deckId]);
}

const naturalOrder = new Intl.Collator("vi", { numeric: true, sensitivity: "base" });

async function listDecks(userId, { includeHidden = false } = {}) {
  const [rows] = await db.query(
    `SELECT d.id, d.title, d.group_name AS \`group\`, d.is_published AS published,
            COUNT(w.id) AS total,
            COALESCE(SUM(p.due_at IS NOT NULL AND p.box >= ?), 0) AS mastered,
            COALESCE(SUM(p.due_at IS NOT NULL), 0) AS studied,
            COALESCE(SUM(p.due_at <= NOW()), 0) AS due
       FROM vocab_decks d
       LEFT JOIN vocab_words w ON w.deck_id = d.id
       LEFT JOIN vocab_progress p ON p.word_id = w.id AND p.user_id = ?
      ${includeHidden ? "" : "WHERE d.is_published = 1"}
      GROUP BY d.id, d.title, d.group_name, d.is_published`,
    [MASTERED_BOX, userId]
  );
  return rows
    .map((row) => ({
      ...row,
      published: Boolean(row.published),
      total: Number(row.total),
      mastered: Number(row.mastered),
      studied: Number(row.studied),
      due: Number(row.due),
    }))
    .sort((a, b) => naturalOrder.compare(a.group, b.group) || naturalOrder.compare(a.title, b.title));
}

async function getDeck(deckId) {
  const [rows] = await db.query(
    "SELECT id, title, group_name AS `group`, is_published AS published FROM vocab_decks WHERE id = ?",
    [deckId]
  );
  return rows[0] ? { ...rows[0], published: Boolean(rows[0].published) } : null;
}

const WORD_COLUMNS = `
  w.id, w.term, w.ipa, w.pos, w.meaning, w.image_url AS image,
  COALESCE(p.box, 0) AS box, (p.due_at IS NOT NULL) AS studied,
  COALESCE(p.due_at <= NOW(), 0) AS due, COALESCE(p.starred, 0) AS starred`;
const toWord = (row) => ({ ...row, box: Number(row.box), studied: Boolean(row.studied), due: Boolean(row.due), starred: Boolean(row.starred) });

async function wordsOfDeck(deckId, userId) {
  const [rows] = await db.query(
    `SELECT ${WORD_COLUMNS}
       FROM vocab_words w
       LEFT JOIN vocab_progress p ON p.word_id = w.id AND p.user_id = ?
      WHERE w.deck_id = ?
      ORDER BY w.sort_order, w.id`,
    [userId, deckId]
  );
  return rows.map(toWord);
}

async function dueWords(userId, limit = 40) {
  const [rows] = await db.query(
    `SELECT ${WORD_COLUMNS}
       FROM vocab_progress p
       JOIN vocab_words w ON w.id = p.word_id
       JOIN vocab_decks d ON d.id = w.deck_id AND d.is_published = 1
      WHERE p.user_id = ? AND p.due_at <= NOW()
      ORDER BY p.due_at, w.id
      LIMIT ?`,
    [userId, limit]
  );
  return rows.map(toWord);
}

async function starredWords(userId) {
  const [rows] = await db.query(
    `SELECT ${WORD_COLUMNS}
       FROM vocab_progress p
       JOIN vocab_words w ON w.id = p.word_id
       JOIN vocab_decks d ON d.id = w.deck_id AND d.is_published = 1
      WHERE p.user_id = ? AND p.starred = 1
      ORDER BY d.id, w.sort_order, w.id
      LIMIT ?`,
    [userId, MAX_WORDS_PER_DECK]
  );
  return rows.map(toWord);
}

async function summaryFor(userId) {
  const [[row]] = await db.query(
    `SELECT COALESCE(SUM(p.due_at <= NOW()), 0) AS due,
            COALESCE(SUM(p.due_at IS NOT NULL AND p.box >= ?), 0) AS mastered,
            COALESCE(SUM(p.starred), 0) AS starred
       FROM vocab_progress p
       JOIN vocab_words w ON w.id = p.word_id
       JOIN vocab_decks d ON d.id = w.deck_id AND d.is_published = 1
      WHERE p.user_id = ?`,
    [MASTERED_BOX, userId]
  );
  return { due: Number(row.due), mastered: Number(row.mastered), starred: Number(row.starred) };
}

/* ---------- Tiến độ ---------- */

function cleanResults(body) {
  const byId = new Map();
  for (const row of Array.isArray(body?.results) ? body.results.slice(0, MAX_WORDS_PER_DECK) : []) {
    if (!Number.isInteger(row?.id) || row.id <= 0 || typeof row.correct !== "boolean") continue;
    // Một từ xuất hiện nhiều lần trong cùng lượt: sai một lần là tính sai.
    byId.set(row.id, row.correct && byId.get(row.id) !== false);
  }
  return byId;
}

async function recordResults(userId, results) {
  if (!results.size) return 0;
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.query(
      `SELECT w.id, p.box, p.due_at IS NOT NULL AS studied, p.due_at <= NOW() AS due
         FROM vocab_words w
         LEFT JOIN vocab_progress p ON p.word_id = w.id AND p.user_id = ?
        WHERE w.id IN (?)
        ORDER BY w.id
        FOR UPDATE`,
      [userId, [...results.keys()]]
    );

    for (const row of rows) {
      const correct = results.get(row.id);
      let box = 0;
      // Trả lời đúng khi chưa tới hẹn ôn thì giữ nguyên lịch: làm lại mười lần trong một buổi không tính là thuộc.
      let reschedule = true;
      if (correct) {
        const studied = Boolean(Number(row.studied));
        reschedule = !studied || Boolean(Number(row.due));
        box = !studied ? 1 : Math.min(MAX_BOX, Number(row.box) + (reschedule ? 1 : 0));
      }
      await connection.query(
        `INSERT INTO vocab_progress (user_id, word_id, box, due_at, correct_count, wrong_count)
         VALUES (?, ?, ?, NOW() + INTERVAL ? DAY, ?, ?)
         ON DUPLICATE KEY UPDATE
           box = VALUES(box),
           due_at = ${reschedule ? "VALUES(due_at)" : "due_at"},
           correct_count = correct_count + VALUES(correct_count),
           wrong_count = wrong_count + VALUES(wrong_count)`,
        [userId, row.id, box, INTERVAL_DAYS[box], correct ? 1 : 0, correct ? 0 : 1]
      );
    }
    await connection.commit();
    return rows.length;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function setStar(userId, wordId, starred) {
  const [result] = await db.query(
    `INSERT INTO vocab_progress (user_id, word_id, starred)
     SELECT ?, id, ? FROM vocab_words WHERE id = ?
     ON DUPLICATE KEY UPDATE starred = VALUES(starred)`,
    [userId, starred ? 1 : 0, wordId]
  );
  return result.affectedRows > 0;
}

module.exports = {
  InputError,
  cleanDeckInput,
  cleanResults,
  deleteDeck,
  dueWords,
  ensureSchema,
  getDeck,
  listDecks,
  parsePasted,
  recordResults,
  saveDeck,
  setStar,
  starredWords,
  summaryFor,
  wordsOfDeck,
};
