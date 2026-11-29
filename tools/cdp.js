#!/usr/bin/env node
'use strict';
/* CDP üzerinden ekran görüntüsü / komut çalıştırma (bağımlılık yok). */
const http = require('http');

function getJSON(path) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: 9222, path, timeout: 5000 }, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => resolve(d));
    }).on('error', reject);
  });
}

(async () => {
  const mode = process.argv[2] || 'shot';
  const targets = JSON.parse(await getJSON('/json'));
  const page = targets.find((t) => t.type === 'page' && /index\.html$/.test(t.url));
  if (!page) { console.error('sayfa bulunamadı'); process.exit(1); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const msgId = ++id;
    pending.set(msgId, { resolve, reject });
    ws.send(JSON.stringify({ id: msgId, method, params }));
  });
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
    }
  };
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  await send('Page.enable');
  if (mode === 'shot') {
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    require('fs').writeFileSync(process.argv[3] || 'shot.png', Buffer.from(shot.data, 'base64'));
    console.log('screenshot kaydedildi');
    process.exit(0);
  } else if (mode === 'eval') {
    const out = await send('Runtime.evaluate', { expression: process.argv[3], returnByValue: true, awaitPromise: true });
    console.log(JSON.stringify(out.result, null, 2));
    process.exit(0);
  } else if (mode === 'click') {
    const out = await send('Runtime.evaluate', { expression: `(() => { const el = document.querySelector(${JSON.stringify(process.argv[3])}); if (!el) return 'NOT_FOUND'; el.click(); return 'CLICKED'; })()`, returnByValue: true });
    console.log(JSON.stringify(out.result));
    process.exit(0);
  }
})().catch((e) => { console.error('CDP hata:', e.message); process.exit(1); });
