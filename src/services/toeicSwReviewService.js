/**
 * Dữ liệu "review từng phần" cho trang kết quả Speaking & Writing (trình bày giống review LR).
 */
const crypto = require("crypto");
const { GROUPS } = require("../data/sw/catalog");
const lessons = require("../data/sw/lessons");
const rubric = require("../data/sw/criteria");
// Đáp án câu 8–10, suy trực tiếp từ bảng thông tin của từng đề. Các dạng câu khác là câu mở, không có đáp án duy nhất.
const answerKeys = require("../data/sw/answerKeys.json");

const TYPE_LABELS = {
  read_aloud: "Đọc to đoạn văn · 45 giây",
  describe_picture: "Mô tả bức tranh · 30 giây",
  respond_short: "Trả lời ngắn · 15 giây",
  respond_long: "Trả lời dài · 30 giây",
  info_short: "Tra thông tin, trả lời ngắn · 15 giây",
  info_long: "Tra thông tin, tổng hợp · 30 giây",
  opinion: "Trình bày quan điểm · 60 giây",
  write_sentence: "Viết câu theo tranh",
  email: "Trả lời email · 10 phút",
  essay: "Bài luận · 30 phút",
};

const STATUS_LABELS = {
  full: "Đạt điểm tối đa",
  partial: "Chưa đạt tối đa",
  zero: "0 điểm",
  pending: "Đã làm, chờ chấm",
  skipped: "Bỏ qua",
};

const isInfo = (question) => /^info_/.test(question.type);
const normalize = (value) => String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, "");

// Khớp theo cả bộ 3 câu hỏi: nhiều đề có thể trùng một câu chung chung nhưng khác bảng.
function findAnswerSet(infoQuestions) {
  if (infoQuestions.length !== 3) return null;
  const fingerprint = crypto
    .createHash("sha1")
    .update(infoQuestions.map((question) => normalize(question.prompt)).join("|"))
    .digest("hex");
  return answerKeys[fingerprint]?.questions || null;
}

// Số câu → đáp án soạn sẵn (chỉ câu 8–10 của những đề đã có đáp án).
function answerKeysFor(questions) {
  const infoQuestions = [...questions].sort((a, b) => a.no - b.no).filter(isInfo);
  const answerSet = findAnswerSet(infoQuestions);
  return new Map(answerSet ? infoQuestions.map((question, index) => [question.no, answerSet[index]]) : []);
}

function statusOf(question, answered) {
  if (question.score === null) return answered ? "pending" : "skipped";
  if (question.score >= question.task.maxScore) return "full";
  if (question.score > 0) return "partial";
  return answered ? "zero" : "skipped";
}

function requirementOf(question) {
  if (question.type === "email") {
    const match = /Directions?\s*:\s*([\s\S]+)$/i.exec(question.prompt || "");
    return match ? match[1].trim() : "";
  }
  if (question.type === "write_sentence" && question.words) {
    return `Viết MỘT câu tiếng Anh về bức ảnh, dùng cả hai từ: ${question.words}. Được đổi dạng từ và dùng theo thứ tự bất kỳ.`;
  }
  return "";
}

function contextTitleOf(question) {
  if (question.type === "read_aloud") return "Đoạn văn cần đọc";
  if (isInfo(question)) return "Bảng thông tin";
  return "Tình huống";
}

