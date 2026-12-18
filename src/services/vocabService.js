const db = require("../config/db");
const { findDuplicates } = require("./vocabDuplicates");
const { splitExample, MAX_EXAMPLE } = require("./vocabExample");

const MAX_WORDS_PER_DECK = 500;
// Ôn ngắt quãng kiểu hộp Leitner: nhớ đúng thì lên một hộp và lâu hơn mới hỏi lại, sai thì về hộp 0 và hỏi lại ngay.
const INTERVAL_DAYS = [0, 1, 3, 7, 14, 30];
const MAX_BOX = INTERVAL_DAYS.length - 1;
const MASTERED_BOX = 3;
const DAILY_GOAL = 15; // số từ làm xong mỗi ngày
const NEW_PER_SESSION = 10;
const HARD_AFTER_WRONG = 2;

let schemaPromise = null;
let lexicon = { at: 0, rows: [] };

function ensureSchema() {
  schemaPromise ||= (async () => {
    await db.query(`
      CREATE TABLE IF NOT EXISTS vocab_decks (
        id INT AUTO_INCREMENT PRIMARY KEY,
        title VARCHAR(190) NOT NULL,
        group_name VARCHAR(120) NOT NULL DEFAULT '',
        group_rank INT NOT NULL DEFAULT 500,
        is_published TINYINT(1) NOT NULL DEFAULT 1,
        created_by INT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    const [rankColumn] = await db.query("SHOW COLUMNS FROM vocab_decks LIKE 'group_rank'");
    if (!rankColumn.length) {
      await db.query("ALTER TABLE vocab_decks ADD COLUMN group_rank INT NOT NULL DEFAULT 500");
    }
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
        dup_of INT NULL,
        KEY idx_vocab_words_deck (deck_id, sort_order),
        KEY idx_vocab_words_dup (dup_of),
        CONSTRAINT fk_vocab_words_deck FOREIGN KEY (deck_id) REFERENCES vocab_decks(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    const [dupColumn] = await db.query("SHOW COLUMNS FROM vocab_words LIKE 'dup_of'");
    if (!dupColumn.length) {
      await db.query("ALTER TABLE vocab_words ADD COLUMN dup_of INT NULL, ADD KEY idx_vocab_words_dup (dup_of)");
    }
    // Câu ví dụ riêng khỏi phần nghĩa: dòng 1 là câu tiếng Anh, dòng 2 (nếu có) là bản dịch.
    const [exampleColumn] = await db.query("SHOW COLUMNS FROM vocab_words LIKE 'example'");
    if (!exampleColumn.length) {
      await db.query("ALTER TABLE vocab_words ADD COLUMN example VARCHAR(900) NOT NULL DEFAULT '' AFTER meaning");
    }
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
    await db.query(`
      CREATE TABLE IF NOT EXISTS vocab_daily (
        user_id INT NOT NULL,
        study_day DATE NOT NULL,
        answers INT NOT NULL DEFAULT 0,
        fresh INT NOT NULL DEFAULT 0,
        PRIMARY KEY (user_id, study_day)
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
// Câu ví dụ giữ dấu xuống dòng giữa câu Anh và bản dịch, tối đa ba dòng.
const cleanExample = (value) => String(value ?? "").normalize("NFC").split(/\r?\n/).map(clean).filter(Boolean).slice(0, 3).join("\n");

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
    Object.assign(word, splitExample(word.meaning)); // câu ví dụ dán lẫn trong nghĩa thì tách ra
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
      example: cleanExample(row?.example),
      image: clean(row?.image),
    };
    if (!word.example) Object.assign(word, splitExample(word.meaning));
    const where = `Dòng ${index + 1}`;
    if (!word.term) throw new InputError(`${where}: chưa có từ tiếng Anh.`);
    if (!word.meaning) throw new InputError(`${where} (${word.term}): chưa có nghĩa.`);
    if (word.term.length > 255 || word.ipa.length > 190 || word.pos.length > 60 || word.meaning.length > 600 || word.example.length > MAX_EXAMPLE) {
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
    // Bài vào nhóm đã có thì đứng cùng chỗ với nhóm đó.
    const [[place]] = await connection.query("SELECT MIN(group_rank) AS `rank` FROM vocab_decks WHERE group_name = ?", [input.group]);
    const rank = place.rank ?? 500;
    if (id) {
      const [decks] = await connection.query("SELECT id FROM vocab_decks WHERE id = ? FOR UPDATE", [id]);
      if (!decks.length) throw new InputError("Bộ từ này không còn nữa.");
      await connection.query(
        "UPDATE vocab_decks SET title = ?, group_name = ?, group_rank = ?, is_published = ? WHERE id = ?",
        [input.title, input.group, rank, input.published ? 1 : 0, id]
      );
      const [rows] = await connection.query("SELECT id FROM vocab_words WHERE deck_id = ?", [id]);
      existing = new Set(rows.map((row) => row.id));
    } else {
      const [result] = await connection.query(
        "INSERT INTO vocab_decks (title, group_name, group_rank, is_published, created_by) VALUES (?, ?, ?, ?, ?)",
        [input.title, input.group, rank, input.published ? 1 : 0, userId || null]
      );
      id = result.insertId;
    }

    // Từ đã có thì sửa tại chỗ để tiến độ của học viên còn nguyên; chỉ từ bị xoá khỏi bảng mới mất tiến độ.
    const kept = new Set();
    for (const [index, word] of input.words.entries()) {
      const values = [word.term, word.ipa, word.pos, word.meaning, word.example, word.image, index];
      if (word.id && existing.has(word.id) && !kept.has(word.id)) {
        kept.add(word.id);
        await connection.query(
          "UPDATE vocab_words SET term = ?, ipa = ?, pos = ?, meaning = ?, example = ?, image_url = ?, sort_order = ? WHERE id = ?",
          [...values, word.id]
        );
      } else {
        await connection.query(
          "INSERT INTO vocab_words (term, ipa, pos, meaning, example, image_url, sort_order, deck_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
          [...values, id]
        );
      }
    }
    const removed = [...existing].filter((wordId) => !kept.has(wordId));
    if (removed.length) {
      await handOverProgress(connection, removed);
      await connection.query("DELETE FROM vocab_words WHERE id IN (?)", [removed]);
    }

    await connection.commit();
    deckId = id;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  await refreshDuplicates();
  return deckId;
}

async function deleteDeck(deckId) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.query("SELECT id FROM vocab_words WHERE deck_id = ?", [deckId]);
    await handOverProgress(connection, rows.map((row) => row.id));
    await connection.query("DELETE FROM vocab_decks WHERE id = ?", [deckId]);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  await refreshDuplicates();
}

/* ---------- Thứ tự các nhóm ----------
   Nhóm đứng trước được học trước và giữ lại từ khi có từ trùng. Lưu bằng cách đánh số lại 10, 20, 30... theo thứ tự mới. */

async function listGroupOrder() {
  const [rows] = await db.query(
    `SELECT d.group_name AS name, MIN(d.group_rank) AS \`rank\`, COUNT(DISTINCT d.id) AS decks, COUNT(w.id) AS words,
            COALESCE(SUM(d.is_published), 0) AS published
       FROM vocab_decks d LEFT JOIN vocab_words w ON w.deck_id = d.id
      WHERE d.group_name <> ''
      GROUP BY d.group_name`
  );
  return rows
    .map((row) => ({ name: row.name, rank: Number(row.rank), decks: Number(row.decks), words: Number(row.words), published: Number(row.published) }))
    .sort((a, b) => a.rank - b.rank || naturalOrder.compare(a.name, b.name));
}

async function reorderGroups(names) {
  const wanted = [...new Set((Array.isArray(names) ? names : []).map(clean).filter(Boolean))];
  const current = await listGroupOrder();
  const known = new Set(current.map((group) => group.name));
  if (!wanted.length || wanted.some((name) => !known.has(name))) {
    throw new InputError("Danh sách nhóm không còn đúng với dữ liệu. Tải lại trang rồi sắp xếp lại.");
  }
  // Nhóm mới xuất hiện trong lúc đang sắp (không có trong danh sách gửi lên) giữ thứ tự cũ và đứng sau.
  const order = [...wanted, ...current.map((group) => group.name).filter((name) => !wanted.includes(name))];
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    for (const [at, name] of order.entries()) {
      await connection.query("UPDATE vocab_decks SET group_rank = ? WHERE group_name = ?", [(at + 1) * 10, name]);
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  await refreshDuplicates();
  return { groups: order.length };
}

/* ---------- Từ trùng giữa các bài ----------
   Mỗi nhóm từ trùng giữ một bản gốc (dup_of = NULL), các bản còn lại trỏ về nó.
   Tiến độ và dấu sao luôn nằm ở bản gốc, nên học từ đó ở bài nào cũng tính một lần. */

async function mergeProgress(connection, row, targetId) {
  await connection.query(
    `INSERT INTO vocab_progress (user_id, word_id, box, due_at, correct_count, wrong_count, starred)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       due_at = IF(due_at IS NULL OR (VALUES(due_at) IS NOT NULL AND VALUES(box) > box), VALUES(due_at), due_at),
       box = GREATEST(box, VALUES(box)),
       correct_count = correct_count + VALUES(correct_count),
       wrong_count = wrong_count + VALUES(wrong_count),
       starred = GREATEST(starred, VALUES(starred))`,
    [row.user_id, targetId, row.box, row.due_at, row.correct_count, row.wrong_count, row.starred]
  );
}

// Trước khi xoá bản gốc: chuyển tiến độ sang một bản trùng còn lại, kẻo xoá theo.
async function handOverProgress(connection, ids) {
  if (!ids.length) return;
  const [heirs] = await connection.query(
    "SELECT dup_of AS gone, MIN(id) AS heir FROM vocab_words WHERE dup_of IN (?) AND id NOT IN (?) GROUP BY dup_of",
    [ids, ids]
  );
  for (const { gone, heir } of heirs) {
    const [rows] = await connection.query("SELECT * FROM vocab_progress WHERE word_id = ?", [gone]);
    for (const row of rows) await mergeProgress(connection, row, heir);
    await connection.query("UPDATE vocab_words SET dup_of = IF(id = ?, NULL, ?) WHERE dup_of = ?", [heir, heir, gone]);
  }
}

async function recomputeDuplicates() {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.query(
      `SELECT w.id, w.term, w.meaning, w.dup_of, w.sort_order,
              d.id AS deck_id, d.title, d.group_name, d.group_rank, d.is_published
         FROM vocab_words w
         JOIN vocab_decks d ON d.id = w.deck_id`
    );
    // Bài đứng trước trên trang danh sách thì giữ từ, bài đứng sau ẩn bản trùng.
    rows.sort((a, b) => a.group_rank - b.group_rank
      || naturalOrder.compare(a.group_name, b.group_name)
      || naturalOrder.compare(a.title, b.title)
      || a.deck_id - b.deck_id || a.sort_order - b.sort_order || a.id - b.id);
    const found = findDuplicates(rows.map((row) => ({ id: row.id, term: row.term, meaning: row.meaning, published: Boolean(row.is_published) })));

    const changed = rows.filter((row) => row.dup_of !== found.get(row.id));
    for (let at = 0; at < changed.length; at += 500) {
      const chunk = changed.slice(at, at + 500);
      await connection.query(
        `UPDATE vocab_words SET dup_of = CASE id ${"WHEN ? THEN ? ".repeat(chunk.length)}END WHERE id IN (?)`,
        [...chunk.flatMap((row) => [row.id, found.get(row.id)]), chunk.map((row) => row.id)]
      );
    }

    const [stray] = await connection.query(
      `SELECT p.*, w.dup_of AS target
         FROM vocab_progress p
         JOIN vocab_words w ON w.id = p.word_id
        WHERE w.dup_of IS NOT NULL`
    );
    for (const row of stray) {
      await mergeProgress(connection, row, row.target);
      await connection.query("DELETE FROM vocab_progress WHERE user_id = ? AND word_id = ?", [row.user_id, row.word_id]);
    }

    await connection.commit();
    lexicon.at = 0;
    const duplicates = rows.filter((row) => found.get(row.id) !== null).length;
    return { words: rows.length, duplicates, unique: rows.length - duplicates };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

// Bài đã lưu xong rồi; lọc trùng có lỗi thì ghi log, không báo lưu hỏng.
async function refreshDuplicates() {
  try {
    await recomputeDuplicates();
  } catch (error) {
    console.error("[vocab] Chưa lọc lại được từ trùng:", error);
  }
}

const naturalOrder = new Intl.Collator("vi", { numeric: true, sensitivity: "base" });

async function listDecks(userId, { includeHidden = false } = {}) {
  const [rows] = await db.query(
    `SELECT d.id, d.title, d.group_name AS \`group\`, d.group_rank AS \`rank\`, d.is_published AS published,
            COUNT(w.id) AS words,
            COALESCE(SUM(w.id IS NOT NULL AND w.dup_of IS NULL), 0) AS total,
            COALESCE(SUM(p.due_at IS NOT NULL AND p.box >= ?), 0) AS mastered,
            COALESCE(SUM(p.due_at IS NOT NULL), 0) AS studied,
            COALESCE(SUM(p.due_at <= NOW()), 0) AS due
       FROM vocab_decks d
       LEFT JOIN vocab_words w ON w.deck_id = d.id
       LEFT JOIN vocab_progress p ON p.word_id = w.id AND p.user_id = ?
      ${includeHidden ? "" : "WHERE d.is_published = 1"}
      GROUP BY d.id, d.title, d.group_name, d.group_rank, d.is_published`,
    [MASTERED_BOX, userId]
  );
  return rows
    .map((row) => ({
      ...row,
      published: Boolean(row.published),
      words: Number(row.words),
      total: Number(row.total),
      mastered: Number(row.mastered),
      studied: Number(row.studied),
      due: Number(row.due),
    }))
    .sort((a, b) => a.rank - b.rank || naturalOrder.compare(a.group, b.group) || naturalOrder.compare(a.title, b.title));
}

async function getDeck(deckId) {
  const [rows] = await db.query(
    "SELECT id, title, group_name AS `group`, is_published AS published FROM vocab_decks WHERE id = ?",
    [deckId]
  );
  return rows[0] ? { ...rows[0], published: Boolean(rows[0].published) } : null;
}

// Bản gốc thiếu phiên âm hoặc hình thì mượn của bản trùng bên bài khác.
const WORD_COLUMNS = `
  w.id, w.term, w.pos, w.meaning,
  COALESCE(NULLIF(w.example, ''), (SELECT x.example FROM vocab_words x WHERE x.dup_of = w.id AND x.example <> '' ORDER BY x.id LIMIT 1), '') AS example,
  COALESCE(NULLIF(w.ipa, ''), (SELECT x.ipa FROM vocab_words x WHERE x.dup_of = w.id AND x.ipa <> '' ORDER BY x.id LIMIT 1), '') AS ipa,
  COALESCE(NULLIF(w.image_url, ''), (SELECT x.image_url FROM vocab_words x WHERE x.dup_of = w.id AND x.image_url <> '' ORDER BY x.id LIMIT 1), '') AS image,
  COALESCE(p.box, 0) AS box, (p.due_at IS NOT NULL) AS studied,
  COALESCE(p.due_at <= NOW(), 0) AS due, COALESCE(p.starred, 0) AS starred`;
const toWord = (row) => ({ ...row, box: Number(row.box), studied: Boolean(row.studied), due: Boolean(row.due), starred: Boolean(row.starred) });

// Mọi từ của bài, từ nào trùng với bài khác thì có seenIn = tên bài đang giữ bản gốc.
async function wordsOfDeck(deckId, userId) {
  const [rows] = await db.query(
    `SELECT ${WORD_COLUMNS}, cd.title AS seenIn
       FROM vocab_words w
       LEFT JOIN vocab_words c ON c.id = w.dup_of
       LEFT JOIN vocab_decks cd ON cd.id = c.deck_id
       LEFT JOIN vocab_progress p ON p.word_id = COALESCE(c.id, w.id) AND p.user_id = ?
      WHERE w.deck_id = ?
      ORDER BY w.sort_order, w.id`,
    [userId, deckId]
  );
  return rows.map(toWord);
}

// Cho trang sửa bài: đúng những gì đã lưu, đủ cả từ trùng.
async function wordsForEditing(deckId) {
  const [rows] = await db.query(
    "SELECT id, term, ipa, pos, meaning, example, image_url AS image FROM vocab_words WHERE deck_id = ? ORDER BY sort_order, id",
    [deckId]
  );
  return rows;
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
            COALESCE(SUM(p.starred), 0) AS starred,
            COALESCE(SUM(p.due_at IS NOT NULL AND p.wrong_count >= ? AND p.box < ?), 0) AS hard
       FROM vocab_progress p
       JOIN vocab_words w ON w.id = p.word_id
       JOIN vocab_decks d ON d.id = w.deck_id AND d.is_published = 1
      WHERE p.user_id = ?`,
    [MASTERED_BOX, HARD_AFTER_WRONG, MASTERED_BOX, userId]
  );
  return {
    due: Number(row.due),
    mastered: Number(row.mastered),
    starred: Number(row.starred),
    hard: Number(row.hard),
    ...(await activityFor(userId)),
  };
}

/* ---------- Tiến độ ---------- */

// Hẹn ôn tính theo ngày lịch giờ Việt Nam: học hôm nay mà hẹn "1 ngày" thì đến 0 giờ sáng mai là tới hạn,
// nên sáng hôm sau mở lên đã có bài cũ để kiểm tra, không phải chờ tới đúng giờ hôm trước.
const secondsToVietnamMidnight = (now = Date.now()) => 86400 - ((Math.floor(now / 1000) + 7 * 3600) % 86400);
const dueDelaySeconds = (box, now) => (INTERVAL_DAYS[box] === 0 ? 0 : secondsToVietnamMidnight(now) + (INTERVAL_DAYS[box] - 1) * 86400);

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
    const [given] = await connection.query(
      "SELECT id, COALESCE(dup_of, id) AS target FROM vocab_words WHERE id IN (?)",
      [[...results.keys()]]
    );
    if (!given.length) {
      await connection.rollback();
      return 0;
    }
    const byTarget = new Map();
    for (const { id, target } of given) byTarget.set(target, results.get(id) && byTarget.get(target) !== false);
    const [rows] = await connection.query(
      `SELECT w.id, p.box, p.due_at IS NOT NULL AS studied, p.due_at <= NOW() AS due
         FROM vocab_words w
         LEFT JOIN vocab_progress p ON p.word_id = w.id AND p.user_id = ?
        WHERE w.id IN (?)
        ORDER BY w.id
        FOR UPDATE`,
      [userId, [...byTarget.keys()]]
    );

    for (const row of rows) {
      const correct = byTarget.get(row.id);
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
         VALUES (?, ?, ?, NOW() + INTERVAL ? SECOND, ?, ?)
         ON DUPLICATE KEY UPDATE
           box = VALUES(box),
           due_at = ${reschedule ? "VALUES(due_at)" : "due_at"},
           correct_count = correct_count + VALUES(correct_count),
           wrong_count = wrong_count + VALUES(wrong_count)`,
        [userId, row.id, box, dueDelaySeconds(box), correct ? 1 : 0, correct ? 0 : 1]
      );
    }
    await connection.query(
      `INSERT INTO vocab_daily (user_id, study_day, answers, fresh) VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE answers = answers + VALUES(answers), fresh = fresh + VALUES(fresh)`,
      [userId, vietnamDay(), rows.length, rows.filter((row) => !Number(row.studied)).length]
    );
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
     SELECT ?, COALESCE(dup_of, id), ? FROM vocab_words WHERE id = ?
     ON DUPLICATE KEY UPDATE starred = VALUES(starred)`,
    [userId, starred ? 1 : 0, wordId]
  );
  return result.affectedRows > 0;
}

/* ---------- Mỗi ngày: chuỗi ngày học, từ mới, từ hay sai ---------- */

// Ngày tính theo giờ Việt Nam, không phụ thuộc múi giờ của máy chủ.
const vietnamDay = (offset = 0) => new Date(Date.now() + 7 * 3600 * 1000 + offset * 86400000).toISOString().slice(0, 10);

function streakOf(days) {
  // Hôm nay chưa học thì chuỗi vẫn còn nếu hôm qua có học.
  let cursor = days.has(vietnamDay()) ? 0 : -1;
  let streak = 0;
  while (days.has(vietnamDay(cursor))) {
    streak += 1;
    cursor -= 1;
  }
  return streak;
}

async function activityFor(userId) {
  const [rows] = await db.query(
    "SELECT DATE_FORMAT(study_day, '%Y-%m-%d') AS day, answers FROM vocab_daily WHERE user_id = ? AND answers > 0 ORDER BY study_day DESC LIMIT 400",
    [userId]
  );
  const today = rows.find((row) => row.day === vietnamDay());
  return { streak: streakOf(new Set(rows.map((row) => row.day))), today: today ? Number(today.answers) : 0, goal: DAILY_GOAL };
}

// Từ đã làm sai nhiều lần mà chưa thuộc.
async function hardWords(userId, limit = 40) {
  const [rows] = await db.query(
    `SELECT ${WORD_COLUMNS}
       FROM vocab_progress p
       JOIN vocab_words w ON w.id = p.word_id
       JOIN vocab_decks d ON d.id = w.deck_id AND d.is_published = 1
      WHERE p.user_id = ? AND p.due_at IS NOT NULL AND p.wrong_count >= ? AND p.box < ? AND w.dup_of IS NULL
      ORDER BY p.wrong_count DESC, p.correct_count, w.id
      LIMIT ?`,
    [userId, HARD_AFTER_WRONG, MASTERED_BOX, limit]
  );
  return rows.map(toWord);
}

// Những từ kế tiếp học viên chưa học, theo đúng thứ tự nhóm và bài trên trang danh sách.
async function newWords(userId, group, limit = NEW_PER_SESSION) {
  const [rows] = await db.query(
    `SELECT ${WORD_COLUMNS}, d.group_rank AS lane, d.group_name AS grp, d.title AS deckTitle, d.id AS deckId, w.sort_order AS slot
       FROM vocab_words w
       JOIN vocab_decks d ON d.id = w.deck_id AND d.is_published = 1
       LEFT JOIN vocab_progress p ON p.word_id = w.id AND p.user_id = ?
      WHERE w.dup_of IS NULL AND (p.word_id IS NULL OR p.due_at IS NULL)${group === null ? "" : " AND d.group_name = ?"}`,
    group === null ? [userId] : [userId, group]
  );
  rows.sort((a, b) => a.lane - b.lane
    || naturalOrder.compare(a.grp, b.grp)
    || naturalOrder.compare(a.deckTitle, b.deckTitle)
    || a.deckId - b.deckId || a.slot - b.slot || a.id - b.id);
  return {
    words: rows.slice(0, limit).map(({ lane, grp, deckTitle, deckId, slot, ...word }) => toWord(word)),
    remaining: rows.length,
  };
}

/* ---------- Tra từ ---------- */

const fold = (value) => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").toLowerCase();

async function loadLexicon() {
  if (lexicon.rows.length && Date.now() - lexicon.at < 60000) return lexicon.rows;
  const [rows] = await db.query(
    `SELECT w.id, w.term, w.meaning,
            COALESCE(NULLIF(w.ipa, ''), (SELECT x.ipa FROM vocab_words x WHERE x.dup_of = w.id AND x.ipa <> '' ORDER BY x.id LIMIT 1), '') AS ipa,
            d.id AS deckId, d.title, d.group_name AS grp
       FROM vocab_words w
       JOIN vocab_decks d ON d.id = w.deck_id AND d.is_published = 1
      WHERE w.dup_of IS NULL
      ORDER BY d.group_rank, d.id, w.sort_order`
  );
  lexicon = { at: Date.now(), rows: rows.map((row) => ({ ...row, t: fold(row.term), m: fold(row.meaning) })) };
  return lexicon.rows;
}

// Gõ không dấu cũng tìm ra; tìm theo từ tiếng Anh hoặc theo nghĩa tiếng Việt.
async function searchWords(text, limit = 30) {
  const query = fold(clean(text));
  if (query.length < 2) return [];
  const hits = [];
  for (const row of await loadLexicon()) {
    let rank = 9;
    if (row.t === query) rank = 0;
    else if (row.t.startsWith(query)) rank = 1;
    else if (` ${row.t} `.includes(` ${query} `)) rank = 2;
    else if (row.t.includes(query)) rank = 3;
    else if (` ${row.m} `.includes(` ${query} `)) rank = 4;
    else if (row.m.includes(query)) rank = 5;
    if (rank < 9) hits.push([rank, row]);
  }
  hits.sort((a, b) => a[0] - b[0] || a[1].term.length - b[1].term.length);
  return hits.slice(0, limit).map(([, row]) => ({
    id: row.id, term: row.term, ipa: row.ipa, meaning: row.meaning, deckId: row.deckId, deck: row.title, group: row.grp,
  }));
}

/* ---------- Giáo viên xem tiến độ cả lớp ---------- */

async function studentOverview() {
  const [rows] = await db.query(
    `SELECT u.id, u.username, u.email,
            COUNT(*) AS studied,
            SUM(p.box >= ?) AS mastered,
            SUM(p.due_at <= NOW()) AS due,
            SUM(p.correct_count) AS correct,
            SUM(p.wrong_count) AS wrong
       FROM vocab_progress p
       JOIN users u ON u.id = p.user_id
       JOIN vocab_words w ON w.id = p.word_id
       JOIN vocab_decks d ON d.id = w.deck_id AND d.is_published = 1
      WHERE p.due_at IS NOT NULL AND COALESCE(u.role, 'user') NOT IN ('admin', 'teacher')
      GROUP BY u.id, u.username, u.email
      LIMIT 500`,
    [MASTERED_BOX]
  );
  if (!rows.length) return [];
  const [days] = await db.query(
    "SELECT user_id, DATE_FORMAT(study_day, '%Y-%m-%d') AS day, answers FROM vocab_daily WHERE answers > 0 AND user_id IN (?) AND study_day >= ?",
    [rows.map((row) => row.id), vietnamDay(-400)]
  );
  const byUser = new Map();
  for (const { user_id: id, day, answers } of days) {
    const entry = byUser.get(id) || { days: new Set(), last: "", today: 0 };
    entry.days.add(day);
    if (day > entry.last) entry.last = day;
    if (day === vietnamDay()) entry.today = Number(answers);
    byUser.set(id, entry);
  }
  return rows
    .map((row) => {
      const entry = byUser.get(row.id) || { days: new Set(), last: "", today: 0 };
      const answers = Number(row.correct) + Number(row.wrong);
      return {
        id: row.id,
        name: row.username,
        email: row.email,
        studied: Number(row.studied),
        mastered: Number(row.mastered),
        due: Number(row.due),
        accuracy: answers ? Math.round((Number(row.correct) * 100) / answers) : null,
        streak: streakOf(entry.days),
        today: entry.today,
        last: entry.last,
      };
    })
    .sort((a, b) => b.last.localeCompare(a.last) || b.studied - a.studied);
}

module.exports = {
  activityFor,
  InputError,
  MASTERED_BOX,
  NEW_PER_SESSION,
  cleanDeckInput,
  cleanResults,
  deleteDeck,
  dueDelaySeconds,
  dueWords,
  ensureSchema,
  getDeck,
  hardWords,
  listDecks,
  listGroupOrder,
  reorderGroups,
  newWords,
  parsePasted,
  recomputeDuplicates,
  recordResults,
  saveDeck,
  searchWords,
  secondsToVietnamMidnight,
  setStar,
  starredWords,
  streakOf,
  studentOverview,
  summaryFor,
  vietnamDay,
  wordsForEditing,
  wordsOfDeck,
};
