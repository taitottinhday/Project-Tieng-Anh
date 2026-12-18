const express = require("express");
const router = express.Router();
const { normalizeLocalPath } = require("../utils/safeRedirect");
router.param("classId", (req, res, next, value) => (/^\d{1,12}$/.test(String(value)) ? next() : res.status(404).send("Không tìm thấy trang.")));
router.param("postId", (req, res, next, value) => (/^\d{1,12}$/.test(String(value)) ? next() : res.status(404).send("Không tìm thấy trang.")));
const renderWithLayout = require("../utils/renderHelper");
const ensureSchemaReady = require("../middleware/ensureSchemaReady");
const { isLoggedIn, refreshSessionUser, redirectToRoleLogin } = require("./auth");
const studentPracticeController = require("../controllers/studentPracticeController");
const studentDictationController = require("../controllers/studentDictationController");
const studentProfileController = require("../controllers/studentProfileController");
const {
  getStudentCourseCards,
  getStudentCourseDetail,
  getStudentCoursePlayer,
} = require("../data/studentCourseCatalog");
const { getStudentCourseHubData } = require("../data/courseSalesCatalog");
const {
  syncStudentProfileFromUser,
  uploadStudentSubmissionFiles,
} = require("../services/platformSupport");
const {
  getStudentClassroomFeed,
  getStudentClassroomList,
  getStudentPostDetail,
  markStudentSubmissionComplete,
  saveStudentSubmission,
} = require("../services/classroomService");
const {
  createConsultationRequest,
  listStudentConsultations,
} = require("../services/consultationService");
const {
  getStudentNotificationById,
  markStudentNotificationsRead,
  markStudentNotificationReadById,
  markAllStudentNotificationsRead,
} = require("../services/studentNotificationService");
const {
  findStudentOpenEnrollment,
  listStudentActiveSchedules,
} = require("../services/studentEnrollmentService");
const { resolvePublicErrorMessage, sendPublicError } = require("../utils/publicError");

router.use(ensureSchemaReady);

async function isStudent(req, res, next) {
  try {
    const sessionUser = await refreshSessionUser(req);
    const role = sessionUser?.role;

    if (!role || role === "admin" || role === "teacher") {
      return redirectToRoleLogin(req, res, "user");
    }

    return next();
  } catch (error) {
    console.error("isStudent refresh error:", error);
    const role = req.session?.user?.role;

    if (!role || role === "admin" || role === "teacher") {
      return redirectToRoleLogin(req, res, "user");
    }

    return next();
  }
}

async function getCurrentStudent(req) {
  return syncStudentProfileFromUser(req.session?.user);
}

function handleStudentUpload(middleware) {
  return (req, res, next) => {
    middleware(req, res, (err) => {
      if (err) {
        req.flash("error_msg", resolvePublicErrorMessage(err, "Không thể tải tệp nộp bài lúc này."));
        return res.redirect(req.baseUrl + `/classroom/${req.params.classId}/posts/${req.params.postId}`);
      }

      return next();
    });
  };
}

function getSafeBaseUrl(res) {
  return res.locals.baseUrl || "";
}

function getStudentCourseComments(req, slug) {
  const commentsBySlug = req.session?.studentCourseComments || {};
  const comments = commentsBySlug[slug];
  return Array.isArray(comments) ? comments : [];
}

function buildStudentFeedbackTargets(schedules = []) {
  return schedules
    .filter((item) => Number(item.class_id || 0) > 0 && Number(item.teacher_id || 0) > 0)
    .map((item) => ({
      key: `${Number(item.class_id)}:${Number(item.teacher_id)}`,
      classId: Number(item.class_id),
      classCode: item.class_code || "",
      courseName: item.course_name || "",
      teacherId: Number(item.teacher_id),
      teacherName: item.teacher_name || "",
      scheduleText: item.schedule_text || "",
    }));
}

function getLatestConsultationActivity(item = {}) {
  const responseTimes = Array.isArray(item.responses)
    ? item.responses
        .map((response) => new Date(response.created_at || 0).getTime())
        .filter((value) => Number.isFinite(value))
    : [];
  const fallbackTimes = [
    new Date(item.contacted_at || 0).getTime(),
    new Date(item.updated_at || 0).getTime(),
    new Date(item.created_at || 0).getTime(),
  ].filter((value) => Number.isFinite(value));

  return Math.max(0, ...responseTimes, ...fallbackTimes);
}

