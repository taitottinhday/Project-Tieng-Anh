/**
 * Chấm bài kiểm tra gõ từ vựng: Anh → Việt (hiện từ tiếng Anh, gõ nghĩa) và Việt → Anh (hiện nghĩa, gõ từ tiếng Anh).
 * Chỉ dùng chữ thuần, không đụng database, nên chạy và kiểm thử riêng được.
 * Nghĩa tiếng Việt chấm theo nghĩa chứ không bắt đúng từng chữ: bỏ dấu, dấu kiểu cũ/mới (hòa/hoà), và các từ cùng nghĩa
 * trong data/viSynonyms.js ("vứt đi" cho "ném đi"). Những câu còn lại do vocabJudge.js (AI) xét ở bước nộp bài.
 */
const { GROUPS: SYNONYM_GROUPS } = require("../data/viSynonyms");

const fold = (value) => String(value ?? "")
  .normalize("NFD")
  .replace(/[\u0300-\u036f]/g, "")
  .replace(/đ/g, "d")
  .replace(/Đ/g, "D")
  .toLowerCase();

// "sb", "sth", "one's"...: người học gõ "somebody" hay "sb" đều đúng, nên bỏ hết khi so.
const PLACEHOLDER = /(^|[^\p{L}])(?:sb|smb|s\.o\.?|someone|somebody|sth|smt|s\.t\.?|something|oneself|one's|someone's|somebody's)(?=$|[^\p{L}])/giu;
const POS_ONLY = /^(?:n|v|vt|vi|a|adj|adv|prep|conj|pron|det|phr|phrv|phrase|phrasal|idiom|num|noun|verb|adjective|adverb|np|vp)$/i;
const FILLER = /^(?:sự|việc|cái|con|người|một|các|những|được|bị|là)\s+/u;

function squash(text) {
  return String(text ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’‘`´]/g, "'")
    .replace(PLACEHOLDER, "$1 ")
    .replace(PLACEHOLDER, "$1 ")
    .replace(/[^\p{L}\p{N}' ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Dạng so sánh: không phân biệt hoa thường, dấu câu; "to" ở đầu có hay không đều được.
const norm = (text) => squash(text).replace(/^to /, "");

/* ---------- Cùng nghĩa (tiếng Việt) ---------- */

// Dấu thanh kiểu cũ và kiểu mới là một: hòa/hoà, thủy/thuỷ, khỏe/khoẻ. Áp cho cả hai vế nên "quý" vẫn khớp với "quý".
const OLD_TONE = [["oà", "òa"], ["oá", "óa"], ["oả", "ỏa"], ["oã", "õa"], ["oạ", "ọa"], ["oè", "òe"], ["oé", "óe"], ["oẻ", "ỏe"], ["oẽ", "õe"], ["oẹ", "ọe"],
  ["uý", "úy"], ["uỳ", "ùy"], ["uỷ", "ủy"], ["uỹ", "ũy"], ["uỵ", "ụy"]];
const viTone = (text) => OLD_TONE.reduce((value, [from, to]) => value.split(from).join(to), String(text));

// Cụm từ cùng nghĩa → dạng chuẩn. Một bản có dấu, một bản đã bỏ dấu (cho người học gõ không dấu).
function synonymMaps() {
  const accented = new Map();
  const plain = new Map();
  const plainClash = new Set();
  for (const group of SYNONYM_GROUPS) {
    const head = viTone(squash(group[0]));
    for (const phrase of group) {
      accented.set(viTone(squash(phrase)), head);
      const key = fold(viTone(squash(phrase)));
      if (plain.has(key) && plain.get(key) !== fold(head)) plainClash.add(key);
      plain.set(key, fold(head));
    }
  }
  for (const key of plainClash) plain.delete(key); // bỏ dấu mà trùng chữ với từ khác nhóm thì không tự gộp
  return { accented, plain };
}
const SYNONYMS = synonymMaps();

function canonical(text, map) {
  const tokens = text.split(" ").filter(Boolean);
  const out = [];
  for (let i = 0; i < tokens.length;) {
    let used = 0;
    for (let len = Math.min(3, tokens.length - i); len >= 1; len -= 1) {
      const phrase = tokens.slice(i, i + len).join(" ");
      if (map.has(phrase)) {
        out.push(map.get(phrase));
        used = len;
        break;
      }
    }
    if (!used) {
      out.push(tokens[i]);
      used = 1;
    }
    i += used;
  }
  return out.join(" ");
}

const sameMeaning = (answer, target, plain) => {
  const a = viTone(answer);
  const b = viTone(target);
  if (canonical(a, SYNONYMS.accented) === canonical(b, SYNONYMS.accented)) return true;
  return plain && canonical(fold(a), SYNONYMS.plain) === canonical(fold(b), SYNONYMS.plain);
};

// Khoảng cách chỉnh sửa có hoán vị hai chữ kề nhau ("recieve" → "receive" tính một lỗi).
function editDistance(a, b, limit = 2) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  const rows = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j += 1) rows[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
    }
  }
  return rows[a.length][b.length];
}

/* ---------- Nghĩa tiếng Việt ---------- */

const isEnglishToken = (token) => /^[A-Za-z0-9'’".,!?;:()\-]+$/.test(token);

// Ô "nghĩa" của giáo viên đôi khi kèm câu ví dụ: "Sắp xếp The chairs have been arranged in rows Những chiếc ghế...".
// Phần cần hỏi chỉ là nghĩa, đứng trước câu tiếng Anh đầu tiên.
function glossOf(meaning) {
  const text = String(meaning ?? "").normalize("NFC").replace(/\s+/g, " ").trim();
  const tokens = text.split(" ");
  for (let i = 1; i + 2 < tokens.length; i += 1) {
    const chunk = tokens.slice(i, i + 3);
    // Câu ví dụ thật có chữ thường ("A woman is..."), còn "IT Support Team" chỉ là tên riêng nằm trong nghĩa.
    if (/^[A-Z][A-Za-z'’-]*$/.test(tokens[i]) && chunk.every(isEnglishToken) && chunk.some((token) => /^[a-z][a-z'’-]*[,.]?$/.test(token))) {
      return tokens.slice(0, i).join(" ").replace(/[,;:\s]+$/u, "");
    }
  }
  return text;
}

// Các cách trả lời đúng cho một nghĩa: "bà con, họ hàng" nhận "bà con", "họ hàng" hoặc cả hai.
function glossVariants(meaning) {
  const gloss = glossOf(meaning);
  const found = [];
  const add = (value) => {
    const cleaned = value.replace(/\s+/g, " ").trim();
    if (!cleaned) return;
    found.push(cleaned);
    const bare = cleaned.replace(FILLER, "");
    if (bare !== cleaned && bare) found.push(bare);
  };
  add(gloss);
  for (const piece of gloss.split(/[,;/]|\s+-\s+|\bhoặc\b/u)) {
    add(piece);
    add(piece.replace(/\([^)]*\)/g, " "));
    add(piece.replace(/[()]/g, " "));
  }
  return unique(found);
}

/* ---------- Từ tiếng Anh ---------- */

function termVariants(term) {
  const text = String(term ?? "").normalize("NFC").split("≠")[0]
    .replace(/(^|[\s(])(?:\/[^/\s](?:[^/]*[^/\s])?\/|\[[^\]]+\])(?=$|[\s)=,.;~])/g, "$1 ")
    .replace(/\+\s*to\s+v(?:-?ing)?\b/gi, " ")
    .replace(/\+\s*(?:v-?ing|n|v|adj|o|s)\b/gi, " ");
  const found = [];
  for (const alt of text.split(/\s*[=~]\s*/)) {
    const pieces = /\s\/\s|[;]/.test(alt) || /^[\p{L}'-]{2,}\/[\p{L}'-]{2,}$/u.test(alt.trim()) ? alt.split(/\s*\/\s*|;/) : [alt];
    for (const piece of pieces) {
      found.push(piece.replace(/\([^)]*\)/g, " "));
      // "(be) in charge of": có hay không phần trong ngoặc đều đúng. Ngoặc chỉ ghi từ loại như "(v)" thì bỏ.
      found.push(piece.replace(/\(([^()]*)\)/g, (whole, inside) => {
        const parts = inside.split(/[\s,./&+;-]+/).filter(Boolean);
        return parts.every((part) => POS_ONLY.test(part)) ? " " : ` ${inside} `;
      }));
    }
  }
  const variants = unique(found.map((value) => value.replace(/\s+/g, " ").trim()).filter((value) => /\p{L}/u.test(value)));
  return variants.length ? variants : [String(term ?? "").trim()];
}

function unique(values) {
  const seen = new Set();
  return values.filter((value) => {
    const key = norm(value);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/* ---------- Hiện câu hỏi ---------- */

// Gợi ý nhẹ cho câu Việt → Anh: số từ và số chữ cái, không lộ chữ nào.
function lengthHint(term) {
  const first = norm(termVariants(term)[0] || "");
  const words = first.split(" ").filter(Boolean);
  if (!words.length) return "";
  const letters = words.join("").replace(/[^\p{L}]/gu, "").length;
  return words.length > 1 ? `${words.length} từ · ${letters} chữ cái` : `${letters} chữ cái`;
}

// Nghĩa dùng làm đề bài Việt → Anh: bỏ ví dụ tiếng Anh, và che từ đáp án nếu nó vẫn nằm trong nghĩa.
function promptMeaning(word) {
  let text = glossOf(word.meaning);
  for (const variant of termVariants(word.term)) {
    // "mix-up" và "mix up" là một: dấu gạch nối hay khoảng trắng đều bị che.
    const parts = variant.split(/[^\p{L}\p{N}']+/u).filter(Boolean).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    if (parts.join("").length < 3) continue;
    text = text.replace(new RegExp(`(^|[^\\p{L}])${parts.join("[^\\p{L}\\p{N}]+")}(?=$|[^\\p{L}])`, "giu"), "$1___");
  }
  return text;
}

/* ---------- Chấm ---------- */

// english: đáp án là từ tiếng Anh, nên "to" đầu câu bỏ được. Với nghĩa tiếng Việt thì không bỏ, nếu không "tổ chức" gõ không dấu thành
// "to chuc" sẽ bị cắt mất chữ "to" và chấm sai.
function bestMatch(typed, variants, { allowTypos, english }) {
  const prep = english ? norm : squash;
  const answer = prep(typed);
  const flat = fold(answer);
  const plain = answer === flat; // chỉ chấp nhận "thiếu dấu" khi người học không gõ dấu nào, gõ sai dấu vẫn là sai
  let best = null;
  const rank = { exact: 4, accents: 3, meaning: 2, typo: 1 };
  for (const variant of variants) {
    const target = prep(variant);
    if (!target) continue;
    let level = null;
    if (answer === target || (!english && viTone(answer) === viTone(target))) level = "exact";
    else if (plain && flat === fold(target)) level = "accents";
    else if (!english && sameMeaning(answer, target, plain)) level = "meaning";
    else if (allowTypos && flat.length >= 6 && editDistance(flat, fold(target), 1) <= 1) level = "typo";
    if (level && (!best || rank[level] > rank[best])) best = level;
  }
  return best;
}

// Gõ nhiều nghĩa một lượt ("bà con, họ hàng") thì từng nghĩa phải đúng.
function typedPieces(text) {
  const pieces = String(text).split(/[,;/]/).map((piece) => piece.trim()).filter(Boolean);
  return pieces.length > 1 ? pieces : [String(text).trim()];
}

/**
 * dir: "en2vi" (hiện từ tiếng Anh, gõ nghĩa) hoặc "vi2en" (hiện nghĩa, gõ từ tiếng Anh).
 * Trả về { correct, note, expected }.
 *   note: "" | "blank" | "accents" (thiếu dấu, vẫn đúng) | "typo" (sai một chữ, vẫn đúng) | "meaning" (từ cùng nghĩa, vẫn đúng)
 */
function gradeTyped(dir, word, typed) {
  const text = String(typed ?? "").normalize("NFC").trim().slice(0, 300);
  const expected = dir === "vi2en" ? termVariants(word.term)[0] : glossOf(word.meaning);
  if (!norm(text)) return { correct: false, note: "blank", expected };

  const variants = dir === "vi2en" ? termVariants(word.term) : glossVariants(word.meaning);
  const options = { allowTypos: true, english: dir === "vi2en" };
  const pieces = dir === "vi2en" ? [text] : typedPieces(text);
  const levels = [];
  const whole = bestMatch(text, variants, options);
  if (whole) levels.push(whole);
  else for (const piece of pieces) levels.push(bestMatch(piece, variants, options));

  if (!levels.length || levels.some((level) => !level)) return { correct: false, note: "", expected };
  const note = levels.includes("meaning") ? "meaning" : levels.includes("typo") ? "typo" : levels.includes("accents") ? "accents" : "";
  return { correct: true, note, expected };
}

module.exports = { editDistance, fold, glossOf, glossVariants, gradeTyped, lengthHint, norm, promptMeaning, termVariants };
