const flash = require('connect-flash');

// connect-flash ghi `session.flash = {}` ngay cả khi chỉ ĐỌC thông báo.
// Với express-session, việc ghi đó khiến MỌI lượt truy cập ẩn danh (cả bot, cả file tĩnh)
// tạo một dòng trong bảng sessions và gửi cookie. Bản bọc này chỉ chạm vào phiên khi
// thật sự có thông báo để đọc; ghi thông báo vẫn chạy như cũ.
function safeFlash() {
  const base = flash();

  return function safeFlashMiddleware(req, res, next) {
    base(req, res, (error) => {
      if (error) return next(error);

      const original = req.flash;
      req.flash = function patchedFlash(type, message) {
        const isRead = Boolean(type) && !message;
        if (isRead) {
          const stored = req.session && req.session.flash;
          if (!stored || !stored[type]) return [];
        }
        return original.apply(this, arguments);
      };

      return next();
    });
  };
}

module.exports = { safeFlash };
