const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PUBLIC_DIR = path.join(__dirname, '../../public');
const cache = new Map();

// Mã phiên bản ngắn của một file trong public/, tính theo nội dung.
// Gắn vào URL (?v=...) để trình duyệt giữ file lâu dài nhưng vẫn tải lại ngay khi file đổi.
function assetVersion(relativePath) {
  if (cache.has(relativePath)) return cache.get(relativePath);

  let version = 'dev';
  try {
    const content = fs.readFileSync(path.join(PUBLIC_DIR, relativePath));
    version = crypto.createHash('sha1').update(content).digest('hex').slice(0, 10);
  } catch (error) {
    // Thiếu file thì để mã mặc định, trang vẫn chạy.
  }

  cache.set(relativePath, version);
  return version;
}

module.exports = { assetVersion };
