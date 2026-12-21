// 0.2 #1 – Cache-busting cho tệp tĩnh: URL gắn ?v=<hash nội dung> nên mỗi phiên bản mới có URL mới,
// trình duyệt không dùng lại JS/CSS cũ (tệp tĩnh vẫn được cache dài hạn).
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const cache = new Map();

function versionOf(rel, dir = PUBLIC_DIR) {
  if (cache.has(rel)) return cache.get(rel);
  let v;
  try {
    v = crypto.createHash('sha1').update(fs.readFileSync(path.join(dir, rel))).digest('hex').slice(0, 10);
  } catch {
    v = (process.env.RENDER_GIT_COMMIT || String(Date.now())).slice(0, 10);
  }
  // Khi chạy thử trên máy (không phải production) đọc lại mỗi lần để sửa CSS/JS thấy ngay.
  if (process.env.NODE_ENV === 'production') cache.set(rel, v);
  return v;
}

// asset('css/app.css') → '/static/css/app.css?v=1a2b3c4d5e'
function asset(rel) {
  const clean = String(rel).replace(/^\/+/, '').replace(/^static\//, '');
  return `/static/${clean}?v=${versionOf(clean)}`;
}

module.exports = { asset, versionOf };