const FEEDBACK_GOAL_DEFINITIONS = Object.freeze([
  { key: "teacher_feedback", label: "Góp ý về giáo viên" },
  { key: "student_experience", label: "Góp ý trải nghiệm học tập" },
  { key: "content_request", label: "Đề xuất nội dung mới" },
  { key: "schedule_feedback", label: "Phản hồi lịch học" },
  { key: "bug_report", label: "Báo lỗi trong quá trình sử dụng" },
]);

const FEEDBACK_GOAL_LABEL_BY_KEY = Object.freeze(
  FEEDBACK_GOAL_DEFINITIONS.reduce((accumulator, item) => {
    accumulator[item.key] = item.label;
    return accumulator;
  }, {})
);

const TEACHER_FEEDBACK_RATING_DEFINITIONS = Object.freeze([
  { key: "very_satisfied", label: "Rất hài lòng" },
  { key: "satisfied", label: "Hài lòng" },
  { key: "needs_improvement", label: "Cần cải thiện thêm" },
]);

const TEACHER_FEEDBACK_RATING_LABEL_BY_KEY = Object.freeze(
  TEACHER_FEEDBACK_RATING_DEFINITIONS.reduce((accumulator, item) => {
    accumulator[item.key] = item.label;
    return accumulator;
  }, {})
);

function normalizeFeedbackGoalKey(value) {
  const normalizedKey = String(value || "").trim();
  return FEEDBACK_GOAL_LABEL_BY_KEY[normalizedKey] ? normalizedKey : "";
}

function normalizeTeacherFeedbackRatingKey(value) {
  const normalizedKey = String(value || "").trim();
  return TEACHER_FEEDBACK_RATING_LABEL_BY_KEY[normalizedKey] ? normalizedKey : "";
}

router.use("/schedule", isLoggedIn, isStudent, async (req, res, next) => {
  if (req.method !== "GET" || (req.path !== "/" && req.path !== "")) {
    return next();
  }

  try {
    const student = await getCurrentStudent(req);
    const schedules = student?.id ? await listStudentActiveSchedules(student.id) : [];
    const openEnrollment = await findStudentOpenEnrollment({
      studentId: student?.id || 0,
      userId: Number(req.session?.user?.id || 0),
      email: req.session?.user?.email || student?.email || "",
    });

    return renderWithLayout(res, "student-schedule", {
      title: "Thời khóa biểu học viên",
      student,
      schedules,
      pendingEnrollment:
        openEnrollment && openEnrollment.enrollment_status === "pending" ? openEnrollment : null,
    });
  } catch (err) {
    console.error("student schedule error:", err);
    return sendPublicError(res, err, 500, "Không thể tải thời khóa biểu lúc này.");
  }
});

router.get("/login", (req, res) => {
  return res.redirect((res.locals.baseUrl || "") + "/login");
});

router.post("/notifications/read-all", isLoggedIn, isStudent, express.urlencoded({ extended: true }), async (req, res) => {
  try {
    await markAllStudentNotificationsRead(req.session?.user?.id || 0);
    const redirectPath = String(req.body.redirect || "").trim();
    const safeRedirect = normalizeLocalPath(redirectPath) || "/";
    return res.redirect((res.locals.baseUrl || "") + safeRedirect);
  } catch (error) {
    console.error("student notifications read-all error:", error);
    req.flash("error_msg", "Không thể cập nhật trạng thái thông báo lúc này.");
    return res.redirect((res.locals.baseUrl || "") + "/");
  }
});

router.get("/notifications/:notificationId/open", isLoggedIn, isStudent, async (req, res) => {
  try {
    const userId = Number(req.session?.user?.id || 0);
    const notificationId = Number(req.params.notificationId || 0);
    const notification = await getStudentNotificationById(userId, notificationId);

    if (notification) {
      await markStudentNotificationReadById(userId, notificationId);

      if (notification.href) {
        return res.redirect((res.locals.baseUrl || "") + notification.href);
      }
    }

    return res.redirect((res.locals.baseUrl || "") + "/");
  } catch (error) {
    console.error("student notification open error:", error);
    req.flash("error_msg", "Không thể mở thông báo lúc này.");
    return res.redirect((res.locals.baseUrl || "") + "/");
  }
});

