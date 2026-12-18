/**
 * Lịch sử học từng ngày và đánh giá tiến bộ. Chỉ là phép tính trên số liệu đã lấy ra, không đụng database.
 *   sessions: [{ id, day: "2026-12-18", at: Date|string, total, correct, scope, label, direction, seconds }]
 *   daily:    [{ day, answers, fresh }]   (bảng vocab_daily: số lượt làm và số từ mới học trong ngày)
 */

const WEEKDAY = ["Chủ nhật", "Thứ hai", "Thứ ba", "Thứ tư", "Thứ năm", "Thứ sáu", "Thứ bảy"];

function addDays(day, offset) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

// Hai bài nộp trong cùng một giây (database chỉ lưu tới giây) thì bài có số thứ tự lớn hơn là bài sau.
const byTime = (a, b) => new Date(a.at) - new Date(b.at) || (a.id ?? a.sid ?? 0) - (b.id ?? b.sid ?? 0);

const percent = (correct, total) => (total ? Math.round((correct * 100) / total) : null);

function dayLabel(day, today) {
  if (day === today) return "Hôm nay";
  if (day === addDays(today, -1)) return "Hôm qua";
  const date = new Date(`${day}T00:00:00Z`);
  return `${WEEKDAY[date.getUTCDay()]}, ${day.slice(8, 10)}/${day.slice(5, 7)}`;
}

function sum(list) {
  const total = list.reduce((all, item) => all + item.total, 0);
  const correct = list.reduce((all, item) => all + item.correct, 0);
  return { count: list.length, total, correct, wrong: total - correct, pct: percent(correct, total) };
}

/** Gộp các bài kiểm tra và số liệu học vào từng ngày, ngày mới nhất ở trên. */
function mergeDays(sessions, daily, today, limit = 60) {
  const days = new Map();
  const entry = (day) => {
    if (!days.has(day)) days.set(day, { day, fresh: 0, answers: 0, quizzes: [] });
    return days.get(day);
  };
  for (const row of daily) {
    if (row.answers > 0 || row.fresh > 0) Object.assign(entry(row.day), { fresh: Number(row.fresh) || 0, answers: Number(row.answers) || 0 });
  }
  for (const session of sessions) entry(session.day).quizzes.push(session);
  return [...days.values()]
    .sort((a, b) => b.day.localeCompare(a.day))
    .slice(0, limit)
    .map((item) => {
      const quizzes = [...item.quizzes].sort((a, b) => byTime(a, b));
      return { ...item, quizzes, label: dayLabel(item.day, today), ...sum(quizzes) };
    });
}

/**
 * Có tiến bộ hay không: so 7 ngày gần nhất với 7 ngày trước đó khi cả hai đều có đủ câu hỏi,
 * chưa đủ thì so bài kiểm tra mới nhất với bài ngay trước nó.
 */
function evaluate(sessions, today, { fixed = 0 } = {}) {
  const done = sessions.filter((session) => session.total > 0).sort((a, b) => byTime(a, b));
  if (!done.length) {
    return { status: "none", tone: "muted", label: "Chưa có dữ liệu", detail: "Hãy làm bài kiểm tra bài cũ đầu tiên, kết quả sẽ được lưu lại để so sánh các ngày với nhau." };
  }
  const recentStart = addDays(today, -6);
  const previousStart = addDays(today, -13);
  const recent = sum(done.filter((session) => session.day >= recentStart && session.day <= today));
  const previous = sum(done.filter((session) => session.day >= previousStart && session.day < recentStart));

  let basis = null;
  let now;
  let before;
  if (recent.count && previous.count && recent.total >= 10 && previous.total >= 10) {
    basis = "week";
    now = recent;
    before = previous;
  } else if (done.length >= 2) {
    basis = "last";
    const [older, latest] = done.slice(-2);
    now = sum([latest]);
    before = sum([older]);
  }
  if (!basis) {
    const only = sum(done);
    return {
      status: "first", tone: "muted", label: "Mới có một bài kiểm tra", current: only,
      detail: `Bài đầu tiên của bạn đúng ${only.pct}% (${only.correct}/${only.total}). Làm thêm vài bài để hệ thống so sánh được tiến bộ.`,
    };
  }

  const delta = now.pct - before.pct;
  let tone;
  let label;
  if (delta >= 10) [tone, label] = ["up", "Tiến bộ rõ rệt"];
  else if (delta >= 3) [tone, label] = ["up", "Đang tiến bộ"];
  else if (delta > -3) [tone, label] = ["flat", now.pct >= 85 ? "Giữ phong độ tốt" : "Đang đi ngang"];
  else if (delta > -10) [tone, label] = ["down", "Hơi giảm"];
  else [tone, label] = ["down", "Đang tụt lại"];

  const sign = delta > 0 ? `+${delta}` : String(delta);
  const subject = basis === "week" ? ["7 ngày qua", "7 ngày trước đó"] : ["bài mới nhất", "bài trước đó"];
  let detail = `${subject[0][0].toUpperCase()}${subject[0].slice(1)} đúng ${now.pct}%, ${subject[1]} đúng ${before.pct}% (${sign} điểm phần trăm).`;
  if (fixed > 0) detail += ` Đã sửa được ${fixed} từ từng làm sai.`;
  detail += {
    up: " Cứ giữ nhịp học đều mỗi ngày nhé.",
    flat: now.pct >= 85 ? " Kết quả ổn định ở mức cao, có thể tăng thêm từ mới mỗi ngày." : " Thử ôn kỹ các từ hay sai trước khi kiểm tra lần sau.",
    down: " Hãy ôn lại các từ sai trước khi học thêm từ mới.",
  }[tone];

  return { status: "ok", basis, tone, label, delta, current: now, previous: before, detail };
}

/** Các bài kiểm tra theo thứ tự thời gian cho biểu đồ đường: mỗi bài một điểm. */
function trend(sessions, limit = 30) {
  return sessions
    .filter((session) => session.total > 0)
    .sort((a, b) => byTime(a, b))
    .slice(-limit)
    .map((session) => ({ id: session.id, day: session.day, pct: percent(session.correct, session.total), correct: session.correct, total: session.total }));
}

/**
 * Từ từng sai nay đã đúng: lần hỏi mới nhất đúng, nhưng trước đó có ít nhất một lần sai.
 * items: [{ wordId, correct, at }]
 */
function fixedWords(items) {
  const byWord = new Map();
  for (const item of [...items].sort((a, b) => byTime(a, b))) {
    const entry = byWord.get(item.wordId) || { wrongBefore: false, last: null };
    if (entry.last !== null && !entry.last) entry.wrongBefore = true;
    entry.last = Boolean(item.correct);
    byWord.set(item.wordId, entry);
  }
  return [...byWord.entries()].filter(([, entry]) => entry.wrongBefore && entry.last).map(([wordId]) => wordId);
}

module.exports = { addDays, dayLabel, evaluate, fixedWords, mergeDays, percent, sum, trend };
