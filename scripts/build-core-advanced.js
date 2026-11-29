#!/usr/bin/env node
'use strict';
/* modpi-core-adv (Gelişmiş mod / WinDivert, Windows x64) derleyici.
 * Aynı çekirdek, -DMODPI_RAW ile paket düzeyi (Advanced) backend'i açık.
 * Uyarı: WinDivert'in ARM64 sürücüsü yoktur — yalnızca x64. */

const fs = require('fs');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const srcDir = path.join(root, 'core', 'src');
const sources = fs.readdirSync(srcDir).filter((f) => f.endsWith('.c')).map((f) => path.join(srcDir, f));
const outDir = path.join(root, 'electron', 'tools', 'core', 'win32-x64');
const out = path.join(outDir, 'modpi-core-adv.exe');

function findZig() {
  if (process.env.ZIG && fs.existsSync(process.env.ZIG)) return process.env.ZIG;
  const r = spawnSync('zig', ['version'], { stdio: 'ignore' });
  if (r.status === 0) return 'zig';
  return null;
}

const zig = findZig();
if (!zig) {
  console.error('[core-advanced] zig bulunamadı. ZIG ortam değişkenini zig.exe yoluna ayarlayın.');
  process.exit(1);
}
fs.mkdirSync(outDir, { recursive: true });
const args = ['cc', '-target', 'x86_64-windows.win7-gnu', '-std=c11', '-O2', '-DMODPI_RAW', '-o', out, ...sources, '-lws2_32', '-ladvapi32', '-liphlpapi'];
console.log('[core-advanced] zig cc (MODPI_RAW) →', out);
execFileSync(zig, args, { stdio: 'inherit' });
console.log('[core-advanced] tamam');