router.post("/mailbox/notifications/read-all", isLoggedIn, isStudent, express.urlencoded({ extended: true }), async (req, res) => {
  try {
    await markStudentNotificationsRead(req.session?.user?.id || 0, {
      href: "/student/mailbox",
    });
    const redirectPath = String(req.body.redirect || "").trim();
    const safeRedirect = normalizeLocalPath(redirectPath) || "/student/mailbox";
    return res.redirect((res.locals.baseUrl || "") + safeRedirect);
  } catch (error) {
    console.error("student mailbox notifications read-all error:", error);
    req.flash("error_msg", "Không thể cập nhật trạng thái hộp thư lúc này.");
    return res.redirect((res.locals.baseUrl || "") + "/student/mailbox");
  }
});

router.get("/courses", isLoggedIn, isStudent, async (req, res) => {
  try {
    renderWithLayout(res, "student-course-hub", {
      title: "Khóa học học viên",
      courseHub: await getStudentCourseHubData(getSafeBaseUrl(res)),
    });
  } catch (err) {
    console.error("student course hub error:", err);
    return sendPublicError(res, err, 500, "Không thể tải danh sách khóa học lúc này.");
  }
});

router.get("/courses/video-bai-giang", isLoggedIn, isStudent, (req, res) => {
  renderWithLayout(res, "student-courses", {
    title: "Video bài giảng",
    courseCards: getStudentCourseCards(getSafeBaseUrl(res)),
  });
});

router.get("/courses/:slug/learn", isLoggedIn, isStudent, (req, res) => {
  const coursePlayer = getStudentCoursePlayer(req.params.slug, req.query.lesson, getSafeBaseUrl(res));

  if (!coursePlayer) {
    return res.status(404).send("Không tìm thấy bài học");
  }

  return renderWithLayout(res, "student-course-player", {
    title: `${coursePlayer.title} · Tiếp tục bài học`,
    coursePlayer,
  });
});

router.post("/courses/:slug/comments", isLoggedIn, isStudent, express.urlencoded({ extended: true }), (req, res) => {
  const course = getStudentCourseDetail(req.params.slug, getSafeBaseUrl(res));

  if (!course) {
    return res.status(404).send("Không tìm thấy khóa học");
  }

  const content = String(req.body.comment || "").trim();
  if (!content) {
    return res.redirect(`${course.commentsHref}&error=empty`);
  }

  if (!req.session.studentCourseComments) {
    req.session.studentCourseComments = {};
  }

  const currentComments = getStudentCourseComments(req, course.slug);
  const username = req.session?.user?.username || "Học viên";
  req.session.studentCourseComments[course.slug] = [
    {
      id: `${Date.now()}`,
      author: username,
      avatar: String(username || "H").trim().charAt(0).toUpperCase() || "H",
      content,
      createdAt: new Date().toISOString(),
    },
    ...currentComments,
  ].slice(0, 20);

  return res.redirect(`${course.commentsHref}&commented=1`);
});

router.get("/courses/:slug", isLoggedIn, isStudent, (req, res) => {
  const course = getStudentCourseDetail(req.params.slug, getSafeBaseUrl(res));

  if (!course) {
    return res.status(404).send("Không tìm thấy khóa học");
  }

  return renderWithLayout(res, "student-course-detail", {
    title: course.title,
    course,
    activeCourseTab: req.query.tab === "comments" ? "comments" : "content",
    courseComments: getStudentCourseComments(req, course.slug),
    commentSuccess: String(req.query.commented || "") === "1",
    commentError:
      String(req.query.error || "") === "empty"
        ? "Vui lòng nhập nội dung bình luận trước khi gửi."
        : "",
  });
});

router.get("/schedule", isLoggedIn, isStudent, (req, res) => {
  renderWithLayout(res, "student-schedule", {
    title: "Thời khóa biểu học viên",
  });
});

router.get("/contact", isLoggedIn, isStudent, async (req, res) => {
  try {
    return renderWithLayout(res, "student-contact", {
      title: "Liên hệ học viên",
      success: req.query.success || null,
    });
  } catch (err) {
    console.error("student contact page error:", err);
    return sendPublicError(res, err, 500, "Không thể tải hộp thư tư vấn lúc này.");
  }
});

