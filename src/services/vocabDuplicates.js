// Tìm từ trùng giữa các bài: cùng từ tiếng Anh VÀ cùng nghĩa.
// Cùng từ mà khác nghĩa (store = cửa hàng / cất trữ) thì giữ cả hai.

const lower = (value) => String(value ?? "").normalize("NFC").toLowerCase();
const squeeze = (value) => value.replace(/\s+/g, " ").trim();

function termKey(term) {
  const whole = squeeze(lower(term).replace(/[’‘`]/g, "'"));
  let key = squeeze(whole.replace(/\([^)]*\)/g, " ").replace(/[^\p{L}\p{N}']+/gu, " "));
  for (let before = null; before !== key; ) {
    before = key;
    key = key
      .replace(/^(?:to|a|an|the|be) (?=\S)/, "")
      .replace(/(?<=\S) (?:sb|sth|smt|someone|somebody|something)$/, "");
  }
  return key || whole;
}

// "hoá" và "hóa" là một chữ, chỉ khác chỗ đặt dấu: đưa dấu thanh về cuối âm tiết rồi mới so.
function syllableKey(syllable) {
  let tone = "";
  const base = syllable.normalize("NFD").replace(/[̣̀́̃̉]/g, (mark) => {
    tone += mark;
    return "";
  });
  // "lý" và "lí", "kỹ" và "kĩ" cũng là một.
  return (base.replace(/^(qu|[bcdđghklmnprstvx]*)y$/, "$1i") + tone).normalize("NFC");
}

const POS_MARK = /^(?:n|v|vt|vi|a|adj|adv|prep|conj|pron|det|phr|phrase|noun|verb|adjective|adverb)$/;

const IPA_BLOCK = /\/[^/]*[ˈˌəɪʊɛæɑɔʃʒθðŋːɜʌɒɡ][^/]*\/|\[[^\]]*[ˈˌəɪʊɛæɑɔʃʒθðŋːɜʌɒɡ][^\]]*\]/g;

// "(v) /ˈpɜːtʃəs/ Mua hàng, sự mua sắm (Verb)" -> [["mua","hàng"], ["mua","sắm"]]
function meaningPhrases(meaning) {
  const text = lower(meaning).replace(IPA_BLOCK, " , ");
  let outside = text.replace(/\([^()]*\)/g, " , ");
  if (!/\p{L}/u.test(outside)) outside = text.replace(/[()]/g, " ");
  return outside
    .split(/[,;/|.+=:!?\n–—-]+|\s+hoặc\s+/)
    .map((part) => squeeze(part.replace(/[^\p{L}\p{N}]+/gu, " ")).replace(/^(?:(?:sự|việc|cái|chiếc|viên|bức|tấm|những|các|một) (?=\S))+/, ""))
    .filter((part) => part && !POS_MARK.test(part))
    .map((part) => part.split(" ").map(syllableKey));
}

function samePhrase(a, b) {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  const shortText = short.join(" ");
  const longText = ` ${long.join(" ")} `;
  if (longText.startsWith(` ${shortText} `)) return true; // "mua" ~ "mua hàng"
  if (short.length < 2) return false;
  if (longText.includes(` ${shortText} `)) return true; // "bảo hành" ~ "giấy bảo hành"
  return long.length <= short.length + 2 && short.every((s) => long.includes(s)); // "ứng viên" ~ "ứng cử viên"
}

const sameMeaning = (a, b) => a.some((left) => b.some((right) => samePhrase(left, right)));
const pictureOnly = (meaning) => squeeze(lower(meaning)) === "(xem hình)";

/**
 * words: [{ id, term, meaning, published }] theo thứ tự ưu tiên (bài hiện trước đứng trước).
 * Trả về Map id -> id của từ được giữ lại, hoặc null nếu chính nó được giữ.
 */
function findDuplicates(words) {
  const kept = new Map(); // khoá từ -> [{ id, members: [các cách ghi nghĩa] }]
  const result = new Map();

  // Bài đang hiện xét trước, để không từ nào học viên đang thấy bị ẩn vì trùng với một bài nháp.
  for (const published of [true, false]) {
    const batch = words.filter((word) => Boolean(word.published) === published);
    for (const word of batch) {
      if (pictureOnly(word.meaning)) continue;
      const key = termKey(word.term);
      const phrases = meaningPhrases(word.meaning);
      const list = kept.get(key) || [];
      const hit = list.find((entry) => entry.members.some((member) => sameMeaning(member, phrases)));
      if (hit) {
        hit.members.push(phrases);
        result.set(word.id, hit.id);
      } else {
        list.push({ id: word.id, members: [phrases] });
        kept.set(key, list);
        result.set(word.id, null);
      }
    }
    // Thẻ chỉ có hình: đã có từ đó rồi thì là trùng, chưa có thì giữ.
    for (const word of batch) {
      if (!pictureOnly(word.meaning)) continue;
      const key = termKey(word.term);
      const list = kept.get(key);
      if (list?.length) result.set(word.id, list[0].id);
      else {
        kept.set(key, [{ id: word.id, members: [] }]);
        result.set(word.id, null);
      }
    }
  }
  return result;
}

module.exports = { findDuplicates, meaningPhrases, termKey };
