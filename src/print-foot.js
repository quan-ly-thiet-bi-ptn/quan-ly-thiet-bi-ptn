'use strict';
// Chân trang bản in: trái = mã biểu mẫu, phải = "Trang x/y"; phía trên để trống.
// Mã biểu mẫu đổi theo từng bản in mà CSP không cho style nội tuyến, nên phục vụ như 1 tệp CSS: /print-foot.css?f=QF 16-10
const clean = (v) => { const s = String(v ?? '').normalize('NFC').trim().slice(0, 60); return /^[\p{L}\p{N} .,()/–-]*$/u.test(s) ? s : ''; };

function footCss(code) {
  const base = 'font-family:"Times New Roman",Times,serif;font-size:10pt;color:#000;border-top:.3mm solid #000;padding-top:1mm;vertical-align:top;';
  const boxes = `@top-left{content:""}@top-center{content:""}@top-right{content:""}` // hộp rỗng: trình duyệt không tự in ngày, tiêu đề ở phía trên
    + `@bottom-left{content:"${clean(code)}";width:50%;text-align:left;${base}}`
    + `@bottom-right{content:"Trang " counter(page) "/" counter(pages);width:50%;text-align:right;${base}}`;
  return `@page portrait{margin:10mm 10mm 14mm;${boxes}}@page landscape{margin:8mm 8mm 13mm;${boxes}}`;
}
const footHref = (code) => `/print-foot.css?f=${encodeURIComponent(clean(code))}`;

module.exports = { footCss, footHref, clean };
