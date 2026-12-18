// Tailwind chỉ được dùng ở bước build (npm run build:css) để tạo public/css/tailwind.css.
// File CSS đã build được commit sẵn, nên server không cần Tailwind lúc chạy
// và trang không phải tải bản CDN dành cho phát triển nữa.
module.exports = {
  content: [
    './src/views/**/*.ejs',
    './public/js/**/*.js',
    './public/sw.js'
  ],
  theme: { extend: {} },
  plugins: []
};