router.get("/mailbox", isLoggedIn, isStudent, async (req, res) => {
  try {
    const consultations = await listStudentConsultations({
      userId: req.session?.user?.id || null,
      email: req.session?.user?.email || "",
    });
    const mailboxThreads = consultations
      .filter((item) => Array.isArray(item.responses) && item.responses.length > 0)
      .sort((left, right) => getLatestConsultationActivity(right) - getLatestConsultationActivity(left));

    await markStudentNotificationsRead(req.session?.user?.id || 0, {
      href: "/student/mailbox",
    });

    return renderWithLayout(res, "student-mailbox", {
      title: "Hộp thư học viên",
      mailboxThreads,
    });
  } catch (err) {
    console.error("student mailbox page error:", err);
    return sendPublicError(res, err, 500, "Không thể tải hộp thư học viên lúc này.");
  }
});

router.get("/feedback", isLoggedIn, isStudent, async (req, res) => {
  try {
    const student = await getCurrentStudent(req);
    const schedules = student?.id ? await listStudentActiveSchedules(student.id) : [];

    return renderWithLayout(res, "student-feedback", {
      title: "Góp ý học viên",
      success: req.query.success || null,
      feedbackTargets: buildStudentFeedbackTargets(schedules),
      feedbackGoalOptions: FEEDBACK_GOAL_DEFINITIONS,
      teacherRatingOptions: TEACHER_FEEDBACK_RATING_DEFINITIONS,
    });
  } catch (err) {
    console.error("student feedback page error:", err);
    return sendPublicError(res, err, 500, "Không thể tải trang góp ý lúc này.");
  }
});

router.post("/feedback", isLoggedIn, isStudent, express.urlencoded({ extended: true }), async (req, res) => {
  try {
    const student = await getCurrentStudent(req);
    const schedules = student?.id ? await listStudentActiveSchedules(student.id) : [];
    const feedbackTargets = buildStudentFeedbackTargets(schedules);
    const trimmedName = String(req.body.name || "").trim();
    const trimmedEmail = String(req.body.email || "").trim();
    const trimmedPhone = String(req.body.phone || "").trim();
    const selectedGoalKey = normalizeFeedbackGoalKey(req.body.goal);
    const selectedGoalLabel = FEEDBACK_GOAL_LABEL_BY_KEY[selectedGoalKey] || "";
    const messageBody = String(req.body.message || "").trim();
    const teacherTargetKey = String(req.body.teacher_target || "").trim();
    const teacherFeedbackRatingKey = normalizeTeacherFeedbackRatingKey(req.body.teacher_feedback_rating);
    const teacherFeedbackRatingLabel =
      TEACHER_FEEDBACK_RATING_LABEL_BY_KEY[teacherFeedbackRatingKey] || "";
    const isTeacherFeedback = selectedGoalKey === "teacher_feedback";

    if (!trimmedName || !messageBody) {
      req.flash("error_msg", "Vui lòng điền họ tên và nội dung góp ý.");
      return res.redirect((res.locals.baseUrl || "") + "/student/feedback");
    }

    if (!trimmedEmail && !trimmedPhone) {
      req.flash("error_msg", "Vui lòng để lại email hoặc số điện thoại để trung tâm phản hồi khi cần.");
      return res.redirect((res.locals.baseUrl || "") + "/student/feedback");
    }

    if (!selectedGoalLabel) {
      req.flash("error_msg", "Vui lòng chọn đúng nhóm góp ý trước khi gửi.");
      return res.redirect((res.locals.baseUrl || "") + "/student/feedback");
    }

    let selectedTarget = null;
    if (isTeacherFeedback) {
      selectedTarget = feedbackTargets.find((item) => item.key === teacherTargetKey) || null;

      if (!selectedTarget) {
        req.flash("error_msg", "Vui lòng chọn đúng lớp và giáo viên bạn muốn góp ý.");
        return res.redirect((res.locals.baseUrl || "") + "/student/feedback");
      }

      if (!teacherFeedbackRatingLabel) {
        req.flash("error_msg", "Vui lòng chọn mức độ hài lòng đối với giáo viên.");
        return res.redirect((res.locals.baseUrl || "") + "/student/feedback");
      }
    }

    await createConsultationRequest({
      user_id: req.session?.user?.id || null,
      name: trimmedName,
      email: trimmedEmail,
      phone: trimmedPhone,
      goal: selectedGoalLabel,
      course_interest: isTeacherFeedback
        ? [selectedTarget?.courseName, selectedTarget?.classCode].filter(Boolean).join(" · ")
        : "Góp ý từ tài khoản học viên",
      schedule_preference: isTeacherFeedback
        ? selectedTarget?.scheduleText || "Phản hồi giáo viên từ cổng học viên"
        : "Student feedback portal",
      preferred_contact_method: "Nhắn trong hệ thống",
      message_channel: isTeacherFeedback ? "teacher_feedback" : "admin_only",
      target_teacher_id: isTeacherFeedback ? selectedTarget?.teacherId : null,
      target_teacher_name: isTeacherFeedback ? selectedTarget?.teacherName : "",
      target_class_id: isTeacherFeedback ? selectedTarget?.classId : null,
      related_class_code: isTeacherFeedback ? selectedTarget?.classCode : "",
      related_course_name: isTeacherFeedback ? selectedTarget?.courseName : "",
      teacher_feedback_rating: isTeacherFeedback ? teacherFeedbackRatingLabel : "",
      message_body: messageBody,
    });

    return res.redirect((res.locals.baseUrl || "") + "/student/feedback?success=1");
  } catch (err) {
    console.error("student feedback submit error:", err);
    return sendPublicError(res, err, 500, "Không thể gửi góp ý lúc này.");
  }
});

