// Quét mã QR trên tem thiết bị. Hình camera chỉ xử lý trên máy, không gửi đi.
// Chỉ lấy mã thiết bị trong địa chỉ; không bao giờ mở địa chỉ đọc được từ mã QR.
(function () {
  'use strict';
  var box = document.querySelector('[data-scan]');
  if (!box || !window.jsQR) return;
  var video = box.querySelector('video'), msg = box.querySelector('[data-scan-msg]'), again = box.querySelector('[data-scan-start]'), file = document.getElementById('scan-file');
  var canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
  var stream = null, done = false, last = 0, session = 0;

  function say(t) { if (msg.textContent !== t) msg.textContent = t; }
  function tokenOf(text) { var m = /\/q\/([a-f0-9]{8,32})(?:[/?#]|$)/i.exec(String(text || '').trim()); return m ? m[1].toLowerCase() : null; }
  function read(src, w, h, max) {
    var k = Math.min(1, max / Math.max(w, h));
    canvas.width = Math.max(1, Math.round(w * k)); canvas.height = Math.max(1, Math.round(h * k));
    ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
    var d = ctx.getImageData(0, 0, canvas.width, canvas.height), r = window.jsQR(d.data, d.width, d.height);
    return r ? r.data : null;
  }
  function found(text) {
    var t = tokenOf(text);
    if (!t) { say('Đây không phải mã QR trên tem thiết bị. Đưa tem thiết bị vào khung.'); return false; }
    done = true; say('Đã đọc được mã. Đang mở thiết bị…'); stop();
    if (navigator.vibrate) navigator.vibrate(60);
    location.href = '/thao-tac/ma/' + t;
    return true;
  }
  function stop() { session += 1; if (stream) stream.getTracks().forEach(function (t) { t.stop(); }); stream = null; video.srcObject = null; }
  function loop(now) {
    if (!stream || done) return;
    if (now - last > 180 && video.readyState >= 2 && video.videoWidth) {
      last = now;
      var text = read(video, video.videoWidth, video.videoHeight, 720);
      if (text && found(text)) return;
    }
    requestAnimationFrame(loop);
  }
  function fail(e) {
    again.hidden = false; box.classList.remove('is-live');
    say(e && e.name === 'NotAllowedError' ? 'Chưa được phép dùng camera. Cho phép camera trong cài đặt trình duyệt rồi bấm “Mở lại camera”, hoặc chụp ảnh mã QR.'
      : 'Không mở được camera. Bấm “Chụp hoặc chọn ảnh mã QR” hoặc tìm theo mã thiết bị.');
  }
  function start() {
    done = false; again.hidden = true;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return fail();
    stop(); var mine = session; say('Đang mở camera…');
    navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } } }).then(function (s) {
      if (mine !== session || document.hidden) { s.getTracks().forEach(function (t) { t.stop(); }); if (mine === session) again.hidden = false; return; }
      stream = s; video.srcObject = s; box.classList.add('is-live');
      return video.play().then(function () { if (stream !== s) return; say('Đưa mã QR trên tem thiết bị vào khung.'); requestAnimationFrame(loop); });
    }).catch(function (e) { if (mine === session) { stop(); fail(e); } });
  }
  again.addEventListener('click', start);
  file.addEventListener('change', function () {
    var f = file.files && file.files[0]; if (!f) return;
    say('Đang đọc ảnh…');
    createImageBitmap(f).then(function (b) {
      var text = read(b, b.width, b.height, 1600) || read(b, b.width, b.height, 800);
      if (!text) say('Không thấy mã QR trong ảnh. Chụp gần hơn, đủ sáng, giữ chắc tay.'); else found(text);
    }).catch(function () { say('Không đọc được ảnh này. Hãy chụp lại.'); });
    file.value = '';
  });
  // Tắt camera khi rời trang hoặc chuyển ứng dụng, mở lại khi quay về.
  document.addEventListener('visibilitychange', function () { if (document.hidden) stop(); else if (!done) start(); });
  window.addEventListener('pagehide', stop);
  window.addEventListener('pageshow', function (e) { if (e.persisted) start(); });
  start();
})();
