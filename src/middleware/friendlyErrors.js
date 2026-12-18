/**
 * Trang lỗi thân thiện.
 *
 * Nhiều route trả lỗi bằng một dòng chữ trơn (res.status(404).send("Không tìm thấy bài làm.")), và Express tự trả
 * "Cannot GET /..." cho đường dẫn lạ: người dùng thấy một trang trắng không có menu hay nút quay về.
 * Middleware này chặn các phản hồi 403/404/500 dạng chữ trơn rồi vẽ lại bằng khung giao diện của web, kèm nút
 * "Quay lại" và "Về trang chủ". JSON, tệp tĩnh và phản hồi đã là HTML đầy đủ (bắt đầu bằng "<") được giữ nguyên.
 */
const renderWithLayout = require("../utils/renderHelper");

const HEADINGS = {
  403: "Bạn chưa có quyền xem trang này",
  404: "Không tìm thấy trang",
  500: "Có lỗi xảy ra",
};
const GENERIC = new Set(["Server Error", "Forbidden", "Not Found", "Internal Server Error"]);
const ASSET_PATH = /\.(?:js|css|map|png|jpe?g|gif|webp|svg|ico|woff2?|ttf|mp3|mp4|wav|webm|pdf|json|txt|xml)$/i;

function wantsHtml(req) {
  if (req.xhr || /\/api\//.test(req.path || "")) return false;
  if (ASSET_PATH.test(req.path || "")) return false;
  const preferred = req.accepts(["html", "json"]);
  return preferred !== "json";
}

function friendlyErrors(req, res, next) {
  const originalSend = res.send;
  res.send = function patchedSend(body) {
    const status = res.statusCode;
    const type = String(res.get("Content-Type") || "").toLowerCase();
    const plainText =
      typeof body === "string" &&
      !/^\s*</.test(body) &&
      (!type || type.includes("html") || type.startsWith("text/plain"));
    if (!HEADINGS[status] || !plainText || res.headersSent || !wantsHtml(req)) {
      return originalSend.call(this, body);
    }
    res.send = originalSend; // vẽ trang lỗi xong thì trả về hàm gốc, tránh lặp
    const message = String(body).trim().slice(0, 300);
    return renderWithLayout(res, "error-page", {
      title: HEADINGS[status],
      status,
      heading: HEADINGS[status],
      message: GENERIC.has(message) ? "" : message,
    });
  };
  next();
}

function notFound(req, res) {
  return res.status(404).send("Không tìm thấy trang bạn yêu cầu. Có thể đường dẫn đã đổi hoặc bị gõ sai.");
}

// eslint-disable-next-line no-unused-vars
function serverError(err, req, res, next) {
  if (res.headersSent) { console.error("ERROR:", err); return next(err); }
  // Lỗi do người gọi (JSON hỏng, dữ liệu quá lớn...) trả đúng mã 4xx, không tính là lỗi máy chủ.
  const status = Number(err && (err.status || err.statusCode));
  if (status >= 400 && status < 500) {
    return res.status(status).send(status === 413 ? "Dữ liệu gửi lên quá lớn." : "Yêu cầu không hợp lệ.");
  }
  console.error("ERROR:", err);
  return res.status(500).send("Máy chủ đang gặp sự cố. Bạn thử lại sau ít phút, nếu vẫn lỗi hãy báo cho trung tâm nhé.");
}

module.exports = { friendlyErrors, notFound, serverError };
