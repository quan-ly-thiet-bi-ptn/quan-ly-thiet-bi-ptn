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

  // A6: tự điền hạn kế tiếp = ngày thực hiện + chu kỳ (tháng) của thiết bị.
  // data-autodue="idNgàyThựcHiện:idHạnKếTiếp:idÔChọnThiếtBị", data-interval = chu kỳ khi không có ô chọn.
  function addMonths(iso, months) {
    var p = iso.split('-').map(Number);
    var y = p[0], m = p[1] - 1 + months, d = p[2];
    y += Math.floor(m / 12); m = ((m % 12) + 12) % 12;
    var last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    var dd = Math.min(d, last);
    return y + '-' + String(m + 1).padStart(2, '0') + '-' + String(dd).padStart(2, '0');
  }
  document.querySelectorAll('[data-autodue]').forEach(function (form) {
    var ids = form.getAttribute('data-autodue').split(':');
    var from = document.getElementById(ids[0]);
    var to = document.getElementById(ids[1]);
    var sel = document.getElementById(ids[2]);
    if (!from || !to) return;
    var touched = !!to.value; // không ghi đè giá trị đã có sẵn / do người dùng nhập
    to.addEventListener('input', function () { touched = !!to.value; });
    function interval() {
      if (sel && sel.tagName === 'SELECT') {
        var o = sel.options[sel.selectedIndex];
        return o ? Number(o.getAttribute('data-interval')) : 0;
      }
      return Number(form.getAttribute('data-interval'));
    }
    function sync() {
      if (touched) return;
      var n = interval();
      if (from.value && /^\d{4}-\d{2}-\d{2}$/.test(from.value) && n > 0) to.value = addMonths(from.value, n);
    }
    from.addEventListener('change', function () { touched = false; sync(); });
    if (sel) sel.addEventListener('change', function () { if (!to.dataset.manual) { touched = false; sync(); } });
    sync();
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
