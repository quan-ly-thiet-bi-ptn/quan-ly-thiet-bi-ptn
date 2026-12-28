'use strict';
// Cài web lên màn hình chính điện thoại (PWA). Đặt trước phiên đăng nhập: tệp công khai, không có dữ liệu.
const path = require('path');
const express = require('express');
const { asset } = require('./assets');

const router = express.Router();

function manifest(appName = process.env.APP_NAME || 'Quản lý thiết bị PTN') {
  const png = (file, size, purpose) => ({ src: asset(`icons/${file}`), sizes: `${size}x${size}`, type: 'image/png', purpose });
  return {
    id: '/thao-tac', name: appName, short_name: /thử \(|staging/i.test(appName) ? 'PTN bản thử' : 'Thiết bị PTN', lang: 'vi',
    start_url: '/thao-tac', scope: '/', display: 'standalone', background_color: '#f5f6fa', theme_color: '#1e1b3a',
    icons: [png('icon-192.png', 192, 'any'), png('icon-512.png', 512, 'any'), png('icon-maskable-512.png', 512, 'maskable')],
    shortcuts: [{ name: 'Quét mã thiết bị', url: '/thao-tac/quet' }],
  };
}

router.get('/manifest.webmanifest', (req, res) => res.type('application/manifest+json').set('Cache-Control', 'no-cache').send(JSON.stringify(manifest())));
router.get('/sw.js', (req, res) => res.set('Cache-Control', 'no-cache').sendFile(path.join(__dirname, '..', 'public', 'sw.js')));

module.exports = { router, manifest };
