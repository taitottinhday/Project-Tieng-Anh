/**
 * "Hôm nay": gom việc cần làm trong ngày (từ mới theo lộ trình, bài cũ cần kiểm tra) cho trang Hôm nay
 * và cho nội dung thông báo đẩy.
 */
const db = require("../config/db");
const vocab = require("./vocabService");
const quiz = require("./vocabQuizService");
const push = require("./pushService");
const { buildPath, describeMission, missionFor } = require("./vocabPlan");

async function freshToday(userId) {
  const [[row]] = await db.query(
    "SELECT COALESCE(SUM(fresh), 0) AS fresh FROM vocab_daily WHERE user_id = ? AND study_day = ?",
    [userId, vocab.vietnamDay()]
  );
  return Number(row?.fresh || 0);
}

async function ensureSchemas() {
  await Promise.all([vocab.ensureSchema(), quiz.ensureSchema(), push.ensureSchema()]);
}

/** Mọi số liệu của hôm nay cho một người học. */
async function snapshot(userId) {
  await ensureSchemas();
  const [decks, activity, due, reminder, fresh, quizzes] = await Promise.all([
    vocab.listDecks(userId),
    vocab.activityFor(userId),
    quiz.countDue(userId),
    push.getReminder(userId),
    freshToday(userId),
    quiz.quizToday(userId),
  ]);
  const path = buildPath(decks);
  const mission = missionFor(path, { target: reminder.newPerDay, freshToday: fresh });
  return {
    day: vocab.vietnamDay(),
    streak: activity.streak,
    answersToday: activity.today,
    goal: activity.goal,
    due,
    path,
    mission,
    quizzesToday: quizzes.doneToday,
    lastQuiz: quizzes.last,
    reminder,
  };
}

const plural = (count, noun) => `${count} ${noun}`;

/**
 * Nội dung thông báo. kind: "daily" (đúng giờ nhắc) hoặc "followup" (nhắc lại buổi tối nếu chưa học gì).
 * Trả về null khi không còn việc gì để nhắc.
 */
function composeMessage(snap, kind) {
  const need = snap.mission.need;
  const due = snap.due;
  if (!need && !due) return null;

  const fresh = need ? `học ${plural(need, "từ mới")} (${describeMission(snap.mission)})` : "";
  const old = due ? `kiểm tra bài cũ ${plural(due, "từ")}` : "";
  const work = [fresh, old].filter(Boolean).join(" và ");
  const sentence = `${work.charAt(0).toUpperCase()}${work.slice(1)}.`;
  const badge = Math.min(99, need + due);
  const base = { url: "vocab/today?from=push", badge };

  if (kind === "followup") {
    if (snap.answersToday > 0 || snap.quizzesToday > 0) return null; // đã học trong ngày thì không làm phiền nữa
    return {
      ...base,
      tag: "vocab-again",
      title: "Hôm nay bạn chưa học từ vựng",
      body: snap.streak > 0 ? `Học ngay để giữ chuỗi ${snap.streak} ngày. ${sentence}` : sentence,
    };
  }
  return {
    ...base,
    tag: "vocab-daily",
    title: need && due ? "Hôm nay: từ mới và bài cũ" : need ? "Hôm nay học từ mới" : "Đến giờ kiểm tra bài cũ",
    body: sentence,
  };
}

async function buildReminder(userId, kind) {
  return composeMessage(await snapshot(userId), kind);
}

module.exports = { buildReminder, composeMessage, snapshot };
