// Chỉ nhận đường dẫn nội bộ của site. Chặn "//host", "/\\host" (trình duyệt coi \\ như /), "http://...", ký tự điều khiển.
function normalizeLocalPath(value) {
  const raw = String(value || "").trim();
  if (!raw || !raw.startsWith("/")) return "";
  if (raw.startsWith("//") || raw.includes("\\") || raw.includes("://")) return "";
  if (/[\u0000-\u001f\u007f]/.test(raw) || /%5c|%0[9ad]/i.test(raw)) return "";
  return raw;
}

module.exports = { normalizeLocalPath };
