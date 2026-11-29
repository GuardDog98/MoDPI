#!/usr/bin/env node
'use strict';

/*
 * modpi-core (Windows x64) derleyici.
 *
 *   node scripts/build-core.js
 *
 * Öncelik: ortam değişkeni ZIG (zigcc yolu) → PATH'teki "zig" → yoksa hata.
 * Çıktı: electron/tools/core/win32-x64/modpi-core.exe
 * Zig 0.14.x hedefi: x86_64-windows.win7-gnu (eski sistemlerle de çalışır).
 */

const fs = require('fs');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const srcDir = path.join(root, 'core', 'src');
const sources = fs.readdirSync(srcDir).filter((f) => f.endsWith('.c')).map((f) => path.join(srcDir, f));
const outDir = path.join(root, 'electron', 'tools', 'core', 'win32-x64');
const out = path.join(outDir, 'modpi-core.exe');

function findZig() {
  if (process.env.ZIG && fs.existsSync(process.env.ZIG)) return process.env.ZIG;
  const r = spawnSync('zig', ['version'], { stdio: 'ignore' });
  if (r.status === 0) return 'zig';
  return null;
}

const zig = findZig();
if (!zig) {
  console.error('[core] zig bulunamadı. ZIG ortam değişkenini zig.exe yoluna ayarlayın (ör. ZIG=C:\\zig\\zig.exe) veya zig 0.14.x kurun.');
  process.exit(1);
}
fs.mkdirSync(outDir, { recursive: true });
const args = ['cc', '-target', 'x86_64-windows.win7-gnu', '-std=c11', '-O2', '-o', out, ...sources, '-lws2_32', '-liphlpapi'];
console.log('[core] zig cc →', out);
execFileSync(zig, args, { stdio: 'inherit' });
console.log('[core] tamam');
