// Tương tác phía client tối thiểu (không inline script để tuân thủ CSP).
(function () {
  'use strict';

  // Menu trên điện thoại
  var sidebar = document.getElementById('sidebar');
  var toggle = document.querySelector('[data-sidebar-toggle]');
  var backdrop = document.querySelector('[data-sidebar-close]');
  function setOpen(open) {
    if (!sidebar) return;
    sidebar.classList.toggle('is-open', open);
    if (backdrop) backdrop.hidden = !open;
    if (toggle) toggle.setAttribute('aria-expanded', String(open));
    if (open) { var first = sidebar.querySelector('a'); if (first) first.focus(); }
  }
  if (toggle) toggle.addEventListener('click', function () { setOpen(!sidebar.classList.contains('is-open')); });
  if (backdrop) backdrop.addEventListener('click', function () { setOpen(false); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && sidebar && sidebar.classList.contains('is-open')) { setOpen(false); toggle && toggle.focus(); }
  });

  // Xác nhận trước khi xoá / thao tác không hoàn tác
  document.addEventListener('submit', function (e) {
    var form = e.target;
    var msg = form.getAttribute('data-confirm');
    if (msg && !window.confirm(msg)) { e.preventDefault(); return; }
    var btn = form.querySelector('button[type=submit]');
    if (btn && !form.hasAttribute('data-no-busy')) {
      setTimeout(function () { btn.disabled = true; btn.setAttribute('aria-busy', 'true'); }, 0);
    }
  });

  // Bật lại nút khi quay lại trang bằng nút Back (bfcache)
  window.addEventListener('pageshow', function () {
    document.querySelectorAll('button[aria-busy=true]').forEach(function (b) { b.disabled = false; b.removeAttribute('aria-busy'); });
  });

  // In tem
  document.querySelectorAll('[data-print]').forEach(function (b) {
    b.addEventListener('click', function () { window.print(); });
  });

  // Tự gửi bộ lọc khi đổi lựa chọn
  document.querySelectorAll('[data-autosubmit]').forEach(function (el) {
    el.addEventListener('change', function () { el.form && el.form.submit(); });
  });

  // Hiện/ẩn trường theo lựa chọn (data-show-when="selectId:value1,value2")
  document.querySelectorAll('[data-show-when]').forEach(function (el) {
    var parts = el.getAttribute('data-show-when').split(':');
    var src = document.getElementById(parts[0]);
    var values = parts[1].split(',');
    if (!src) return;
    function sync() { el.hidden = values.indexOf(src.value) === -1; }
    src.addEventListener('change', sync);
    sync();
  });
})();
