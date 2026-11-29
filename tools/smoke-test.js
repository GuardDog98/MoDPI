#!/usr/bin/env node
/*
 * modpi-core uçtan uca testi:
 *  1) motoru başlatır, 2) SOCKS5 CONNECT yapar,
 *  3) TLS el sıkışmayı (SNI'li ClientHello) aynı soket üzerinden tamamlar.
 * Kullanım: node tools/smoke-test.js [host] [strategy]
 */
'use strict';
const net = require('net');
const tls = require('tls');
const { spawn } = require('child_process');
const path = require('path');

const CORE = path.join(__dirname, '..', 'electron', 'tools', 'core', 'win32-x64', 'modpi-core.exe');
const target = process.argv[2] || 'www.youtube.com';
const strategy = process.argv[3] || null;
const PORT = 11080;

function socks5Connect(sock, host, port) {
  return new Promise((resolve, reject) => {
    const onErr = (e) => reject(e);
    sock.once('error', onErr);
    sock.once('data', (d) => {
      sock.removeListener('error', onErr);
      if (d.length < 2 || d[1] !== 0x00) return reject(new Error('SOCKS5 yöntem reddedildi: ' + d.toString('hex')));
      const hostBuf = Buffer.from(host, 'ascii');
      const req = Buffer.concat([
        Buffer.from([0x05, 0x01, 0x00, 0x03, hostBuf.length]),
        hostBuf,
        Buffer.from([(port >> 8) & 0xff, port & 0xff]),
      ]);
      sock.once('data', (d2) => {
        if (d2.length >= 2 && d2[1] === 0x00) return resolve();
        reject(new Error('SOCKS5 CONNECT hata kodu: ' + d2[1]));
      });
      sock.write(req);
    });
    sock.write(Buffer.from([0x05, 0x01, 0x00]));
  });
}

(async () => {
  const args = ['--listen', '127.0.0.1', '--port', String(PORT), '--doh', '--ipv4-only'];
  if (strategy) args.push('--strategy', strategy);
  const engine = spawn(CORE, args, { stdio: ['pipe', 'pipe', 'pipe'] });
  engine.stdout.on('data', (d) => process.stdout.write('[core] ' + d.toString()));
  engine.stderr.on('data', (d) => process.stdout.write('[core:err] ' + d.toString()));

  await new Promise((resolve, reject) => {
    const to = setTimeout(() => reject(new Error('motor ready beklenirken zaman aşımı')), 10000);
    engine.stdout.on('data', (d) => {
      if (d.toString().includes('"ready"')) { clearTimeout(to); resolve(); }
    });
    engine.on('exit', (c) => reject(new Error('motor çıktı: ' + c)));
  });

  const sock = net.connect(PORT, '127.0.0.1');
  sock.on('error', () => {});
  try {
    await socks5Connect(sock, target, 443);
    console.error('SOCKS5 CONNECT başarılı ->', target + ':443');
  } catch (e) {
    console.error('BAĞLANTI BAŞARISIZ:', e.message);
    engine.stdin.write('STOP\n');
    setTimeout(() => process.exit(1), 500);
    return;
  }

  const tlsSock = tls.connect({ socket: sock, servername: target, ALPNProtocols: ['http/1.1'] });
  const doneTimer = setTimeout(() => {
    console.error('TLS ZAMAN AŞIMI');
    process.exit(2);
  }, 20000);
  tlsSock.on('secureConnect', () => {
    clearTimeout(doneTimer);
    console.error('TLS EL SIKIŞMA BAŞARILI — protokol:', tlsSock.getProtocol(), '| cipher:', tlsSock.getCipher().name);
    tlsSock.end();
    engine.stdin.write('STOP\n');
    setTimeout(() => process.exit(0), 500);
  });
  tlsSock.on('error', (e) => {
    clearTimeout(doneTimer);
    console.error('TLS BAŞARISIZ:', e.message);
    engine.stdin.write('STOP\n');
    setTimeout(() => process.exit(1), 500);
  });
})().catch((e) => { console.error('HATA:', e.message); process.exit(1); });