function buildReview(attempt, { assetBase = "", root = "", ai = null } = {}) {
  const graded = attempt.status === "graded";
  const speaking = attempt.skill === "speaking";
  // Điểm tiêu chí chỉ đúng với lần chấm của AI: giáo viên đã chấm lại thì không hiện nữa.
  const rated = graded && Boolean(ai?.autoGraded);
  const skillGroups = GROUPS.filter((group) => group.skill === attempt.skill);

  const questions = [...attempt.questions].sort((a, b) => a.no - b.no);
  const infoQuestions = questions.filter(isInfo);
  const keys = answerKeysFor(questions);
  // Câu 8–10 dùng chung một bảng; nhiều đề chỉ gắn ảnh bảng vào câu 8.
  const sharedImage = infoQuestions.find((question) => question.image)?.image || "";
  const sharedInfo = infoQuestions.find((question) => question.info)?.info || "";

  const parts = [];
  for (const group of skillGroups) {
    const inGroup = questions.filter((question) => question.group?.slug === group.slug);
    if (!inGroup.length) continue;

    const partNumber = skillGroups.indexOf(group) + 1;
    const lesson = lessons[group.slug] || {};
    const items = inGroup.map((question) => {
      const answerText = String(question.answerText || "");
      const answered = speaking ? Boolean(question.hasAudio) : Boolean(answerText.trim());
      const status = statusOf(question, answered);
      const info = isInfo(question);
      const image = info ? question.image || sharedImage : question.image;
      const fromAi = ai?.questions?.[question.no] || {};

      return {
        no: question.no,
        type: question.type,
        partNumber,
        tag: `Phần ${partNumber} · ${group.titleVi}`,
        status,
        statusLabel: STATUS_LABELS[status],
        answered,
        score: question.score,
        maxScore: question.task.maxScore,
        audioUrl: question.audio ? assetBase + question.audio : "",
        imageUrl: image ? assetBase + image : "",
        contextTitle: contextTitleOf(question),
        context: question.text || (info ? question.info || sharedInfo : question.info) || "",
        prompt: question.prompt || "",
        words: question.words || "",
        requirement: requirementOf(question),
        recordingUrl: speaking && question.hasAudio ? `${root}/attempts/${attempt.id}/audio/${question.no}` : "",
        answerText: speaking ? "" : answerText,
        wordCount: answerText.trim() ? answerText.trim().split(/\s+/).length : 0,
        minWords: question.task.minWords || 0,
        key: keys.get(question.no) || null,
        transcript: answered ? fromAi.transcript || "" : "",
        // Chỉ so từng từ với đoạn văn khi bản chép lời được làm mà không cho AI xem đoạn văn.
        readCheck: answered && question.type === "read_aloud" && fromAi.heardBlind === true && Boolean(fromAi.transcript),
        improved: answered ? fromAi.improved || "" : "",
        sample: fromAi.sample || "",
        sampleVi: fromAi.sampleVi || "",
        skills: rated && answered ? rubric.rowsFor(question.type, fromAi.skills, attempt.skill) : [],
        shadowText: !speaking ? "" : question.type === "read_aloud" ? question.text || "" : keys.get(question.no)?.answer || fromAi.sample || "",
        feedback: question.feedback || "",
        source: question.source || null,
        criteria: lesson.criteria || [],
        steps: lesson.steps || [],
        lessonUrl: `${root}/lessons/${group.slug}`,
      };
    });

    const count = (status) => items.filter((item) => item.status === status).length;
    const rows = [];
    for (const item of items) {
      let row = rows.find((candidate) => candidate.type === item.type);
      if (!row) rows.push((row = { type: item.type, label: TYPE_LABELS[item.type] || group.titleVi, items: [] }));
      row.items.push(item);
    }
    for (const row of rows) {
      row.score = row.items.reduce((sum, item) => sum + (item.score || 0), 0);
      row.max = row.items.reduce((sum, item) => sum + item.maxScore, 0);
      row.answered = row.items.filter((item) => item.answered).length;
      row.skipped = row.items.length - row.answered;
    }

    parts.push({
      number: partNumber,
      slug: group.slug,
      title: group.titleVi,
      items,
      rows,
      stats: ["full", "partial", "zero", "pending", "skipped"]
        .map((status) => ({ status, label: STATUS_LABELS[status], count: count(status) }))
        .filter((stat) => stat.count),
      answered: items.filter((item) => item.answered).length,
      score: items.reduce((sum, item) => sum + (item.score || 0), 0),
      max: items.reduce((sum, item) => sum + item.maxScore, 0),
    });
  }

  const answered = parts.reduce((sum, part) => sum + part.answered, 0);
  return {
    available: parts.length > 0,
    graded,
    autoGraded: Boolean(ai?.autoGraded),
    report: rated
      ? rubric.buildReport(attempt.skill, questions.map((question) => ({ type: question.type, ratings: ai.questions?.[question.no]?.skills })))
      : null,
    total: questions.length,
    answered,
    skipped: questions.length - answered,
    parts,
    legend: (graded ? ["full", "partial", "zero", "skipped"] : ["pending", "skipped"])
      .map((status) => ({ status, label: STATUS_LABELS[status] })),
  };
}

module.exports = { answerKeysFor, buildReview };
