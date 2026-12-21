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

  // ===== Đợt 2 =====
  // H3: hiển thị số với dấu phẩy thập phân.
  function fmtNum(v) { return String(Math.round(v * 1e6) / 1e6).replace('.', ','); }
  function parseNum(v) {
    var s = String(v == null ? '' : v).replace(/±/g, '').replace(/\s+/g, '').replace(',', '.');
    var m = /^[+-]?\d*\.?\d+(e[+-]?\d+)?/i.exec(s);
    return m ? Number(m[0]) : null;
  }

  // Bảng nhập nhiều dòng: thêm / xoá dòng (data-row-add="idBảng", data-row-remove).
  function clearRow(tr) {
    tr.querySelectorAll('input').forEach(function (x) { x.value = ''; });
    tr.querySelectorAll('select').forEach(function (x) { x.selectedIndex = 0; });
  }
  function addRow(table) {
    var body = table.tBodies[0];
    var last = body.rows[body.rows.length - 1];
    if (!last) return null;
    var tr = last.cloneNode(true);
    clearRow(tr);
    body.appendChild(tr);
    return tr;
  }
  document.querySelectorAll('[data-row-add]').forEach(function (b) {
    b.addEventListener('click', function () {
      var t = document.getElementById(b.getAttribute('data-row-add'));
      var tr = t && addRow(t);
      if (tr) { var f = tr.querySelector('input'); if (f) f.focus(); }
    });
  });
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-row-remove]');
    if (!b) return;
    var tr = b.closest('tr');
    var body = tr && tr.parentNode;
    if (!body) return;
    if (body.rows.length > 1) body.removeChild(tr); else clearRow(tr);
  });

  // C1: dán nhiều dòng từ Excel (tab giữa các cột) vào bảng số hiệu chính.
  document.querySelectorAll('[data-paste-rows]').forEach(function (b) {
    b.addEventListener('click', function () {
      var t = document.getElementById(b.getAttribute('data-paste-rows'));
      var src = document.getElementById(b.getAttribute('data-paste-src'));
      if (!t || !src || !src.value.trim()) return;
      var lines = src.value.replace(/\r/g, '').split('\n').filter(function (l) { return l.trim(); });
      var body = t.tBodies[0];
      // dùng các dòng trống sẵn có trước, thiếu thì thêm dòng
      var empty = Array.prototype.filter.call(body.rows, function (r) {
        return Array.prototype.every.call(r.querySelectorAll('input'), function (x) { return !x.value; });
      });
      lines.forEach(function (line) {
        var cells = line.split('\t');
        var tr = empty.shift() || addRow(t);
        var fields = tr.querySelectorAll('input, select');
        cells.forEach(function (c, i) {
          var f = fields[i];
          if (!f) return;
          c = c.trim();
          if (f.tagName === 'SELECT') {
            var low = c.toLowerCase();
            var val = '';
            if (f.name === 'pt_evaluation') val = /không/.test(low) ? 'fail' : (/đạt|dat|pass/.test(low) ? 'pass' : '');
            if (f.name === 'pt_mandatory') val = /^(có|co|x|yes|1|bắt buộc)$/.test(low) ? '1' : '';
            f.value = val;
          } else f.value = c;
        });
      });
      src.value = '';
    });
  });

  // C2: gợi ý tổng sai số và đánh giá trên bảng số hiệu chính.
  var ptTable = document.getElementById('pt-table');
  if (ptTable) {
    ptTable.addEventListener('input', function (e) {
      var tr = e.target.closest('tr');
      if (!tr) return;
      var g = function (n) { return tr.querySelector('[name="pt_' + n + '"]'); };
      var b = parseNum(g('correction').value), c = parseNum(g('uncertainty').value);
      var tot = g('total_error');
      if (e.target !== tot && (tot.dataset.auto === '1' || !tot.value) && b !== null && c !== null) {
        tot.value = fmtNum(Math.abs(b) + Math.abs(c));
        tot.dataset.auto = '1';
      }
      if (e.target === tot) tot.dataset.auto = '';
      var d = parseNum(tot.value), req = parseNum(g('required_accuracy').value);
      var ev = g('evaluation');
      if (ev.dataset.touched !== '1' && d !== null && req !== null) ev.value = Math.abs(d) <= Math.abs(req) ? 'pass' : 'fail';
    });
    ptTable.addEventListener('change', function (e) { if (e.target.name === 'pt_evaluation') e.target.dataset.touched = '1'; });
  }

  // D3: so giá trị đo với giới hạn ngay khi nhập.
  var checkForm = document.querySelector('[data-check-form]');
  if (checkForm) {
    var failBox = checkForm.querySelector('[data-check-fail]');
    var evalAll = function () {
      var anyBad = false;
      checkForm.querySelectorAll('[data-check-item]').forEach(function (box) {
        var get = function (k) { var x = box.querySelector('[data-lim="' + k + '"]'); return x ? parseNum(x.value) : null; };
        var inp = box.querySelector('.check-measured');
        var st = box.querySelector('.check-status');
        var m = parseNum(inp.value);
        var t = get('target'), tol = get('tol'), mn = get('min'), mx = get('max');
        var ok = null, info = '';
        if (m !== null) {
          if (mn !== null || mx !== null) ok = (mn === null || m >= mn) && (mx === null || m <= mx);
          else if (t !== null && tol !== null) { ok = Math.abs(m - t) <= Math.abs(tol) + 1e-12; info = ' (' + (m - t >= 0 ? '+' : '') + fmtNum(m - t) + ')'; }
        }
        box.classList.toggle('is-bad', ok === false);
        box.classList.toggle('is-ok', ok === true);
        st.className = 'check-status' + (ok === true ? ' ok' : ok === false ? ' bad' : '');
        st.textContent = ok === true ? '✓ Đạt' + info : ok === false ? '✗ Vượt' + info : (m !== null ? 'Chưa có giới hạn' : '');
        var lt = box.querySelector('[data-lim-text]');
        if (lt) lt.textContent = (mn !== null || mx !== null) ? ((mn !== null ? fmtNum(mn) : '…') + ' – ' + (mx !== null ? fmtNum(mx) : '…')) : ((t !== null ? fmtNum(t) : '—') + (tol !== null ? ' ± ' + fmtNum(tol) : ''));
        if (ok === false) anyBad = true;
      });
      if (failBox) failBox.hidden = !anyBad;
    };
    checkForm.addEventListener('input', evalAll);
    evalAll();
  }

  // Tiết kiệm dung lượng: thu nhỏ ảnh chụp (JPG/PNG/WebP lớn) còn tối đa 1600 px, JPEG ~82 % trước khi tải lên.
  var MAX_SIDE = 1600, MIN_BYTES = 400 * 1024;
  function shrinkImage(file) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < MIN_BYTES || !window.createImageBitmap) return Promise.resolve(file);
    return createImageBitmap(file).then(function (bmp) {
      var scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
      var c = document.createElement('canvas');
      c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
      var ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(bmp, 0, 0, c.width, c.height);
      return new Promise(function (resolve) {
        c.toBlob(function (blob) {
          if (!blob || blob.size >= file.size) return resolve(file);
          resolve(new File([blob], file.name.replace(/\.(png|webp|jpe?g)$/i, '') + '.jpg', { type: 'image/jpeg', lastModified: Date.now() }));
        }, 'image/jpeg', 0.82);
      });
    }).catch(function () { return file; });
  }
  document.querySelectorAll('input[type=file]').forEach(function (inp) {
    if (inp.hasAttribute('data-no-shrink') || !window.DataTransfer) return;
    inp.addEventListener('change', function () {
      var files = Array.prototype.slice.call(inp.files || []);
      if (!files.some(function (f) { return /^image\//.test(f.type) && f.size >= MIN_BYTES; })) return;
      var form = inp.form;
      if (form) form.setAttribute('data-shrinking', '1');
      Promise.all(files.map(shrinkImage)).then(function (out) {
        var dt = new DataTransfer();
        out.forEach(function (f) { dt.items.add(f); });
        inp.files = dt.files;
        if (form) form.removeAttribute('data-shrinking');
      });
    });
  });
  document.addEventListener('submit', function (e) {
    if (e.target.getAttribute && e.target.getAttribute('data-shrinking')) { e.preventDefault(); setTimeout(function () { e.target.requestSubmit(); }, 300); }
  }, true);
})();
