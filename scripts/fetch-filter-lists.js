'use strict';

/*
 * Süzgeç listelerini tools/filter-lists/ altına indirir.
 *
 *   node scripts/fetch-filter-lists.js
 *
 * scripts/build-extension-filters.js bu dosyaları okur; liste güncellemek için
 * önce bu betik, sonra derleme çalıştırılır (npm run fetch:filters &&
 * npm run build:filters).
 *
 * Bir liste birden fazla kaynaktan gelebilir: aynı konuyu işleyen EasyList ve
 * uBO listeleri (ör. çerez bildirimleri) tek dosyada birleştirilir, panelde tek
 * anahtar olarak görünür. Kaynak sırası korunur; her kaynağın başlığı yorum
 * olarak yazılır ki dosyadan hangi lisansın geldiği görülsün.
 *
 * Dosyalar atomik yazılır (önce .tmp, sonra taşıma): indirme yarıda kalırsa
 * eski liste bozulmadan durur.
 */

const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, '..', 'tools', 'filter-lists');
const TIMEOUT_MS = 90_000;
const RETRIES = 3;

const ADGUARD = 'https://filters.adtidy.org/extension/ublock/filters/';
const UBO = 'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/';
const FANBOY = 'https://secure.fanboy.co.nz/';

const LISTS = [
  {
    file: 'easylist.txt',
    sources: [{ url: 'https://easylist.to/easylist/easylist.txt', license: 'CC BY-SA 3.0 / GPLv3' }],
  },
  {
    file: 'easyprivacy.txt',
    sources: [{ url: 'https://easylist.to/easylist/easyprivacy.txt', license: 'CC BY-SA 3.0 / GPLv3' }],
  },
  {
    file: 'ublock-filters.txt',
    sources: [{ url: UBO + 'filters.txt', license: 'GPLv3' }],
  },
  {
    file: 'ublock-badware.txt',
    sources: [{ url: UBO + 'badware.txt', license: 'GPLv3' }],
  },
  {
    file: 'ublock-experimental.txt',
    sources: [{ url: UBO + 'experimental.txt', license: 'GPLv3' }],
  },
  {
    file: 'peter-lowe.txt',
    sources: [{
      url: 'https://pgl.yoyo.org/adservers/serverlist.php?hostformat=adblockplus&showintro=0&mimetype=plaintext',
      license: 'MClee/BSD (pgl.yoyo.org)',
    }],
  },
  {
    /* AdGuard numaralandırması: 8 Felemenkçe, 11 mobil reklamlar, 13 Türkçe. */
    file: 'adguard-turkish.txt',
    sources: [{ url: ADGUARD + '13.txt', license: 'GPLv3' }],
  },
  {
    file: 'adguard-mobile.txt',
    sources: [{ url: ADGUARD + '11.txt', license: 'GPLv3' }],
  },
  {
    file: 'lan-block.txt',
    sources: [{ url: UBO + 'lan-block.txt', license: 'GPLv3' }],
  },
  {
    file: 'urlhaus.txt',
    sources: [{
      url: 'https://malware-filter.gitlab.io/malware-filter/urlhaus-filter-online.txt',
      license: 'CC BY-SA 4.0 (malware-filter)',
    }],
  },
  {
    /* Panelde tek anahtar: iki liste aynı bildirimleri farklı sitelerde
     * yakalıyor, birlikte kullanılmak üzere yazılmışlar. */
    file: 'cookie-notices.txt',
    sources: [
      { url: FANBOY + 'fanboy-cookiemonster.txt', license: 'CC BY-SA 3.0' },
      { url: UBO + 'annoyances-cookies.txt', license: 'GPLv3' },
    ],
  },
  {
    file: 'notifications.txt',
    sources: [{ url: FANBOY + 'fanboy-notifications.txt', license: 'CC BY-SA 3.0' }],
  },
  {
    file: 'other-annoyances.txt',
    sources: [
      { url: FANBOY + 'fanboy-annoyance.txt', license: 'CC BY-SA 3.0' },
      { url: UBO + 'annoyances-others.txt', license: 'GPLv3' },
    ],
  },
  {
    file: 'social-widgets.txt',
    sources: [{ url: FANBOY + 'fanboy-social.txt', license: 'CC BY-SA 3.0' }],
  },
];

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/* Liste dosyası düz metin olmalı: HTML hata sayfası ya da boş yanıt kabul
 * edilmez, yoksa derleme anlamsız kurallar üretir. */
function looksLikeList(text) {
  if (!text || text.length < 1024) return false;
  if (/^\s*<(!doctype|html)/i.test(text)) return false;
  const first = text.split(/\r?\n/).find((l) => l.trim()) || '';
  return first.startsWith('!') || first.startsWith('[');
}

async function download(url) {
  let lastError = null;
  for (let attempt = 1; attempt <= RETRIES; attempt++) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(url, { redirect: 'follow', signal: ac.signal });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const text = await res.text();
      if (!looksLikeList(text)) throw new Error('liste biçiminde değil (' + text.length + ' bayt)');
      return text;
    } catch (e) {
      lastError = e;
      if (attempt < RETRIES) await sleep(1000 * attempt);
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(`${url}: ${(lastError && lastError.message) || 'indirilemedi'}`);
}

function writeAtomic(file, text) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  let failed = 0;

  // İsteğe bağlı: yalnızca adı verilen listeler tazelenir.
  const only = process.argv.slice(2).filter((a) => !a.startsWith('-'));
  const wanted = only.length ? LISTS.filter((l) => only.includes(l.file)) : LISTS;
  for (const name of only) {
    if (!LISTS.some((l) => l.file === name)) console.error(`  ?   bilinmeyen liste: ${name}`);
  }

  for (const list of wanted) {
    const parts = [];
    try {
      for (const src of list.sources) {
        const text = await download(src.url);
        parts.push(`! ==== ${src.url} (${src.license}) ====`, text.replace(/\s+$/, ''));
        console.log(`  ok  ${list.file} <- ${src.url} (${(text.length / 1024 / 1024).toFixed(2)} MB)`);
      }
      const file = path.join(OUT, list.file);
      writeAtomic(file, parts.join('\n\n') + '\n');
      console.log(`  yazıldı tools/filter-lists/${list.file}: ${(fs.statSync(file).size / 1024 / 1024).toFixed(2)} MB`);
    } catch (e) {
      failed++;
      console.error(`  !   ${list.file}: ${e.message}`);
    }
  }

  if (failed) {
    console.error(`\n${failed} liste indirilemedi; var olan dosyalar korundu.`);
    process.exit(1);
  }
  console.log(`\n${wanted.length} liste güncel.`);
})().catch((e) => {
  console.error(e && e.message ? e.message : e);
  process.exit(1);
});