router.get("/profile", isLoggedIn, isStudent, studentProfileController.showStudentProfile);
router.get("/progress", isLoggedIn, isStudent, studentProfileController.showStudentProgress);

router.get("/classroom", isLoggedIn, isStudent, async (req, res) => {
  try {
    const student = await getCurrentStudent(req);

    if (!student) {
      return res.status(404).send("Không tìm thấy hồ sơ học viên.");
    }

    const classrooms = await getStudentClassroomList(student.id);
    renderWithLayout(res, "student-classroom", {
      title: "Lớp học của tôi",
      studentName: student.full_name || req.session.user?.username,
      student,
      classrooms,
      success: req.query.success || null,
    });
  } catch (err) {
    console.error("student classroom list error:", err);
    return sendPublicError(res, err, 500, "Không thể tải lớp học của học viên lúc này.");
  }
});

router.get("/classroom/:classId", isLoggedIn, isStudent, async (req, res) => {
  try {
    const student = await getCurrentStudent(req);
    const classId = Number(req.params.classId);

    if (!student) {
      return res.status(404).send("Không tìm thấy hồ sơ học viên.");
    }

    const classroom = await getStudentClassroomFeed(student.id, classId);
    if (!classroom) {
      return res.status(404).send("Không tìm thấy lớp học của học viên.");
    }

    renderWithLayout(res, "student-classroom-feed", {
      title: "Bảng tin lớp học",
      studentName: student.full_name || req.session.user?.username,
      student,
      classInfo: classroom.classInfo,
      posts: classroom.posts,
      teacherComments: classroom.teacherComments,
      teachingTeam: classroom.teachingTeam,
      liveSessions: classroom.liveSessions,
      success: req.query.success || null,
    });
  } catch (err) {
    console.error("student classroom feed error:", err);
    return sendPublicError(res, err, 500, "Không thể tải bảng tin lớp học lúc này.");
  }
});

router.get("/classroom/:classId/posts/:postId", isLoggedIn, isStudent, async (req, res) => {
  try {
    const student = await getCurrentStudent(req);
    const classId = Number(req.params.classId);
    const postId = Number(req.params.postId);

    if (!student) {
      return res.status(404).send("Không tìm thấy hồ sơ học viên.");
    }

    const classroom = await getStudentClassroomFeed(student.id, classId);
    const detail = await getStudentPostDetail(student.id, classId, postId);

    if (!classroom || !detail) {
      return res.status(404).send("Không tìm thấy bài học của học viên.");
    }

    renderWithLayout(res, "student-assignment-detail", {
      title: "Chi tiết bài học",
      studentName: student.full_name || req.session.user?.username,
      student,
      classInfo: classroom.classInfo,
      post: detail.post,
      submission: detail.submission,
      success: req.query.success || null,
    });
  } catch (err) {
    console.error("student classroom post detail error:", err);
    return sendPublicError(res, err, 500, "Không thể tải chi tiết bài học lúc này.");
  }
});

router.post(
  "/classroom/:classId/posts/:postId/submit",
  isLoggedIn,
  isStudent,
  handleStudentUpload(uploadStudentSubmissionFiles.array("submission_files", 6)),
  async (req, res) => {
    try {
      const student = await getCurrentStudent(req);

      if (!student) {
        return res.status(404).send("Không tìm thấy hồ sơ học viên.");
      }

      await saveStudentSubmission({
        studentId: student.id,
        classId: Number(req.params.classId),
        postId: Number(req.params.postId),
        note: req.body.student_note,
        files: req.files || [],
        markComplete: String(req.body.mark_complete || "") === "1",
      });

      return res.redirect(req.baseUrl + `/classroom/${req.params.classId}/posts/${req.params.postId}?success=1`);
    } catch (err) {
      req.flash("error_msg", resolvePublicErrorMessage(err, "Không thể nộp bài lúc này."));
      return res.redirect(req.baseUrl + `/classroom/${req.params.classId}/posts/${req.params.postId}`);
    }
  }
);

