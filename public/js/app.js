// Tương tác phía client tối thiểu (không inline script để tuân thủ CSP).
(function () {
  'use strict';

  // Trình duyệt đánh số trang được ở lề giấy (Chrome, Edge 131 trở lên) → ẩn chân trang trong nội dung khi in.
  if ('CSSMarginRule' in window) document.documentElement.classList.add('has-page-foot');

  // QF 16-25: phần E chỉ hiện khi loại kiểm tra là Ban đầu / Sau sửa chữa
  var kindSel = document.getElementById('kind'), kindBox = document.querySelector('[data-show-kind]');
  if (kindSel && kindBox) {
    var showKind = function () { kindBox.hidden = kindBox.getAttribute('data-show-kind').split(' ').indexOf(kindSel.value) < 0; };
    kindSel.addEventListener('change', showKind); showKind();
  }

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
    // Mất mạng: giữ nguyên biểu mẫu đang nhập thay vì để trình duyệt chuyển sang trang lỗi.
    if (navigator.onLine === false) { e.preventDefault(); window.alert('Đang mất mạng nên CHƯA LƯU. Giữ nguyên màn hình này, có mạng lại rồi bấm lần nữa.'); return; }
    var msg = form.getAttribute('data-confirm');
    if (msg && !window.confirm(msg)) { e.preventDefault(); return; }
    var btn = form.querySelector('button[type=submit]');
    if (btn && !form.hasAttribute('data-no-busy')) {
      setTimeout(function () { btn.disabled = true; btn.setAttribute('aria-busy', 'true'); }, 0);
    }
  });

  // Áp suất khí máy Mooney: đánh giá ngay khi nhập (máy chủ đánh giá lại khi lưu)
  document.querySelectorAll('[data-pressure]').forEach(function (box) {
    var d = box.dataset, first = box.querySelector('[data-p-first]'), second = box.querySelector('[data-p-second]'), after = box.querySelector('[data-p-after]'), fail = box.querySelector('[data-p-fail]');
    if (!second) return;
    // → null (chưa nhập) | { bad: lời báo } | { v, ok }
    function read(el) {
      var s = el.value.trim(); if (!s) return null;
      var v = /^\d+([.,]\d+)?$/.test(s) ? Number(s.replace(',', '.')) : NaN;
      if (!(v > 0)) return { bad: 'Chỉ nhận số dương' };
      if (v > Number(d.max)) return { bad: 'Nhập sai: lớn hơn ' + d.max + ' ' + d.unit };
      return { v: v, text: s.replace('.', ','), ok: v >= Number(d.lo) && v <= Number(d.hi) };
    }
    function badge(el, tone, text) { el.className = text ? 'badge no-dot tone-' + tone : ''; el.textContent = text; }
    function run() {
      if (first) {
        var a = read(first), b1 = box.querySelector('[data-p-badge]'), warn = !!a && !a.bad && !a.ok;
        if (!a) badge(b1, '', ''); else if (a.bad) badge(b1, 'danger', a.bad); else badge(b1, a.ok ? 'success' : 'warning', a.ok ? 'Đạt' : 'Cảnh báo');
        after.hidden = !warn;
        if (warn) box.querySelector('[data-p-msg]').textContent = d.name + ' = ' + a.text + ' ' + d.unit + ', ngoài giới hạn ' + d.range + '. Chỉnh van điều áp về ' + d.nominal + ' rồi nhập giá trị sau khi chỉnh.';
        else if (a && a.ok) second.value = '';
      }
      var b = read(second), b2 = box.querySelector('[data-p-badge2]');
      if (!b) badge(b2, '', ''); else if (b.bad) badge(b2, 'danger', b.bad); else badge(b2, b.ok ? 'success' : 'danger', b.ok ? 'Đạt' : 'Không đạt – không đo mẫu');
      fail.hidden = !b || !!b.bad || b.ok;
    }
    box.addEventListener('input', run); window.addEventListener('pageshow', run); run();
  });
  // Đổi đơn vị áp suất → điền số chuẩn của đơn vị đó
  document.querySelectorAll('[data-pressure-limits]').forEach(function (form) {
    var defs = JSON.parse(form.getAttribute('data-pressure-limits'));
    form.elements.unit.addEventListener('change', function () {
      form.querySelectorAll('[data-key]').forEach(function (el) { var k = el.getAttribute('data-key').split('.'); el.value = String(defs[form.elements.unit.value][k[0]][k[1]]).replace('.', ','); });
    });
  });

  // Cài lên điện thoại
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(function () {});
  var installEvent = null, installBtn = document.querySelector('[data-install-btn]');
  if (navigator.standalone) document.documentElement.classList.add('is-app');
  window.addEventListener('beforeinstallprompt', function (e) { if (!installBtn) return; e.preventDefault(); installEvent = e; installBtn.hidden = false; });
  if (installBtn) installBtn.addEventListener('click', function () { if (installEvent) { installEvent.prompt(); installEvent = null; installBtn.hidden = true; } });

  // Lọc danh sách thiết bị ở màn hình thao tác nhanh (không phân biệt dấu)
  var qf = document.querySelector('[data-quick-filter]');
  if (qf) {
    var plain = function (s) { return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/\s+/g, ' ').trim(); };
    var rows = [].map.call(document.getElementById(qf.getAttribute('data-quick-filter')).children, function (li) { return { li: li, t: plain(li.textContent) }; });
    var none = document.querySelector('[data-quick-empty]');
    var run = function () { var q = plain(qf.value), n = 0; rows.forEach(function (r) { var ok = r.t.indexOf(q) >= 0; r.li.hidden = !ok; if (ok) n += 1; }); none.hidden = n > 0; };
    qf.addEventListener('input', run); window.addEventListener('pageshow', run);
  }

  // Bật lại nút khi quay lại trang bằng nút Back (bfcache)
  window.addEventListener('pageshow', function () {
    document.querySelectorAll('button[aria-busy=true]').forEach(function (b) { b.disabled = false; b.removeAttribute('aria-busy'); });
  });

  // In tem
  document.querySelectorAll('[data-print]').forEach(function (b) {
    b.addEventListener('click', function () { window.print(); });
  });

  // Ô "chọn tất cả": data-check-all="tên ô"
  document.querySelectorAll('[data-check-all]').forEach(function (all) {
    var boxes = document.querySelectorAll('input[type=checkbox][name="' + all.getAttribute('data-check-all') + '"]');
    var sync = function () { var c = 0; boxes.forEach(function (b) { if (b.checked) c += 1; }); all.checked = c > 0 && c === boxes.length; all.indeterminate = c > 0 && c < boxes.length; };
    all.addEventListener('change', function () { boxes.forEach(function (b) { b.checked = all.checked; }); });
    boxes.forEach(function (b) { b.addEventListener('change', sync); });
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
  // Đợt 2c: phiếu kiểm tra theo chỉ tiêu – tính ngay khi nhập (cùng module với lúc lưu, qua /checks/evaluate).
  document.querySelectorAll('[data-items-form]').forEach(function (form) {
    var timer = null, seq = 0;
    var btn = form.querySelector('[data-evaluate]');
    if (btn) btn.hidden = false;
    function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
    function f(v) { return v === null || v === undefined ? '—' : String(Math.round(v * 1e4) / 1e4).replace('.', ','); }
    function box(r) {
      if (!r || !r.filled) return '';
      var tone = { pass: 'success', fail: 'danger', inconclusive: 'warning' }[r.verdict] || 'neutral';
      var u = r.unit ? ' ' + r.unit : '';
      var line = '';
      if (r.En !== null) line = 'En = ' + f(r.En);
      else if (r.E !== null) {
        var parts = [];
        if (r.x_ref !== null) parts.push('x_ref = ' + f(r.x_ref) + u);
        parts.push('E = ' + f(r.E) + u);
        if (r.U !== null) parts.push('U = ' + f(r.U) + u + ' (k = 2)');
        if (r.TUR !== null) parts.push('TUR = ' + f(r.TUR));
        if (r.w !== null && r.U !== null) parts.push('w = ' + f(r.w));
        if (r.AL !== null && r.AU !== null) parts.push(r.AL > r.AU ? 'không có vùng chấp nhận (w > T)' : 'chấp nhận [' + f(r.AL) + '; ' + f(r.AU) + ']');
        line = parts.join(' · ');
      }
      var h = '<div class="item-result tone-' + tone + '"><span class="badge tone-' + tone + '">' + esc(r.label) + '</span>';
      if (line) h += '<span class="mono">' + esc(line) + '</span>';
      if (r.ruleText) h += '<div class="small muted">' + esc(r.ruleText) + '</div>';
      if (r.errors.length) h += '<ul class="plain small text-danger">' + r.errors.map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') + '</ul>';
      if (r.warnings.length) h += '<ul class="plain small warn-text">' + r.warnings.map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') + '</ul>';
      return h + '</div>';
    }
    function run() {
      var my = ++seq;
      var body = new URLSearchParams(new FormData(form));
      fetch('/checks/evaluate', { method: 'POST', body: body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, credentials: 'same-origin' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (d) {
          if (!d || my !== seq) return;
          d.items.forEach(function (r) {
            var el = form.querySelector('[data-item-result="' + r.id + '"]');
            if (el) el.innerHTML = box(r);
          });
          var ov = form.querySelector('[data-overall]');
          if (ov) {
            var t = { pass: 'success', fail: 'error', inconclusive: 'warning' }[d.overall];
            var msg = d.blockers.length ? '<div class="alert alert-error"><span>Không ghi được kết quả: ' + esc(d.blockers.join('; ')) + '</span></div>' : '';
            ov.innerHTML = msg + (d.overall ? '<div class="alert alert-' + t + '"><span>Kết luận chung: <strong>' + esc(d.overallLabel) + '</strong></span></div>' : '');
          }
          var fu = form.querySelector('[data-followup]');
          if (fu) fu.hidden = d.overall !== 'inconclusive';
          var ea = form.querySelector('[data-en-action]');
          if (ea) ea.hidden = !d.items.some(function (r) { return r.En !== null && r.verdict === 'fail'; });
        })
        .catch(function () {});
    }
    form.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(run, 450); });
    form.addEventListener('change', function () { clearTimeout(timer); timer = setTimeout(run, 150); });
    if (btn) btn.addEventListener('click', run);
  });

  // Nhập số liệu môi trường: giá trị thực và đánh giá ngay khi gõ. Các mức do máy chủ tính (src/env.js), máy chủ đánh giá lại khi lưu.
  document.querySelectorAll('[data-env]').forEach(function (form) {
    var D = JSON.parse(form.getAttribute('data-env')), d = form.dataset, at = form.elements.measured_local, box = form.querySelector('[data-env-flagbox]');
    var UNIT = { temp: '°C', rh: '%RH' }, MAX = { temp: 60, rh: 100 }, WORD = ['Đạt', 'Cần chú ý', 'Không đạt'], TONE = ['success', 'warning', 'danger'], FLAG = { overdue: 'Thiết bị quá hạn HC', broken: 'Thiết bị hỏng / ngừng sử dụng' };
    function vn(x) { return String(Math.round(x * 1e6) / 1e6).replace('.', ','); }
    function device(day) {
      if (d.envOld && day === d.envDate) return D.filter(function (x) { return String(x.id) === d.envOld; })[0];
      return D.filter(function (x) { return x.from <= day && (!x.to || day <= x.to); }).sort(function (a, b) { return b.id - a.id; })[0];
    }
    function run() {
      var day = at.value.slice(0, 10), dev = device(day), worst = -1;
      ['temp', 'rh'].forEach(function (k) {
        var el = form.querySelector('[data-env-in=' + k + ']'), out = form.querySelector('[data-env-out=' + k + ']'); if (!el) return;
        out.textContent = '';
        var s = el.value.trim(); if (!s) return;
        var v = /^[+-]?\d{1,4}([.,]\d{1,3})?$/.test(s) ? Number(s.replace(',', '.')) : NaN;
        var b = document.createElement('span'); b.className = 'badge no-dot tone-danger'; out.appendChild(b);
        if (isNaN(v)) { b.textContent = 'Chỉ nhập số'; return; }
        if (v < 0 || v > MAX[k]) { b.textContent = 'Nhập sai: ngoài 0 – ' + MAX[k] + ' ' + UNIT[k]; return; }
        if (!dev || !dev.b[k]) { b.textContent = 'Chưa gắn thiết bị vào ngày này'; return; }
        var L = dev.b[k], x = v + L.c, e = 1e-9 * 100, g = x < L.fl - e || x > L.fu + e ? 2 : x >= L.al - e && x <= L.au + e ? 0 : 1;
        worst = Math.max(worst, g);
        b.className = 'badge no-dot tone-' + TONE[g]; b.textContent = WORD[g];
        out.insertBefore(document.createTextNode('Giá trị thực ' + vn(x) + ' ' + UNIT[k] + ' '), b);
        var step = k === 'temp' ? dev.rt : dev.rr;
        if (step && Math.abs(v / step - Math.round(v / step)) > 1e-6) { var n = document.createElement('small'); n.className = 'warn-text'; n.textContent = 'Độ chia của thiết bị là ' + vn(step) + ' ' + UNIT[k] + ', kiểm tra lại số đọc'; out.appendChild(n); }
        var acc = form.querySelector('[data-env-acc=' + k + ']'); if (acc && L.al <= L.au) acc.textContent = vn(L.al) + ' ÷ ' + vn(L.au) + ' ' + UNIT[k];
      });
      form.querySelector('[data-env-warn]').hidden = worst !== 1;
      form.querySelector('[data-env-fail]').hidden = worst !== 2;
      form.querySelector('[data-env-req]').hidden = worst !== 2;
      form.querySelector('[data-env-action]').hidden = worst < 1 && !form.elements.action_taken.value;
      if (dev) {
        form.querySelector('[data-env-code]').textContent = dev.code;
        var flag = d.envOld && day === d.envDate ? d.envFlag : dev.broken ? 'broken' : dev.due && dev.due < day ? 'overdue' : '';
        box.hidden = !flag; if (flag) form.querySelector('[data-env-flagtext]').textContent = FLAG[flag];
      }
    }
    form.addEventListener('input', run); window.addEventListener('pageshow', run); run();
  });
})();
