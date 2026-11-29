#!/usr/bin/env node
/*
 * Tor Expert Bundle'ı (Windows x64) indirir, SHA-256'sını doğrular ve
 * electron/tools/tor/win32-x64/ altına yerleştirir.
 *
 * Tor, MoDPI'nin "son çıkış yolu"dur: hiçbir atlatma tekniğinin açamadığı
 * siteler motorun --fallback-file seçeneğiyle bu yerel SOCKS5 vekilinden
 * geçirilir. Tor gömülü gelmezse özellik yalnızca bilgisayarda zaten çalışan
 * bir Tor (9050/9150) bulunduğunda kullanılabilir.
 *
 * Paket resmî Tor Project arşivinden indirilir ve sabitlenmiş SHA-256 ile
 * denetlenir; değiştirilmiş bir indirme reddedilir. Tor, BSD-3-Clause
 * lisansıyla dağıtılır (TOR-LICENSE.txt paketle birlikte gelir).
 */
const https = require('https');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const VERSION = '16.0.1';
const URL = `https://dist.torproject.org/torbrowser/${VERSION}/tor-expert-bundle-windows-x86_64-${VERSION}.tar.gz`;
// Tor Project'in imzalı sha256sums-signed-build.txt dosyasından:
const SHA256 = '9eed3c3ff1fe43df034ce360196c9ec95472560d77ff55614d0cd5120edea27b';

const outDir = path.join(__dirname, '..', 'electron', 'tools', 'tor', 'win32-x64');
const BIN = path.join(outDir, 'modpi-tor.exe');

function download(url, dest) {
  return new Promise((resolve, reject) => {
    const f = fs.createWriteStream(dest);
    const go = (u) => https.get(u, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) { res.resume(); return go(res.headers.location); }
      if (res.statusCode !== 200) return reject(new Error('HTTP ' + res.statusCode));
      res.pipe(f); f.on('finish', () => f.close(resolve));
    }).on('error', reject);
    go(url);
  });
}

function untar(file, dest) {
  // Windows 10+ kendi bsdtar'ı .tar.gz okur (GNU tar "C:" yolunu uzak makine sanır).
  const tar = process.platform === 'win32'
    ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
    : 'tar';
  execFileSync(tar, ['-xzf', file, '-C', dest], { stdio: 'inherit' });
}

function copyTree(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const ent of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, ent.name);
    const dst = path.join(to, ent.name);
    if (ent.isDirectory()) copyTree(src, dst);
    else if (ent.isFile()) fs.copyFileSync(src, dst);
  }
}

(async () => {
  if (fs.existsSync(BIN)) {
    console.log(`[tor] hazır: ${path.relative(process.cwd(), BIN)} (yeniden indirmek için silin)`);
    return;
  }
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'tor-bundle-'));
  try {
    const tgz = path.join(work, `tor-expert-bundle-windows-x86_64-${VERSION}.tar.gz`);
    console.log(`[tor] indiriliyor ${URL}`);
    await download(URL, tgz);
    const got = crypto.createHash('sha256').update(fs.readFileSync(tgz)).digest('hex');
    if (got !== SHA256) {
      console.error(`[tor] SHA-256 uyuşmuyor!\n  beklenen ${SHA256}\n  gelen    ${got}`);
      process.exit(1);
    }
    console.log('[tor] SHA-256 doğrulandı');

    untar(tgz, work);
    // Paket ya doğrudan (tor/, data/, docs/) ya da tek bir kök klasör altında açılır.
    let root = work;
    if (!fs.existsSync(path.join(root, 'tor', 'tor.exe'))) {
      const child = fs.readdirSync(work, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => path.join(work, e.name))
        .find((d) => fs.existsSync(path.join(d, 'tor', 'tor.exe')));
      if (!child) throw new Error('paket içinde tor/tor.exe yok');
      root = child;
    }
    const torDir = path.join(root, 'tor');

    // tor.exe + pluggable_transports (obfs4/webtunnel/meek, köprü satırları için).
    copyTree(torDir, outDir);
    // Coğrafi veri: Tor'un bağlantı kurarken kullandığı geoip/geoip6 dosyaları.
    copyTree(path.join(root, 'data'), path.join(outDir, 'data'));
    // Lisans metni (Tor BSD-3-Clause + bileşen lisansları) docs/tor.txt içindedir.
    const lic = [path.join(root, 'docs', 'tor.txt'), path.join(root, 'LICENSE')].find((p) => fs.existsSync(p));
    if (lic) fs.copyFileSync(lic, path.join(outDir, 'TOR-LICENSE.txt'));
    else console.warn('[tor] uyarı: pakette lisans metni bulunamadı');

    // Süreç adı MoDPI'ye özgü olsun: kaldırma/güncelleme sırasında
    // "modpi-tor.exe" güvenle sonlandırılabilir, kullanıcının Tor Browser'ı değil.
    fs.copyFileSync(path.join(torDir, 'tor.exe'), BIN);

    console.log(`[tor] ${VERSION} -> ${path.relative(process.cwd(), outDir)}`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
})().catch((e) => { console.error('[tor]', e.message); process.exit(1); });