router.post("/classroom/:classId/posts/:postId/complete", isLoggedIn, isStudent, async (req, res) => {
  try {
    const student = await getCurrentStudent(req);

    if (!student) {
      return res.status(404).send("Không tìm thấy hồ sơ học viên.");
    }

    await markStudentSubmissionComplete({
      studentId: student.id,
      classId: Number(req.params.classId),
      postId: Number(req.params.postId),
    });

    return res.redirect(req.baseUrl + `/classroom/${req.params.classId}/posts/${req.params.postId}?success=1`);
  } catch (err) {
    req.flash("error_msg", resolvePublicErrorMessage(err, "Không thể đánh dấu hoàn thành lúc này."));
    return res.redirect(req.baseUrl + `/classroom/${req.params.classId}/posts/${req.params.postId}`);
  }
});

router.get("/practice/parts", isLoggedIn, isStudent, studentPracticeController.listPartPractice);
router.get("/practice/reading", isLoggedIn, isStudent, studentPracticeController.listReadingPractice);
router.get("/mock-tests", isLoggedIn, isStudent, studentPracticeController.listMockFullTest);
router.get("/dictation", isLoggedIn, isStudent, studentDictationController.listDictationTopics);
router.get("/dictation/:topicId", isLoggedIn, isStudent, studentDictationController.showDictationTopic);
router.get("/dictation/:topicId/:lessonId", isLoggedIn, isStudent, studentDictationController.showDictationLesson);
router.post("/dictation/:topicId/:lessonId/session", isLoggedIn, isStudent, studentDictationController.saveDictationSession);
router.get("/practice/parts/:practiceId", isLoggedIn, isStudent, studentPracticeController.showPartPracticeStart);
router.get("/practice/parts/:practiceId/take", isLoggedIn, isStudent, studentPracticeController.takePartPractice);
router.post("/practice/parts/:practiceId/submit", isLoggedIn, isStudent, studentPracticeController.submitPartPractice);
router.get("/practice/reading/:practiceId", isLoggedIn, isStudent, studentPracticeController.showReadingPracticeStart);
router.get("/practice/reading/:practiceId/take", isLoggedIn, isStudent, studentPracticeController.takeReadingPractice);
router.post("/practice/reading/:practiceId/submit", isLoggedIn, isStudent, studentPracticeController.submitReadingPractice);
router.get("/mock-tests/:practiceId", isLoggedIn, isStudent, studentPracticeController.showMockFullTestStart);
router.get("/mock-tests/:practiceId/take", isLoggedIn, isStudent, studentPracticeController.takeMockFullTest);
router.post("/mock-tests/:practiceId/submit", isLoggedIn, isStudent, studentPracticeController.submitMockFullTest);
router.get("/practice/result/latest", isLoggedIn, isStudent, studentPracticeController.showLatestPracticeResult);

// Khoá đáp án chỉ dành cho giáo viên và quản trị: học viên xem được đáp án sau khi nộp bài, không phải trước đó.
const staffOnly = (req, res, next) => (["admin", "teacher"].includes(req.session?.user?.role)
  ? next()
  : res.status(403).json({ ok: false, message: "Không có quyền xem đáp án." }));

router.get("/api/practice/parts", isLoggedIn, isStudent, studentPracticeController.listPartPracticeApi);
router.get("/api/practice/parts/:practiceId/questions", isLoggedIn, isStudent, studentPracticeController.getPartQuestionsApi);
router.get("/api/practice/parts/:practiceId/answers", isLoggedIn, staffOnly, studentPracticeController.getPartAnswersApi);
router.get("/api/practice/reading", isLoggedIn, isStudent, studentPracticeController.listReadingPracticeApi);
router.get("/api/practice/reading/:practiceId/questions", isLoggedIn, isStudent, studentPracticeController.getReadingQuestionsApi);
router.get("/api/practice/reading/:practiceId/answers", isLoggedIn, staffOnly, studentPracticeController.getReadingAnswersApi);

module.exports = router;
