/**
 * Tiêu chí ETS áp dụng cho từng dạng câu. AI cho điểm 1–5 từng tiêu chí trong cùng lần chấm bài,
 * trang kết quả gộp lại thành báo cáo năng lực.
 */
const DELIVERY = ["pronunciation", "intonation"];
const LANGUAGE = ["grammar", "vocabulary", "cohesion"];
const SPOKEN = [...DELIVERY, ...LANGUAGE, "content"];

const KEYS = SPOKEN;

const BY_TYPE = {
  read_aloud: DELIVERY,
  describe_picture: [...DELIVERY, ...LANGUAGE],
  respond_short: SPOKEN,
  respond_long: SPOKEN,
  info_short: SPOKEN,
  info_long: SPOKEN,
  opinion: SPOKEN,
  write_sentence: ["grammar", "content"],
  email: [...LANGUAGE, "content"],
  essay: [...LANGUAGE, "content"],
};

const INFO = {
  pronunciation: {
    name: "Phát âm",
    tip: "Nghe đọc mẫu rồi dùng “Luyện nói theo” để nói lại từng câu. Để ý âm cuối (-s, -ed, -t) và trọng âm của từ dài.",
  },
  intonation: {
    name: "Ngữ điệu và trọng âm",
    tip: "Nhấn vào từ mang nghĩa (danh từ, động từ, con số), lên giọng khi đang liệt kê và xuống giọng khi hết câu.",
  },
  grammar: {
    name: "Ngữ pháp",
    tip: "Trước khi nộp hay dừng nói, soát ba lỗi mất điểm nhiều nhất: chia động từ theo chủ ngữ, mạo từ a/an/the, số ít và số nhiều.",
  },
  vocabulary: {
    name: "Từ vựng",
    tip: "Thay good, nice, thing bằng từ cụ thể hơn. Mở bản sửa lỗi của từng câu để xem cách nói tự nhiên hơn cho chính ý của bạn.",
  },
  cohesion: {
    name: "Mạch lạc",
    writingName: "Bố cục và liên kết",
    tip: "Nói hoặc viết xong một ý rồi mới sang ý khác, và nối các ý bằng first, also, because, for example, however.",
  },
  content: {
    name: "Đúng và đủ ý",
    tip: "Đếm xem đề hỏi mấy vế và trả lời đủ từng vế, kèm một lý do hoặc một chi tiết cụ thể.",
  },
};

const nameOf = (key, skill) => (skill === "writing" && INFO[key].writingName) || INFO[key].name;

function levelOf(value) {
  if (value >= 4.25) return { level: "good", label: "Tốt" };
  if (value >= 3.25) return { level: "fair", label: "Khá" };
  if (value >= 2.25) return { level: "mid", label: "Trung bình" };
  return { level: "weak", label: "Cần luyện" };
}

// Chỉ giữ tiêu chí thuộc dạng câu và có điểm hợp lệ 1–5. Trả null nếu không còn gì.
function cleanRatings(type, raw) {
  if (!raw || typeof raw !== "object") return null;
  const ratings = {};
  for (const key of BY_TYPE[type] || []) {
    const value = Math.round(Number(raw[key]));
    if (value >= 1 && value <= 5) ratings[key] = value;
  }
  return Object.keys(ratings).length ? ratings : null;
}

function rowsFor(type, raw, skill) {
  const ratings = cleanRatings(type, raw);
  if (!ratings) return [];
  return Object.entries(ratings).map(([key, value]) => ({ key, name: nameOf(key, skill), value, ...levelOf(value) }));
}

/** Gộp điểm tiêu chí của các câu thành báo cáo cho cả bài. entries: [{ type, ratings }]. */
function buildReport(skill, entries) {
  const sums = new Map();
  let questions = 0;
  for (const entry of entries) {
    const ratings = cleanRatings(entry.type, entry.ratings);
    if (!ratings) continue;
    questions += 1;
    for (const [key, value] of Object.entries(ratings)) {
      const sum = sums.get(key) || { total: 0, count: 0 };
      sum.total += value;
      sum.count += 1;
      sums.set(key, sum);
    }
  }
  if (!questions) return null;

  const rows = KEYS.filter((key) => sums.has(key)).map((key) => {
    const average = Math.round((sums.get(key).total / sums.get(key).count) * 10) / 10;
    return { key, name: nameOf(key, skill), average, ...levelOf(average) };
  });
  const weakest = rows.reduce((low, row) => (!low || row.average < low.average ? row : low), null);
  return {
    questions,
    rows,
    focus: weakest.average < 4.25 ? { name: weakest.name, tip: INFO[weakest.key].tip } : null,
  };
}

module.exports = { BY_TYPE, KEYS, buildReport, cleanRatings, rowsFor };
