/**
 * Tách câu ví dụ ra khỏi phần nghĩa của một từ.
 *
 * Nguồn dữ liệu hay dán cả nghĩa lẫn ví dụ vào một ô, theo hai kiểu:
 *   1. "bỏ bê, thờ ơ. Ex: It is an increasing trend ..."        (nhãn Ex:/Example:)
 *   2. "Sắp xếp The chairs have been arranged in rows Những chiếc ghế ..."   (nghĩa, câu Anh, câu dịch liền nhau)
 * splitExample trả về { meaning, example }. Câu ví dụ gồm câu tiếng Anh và (nếu có) bản dịch tiếng Việt,
 * ngăn cách nhau bằng một dấu xuống dòng. Không chắc chắn thì giữ nguyên, không đoán.
 */
const VIETNAMESE = /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/i;
const MARKER = /(?:^|[\s.;:,])(?:Ex|Eg|E\.g|Examples?|Ví dụ|VD)\s*[:：]\s*/i;
const MIN_SENTENCE_WORDS = 4;
// Từ tiếng Việt thường mở đầu câu mà không có dấu, nên dễ bị nhầm là tiếng Anh.
const PLAIN_VIETNAMESE_STARTERS = new Set(["hai", "ba", "con", "anh", "em", "ong", "bao", "mai", "hoa", "lan"]);
const MAX_EXAMPLE = 900;

const words = (text) => String(text || "").trim().split(/\s+/).filter(Boolean);
const isVietnamese = (word) => VIETNAMESE.test(word);
// Từ "thuần Anh": chỉ chữ Latin không dấu, có ít nhất một chữ cái (số đứng riêng không tính).
const isEnglish = (word) => /^[A-Za-z0-9'’"“”()\[\],.;:!?\-\/&%$]+$/.test(word) && /[A-Za-z]/.test(word);
const endsSentence = (word) => /[.!?]["'”’)]*$/.test(word);
const capitalised = (word) => /^["'“(]?[A-Z]/.test(word) && !/^I(?:['’]|$)/.test(word);

/** Chia một chuỗi "câu Anh + bản dịch Việt" thành hai phần. */
function splitEnglishVietnamese(text) {
  const list = words(text);
  const firstVietnamese = list.findIndex(isVietnamese);
  if (firstVietnamese === -1) return { en: list.join(" "), vi: "" };
  if (firstVietnamese === 0) return { en: "", vi: list.join(" ") };
  let cut = firstVietnamese;
  while (cut > 0 && isEnglish(list[cut - 1]) && !isVietnamese(list[cut - 1])) cut -= 1;
  // Bản dịch bắt đầu bằng từ Việt không dấu ("Hai người...", "Con tàu...") sẽ lọt vào phần Anh: nếu trong đoạn Anh có
  // một từ như vậy viết hoa, đứng sau chữ đầu câu và chỉ còn vài từ nữa là tới chữ Việt có dấu thì cắt từ đó.
  let end = firstVietnamese;
  for (let at = Math.max(cut, 1); at < firstVietnamese; at += 1) {
    if (firstVietnamese - at <= 5 && capitalised(list[at]) && PLAIN_VIETNAMESE_STARTERS.has(list[at].toLowerCase())) {
      end = at;
      break;
    }
  }
  // Chữ số đứng cuối câu Anh ("... containers 1 người phụ nữ ...") là của bản dịch ("1 người").
  while (end > 1 && /^\d+$/.test(list[end - 1])) end -= 1;
  const en = list.slice(0, end).join(" ");
  const vi = list.slice(end).join(" ");
  return { en, vi };
}

const joinExample = ({ en, vi }) => [en, vi].filter(Boolean).join("\n").slice(0, MAX_EXAMPLE);

function splitExample(meaning) {
  const text = String(meaning || "").replace(/\s+/g, " ").trim();
  if (!text) return { meaning: "", example: "" };

  // Kiểu 1: có nhãn Ex:/Example:
  const marker = MARKER.exec(text);
  if (marker) {
    const before = text.slice(0, marker.index).replace(/[\s.;:,]+$/, "").trim();
    const after = text.slice(marker.index + marker[0].length).trim();
    if (before && after) return { meaning: before, example: joinExample(splitEnglishVietnamese(after)) };
    return { meaning: text, example: "" };
  }

  // Kiểu 2: nghĩa tiếng Việt, rồi một câu Anh viết hoa chữ đầu (từ MIN_SENTENCE_WORDS từ trở lên), rồi bản dịch.
  const list = words(text);
  for (let start = 1; start < list.length; start += 1) {
    if (!capitalised(list[start]) || !isEnglish(list[start])) continue;
    if (!list.slice(0, start).some(isVietnamese)) continue;
    let stop = start;
    while (stop < list.length && isEnglish(list[stop]) && !isVietnamese(list[stop])) stop += 1;
    if (stop - start < MIN_SENTENCE_WORDS) continue;
    const prefix = list.slice(0, start).join(" ").replace(/[\s.;:,]+$/, "");
    if (!prefix) continue;
    return { meaning: prefix, example: joinExample(splitEnglishVietnamese(list.slice(start).join(" "))) };
  }
  return { meaning: text, example: "" };
}

module.exports = { splitExample, splitEnglishVietnamese, MAX_EXAMPLE };
