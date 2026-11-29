'use strict';

/* Marka listesi ortak dosyadan: aynı adlar filter.js ve DNS listesinde de
 * kullanılıyor. Service worker klasik (module değil) olduğu için
 * importScripts ile yüklenir. */
importScripts('brands.js');

/*
 * MoDPI Reklam Engelleyici — arka plan (service worker).
 *
 * Üç iş yapar:
 *   1. Uygulamanın ana anahtarını okur (state.json, MoDPI yazar). Uygulamada
 *      reklam engelleme kapatılınca eklenti de engellemez: ikisi eşit kalır.
 *   2. Açıkken ağ tarafını kurar: uBlock Origin'in kullandığı listelerden
 *      derlenen statik kural setleri (rules/core.json, rules/extra.json) ve
 *      ayarlara göre üretilen dinamik kurallar (bahis markaları, reklam
 *      yolları, kapatılan siteler).
 *   3. Sayfa içi süzgece alan adına özel kozmetik seçicileri verir
 *      (cosmetics.json).
 *
 * Sayfa içi gizleme filter.js'te; ayarlar chrome.storage.local'da ve iki
 * taraf da aynı anahtarları okur.
 */

const LIST_DEFAULTS = {
  easylist: true,
  easyprivacy: true,
  ublock: true,
  ublockbadware: true,
  adguardtr: true,
  peterlowe: true,
  adguardmobile: true,
  urlhaus: true,
  lanblock: true,
  cookies: true,
  annoyances: true,
  social: true,
  notifications: true,
  ublockexp: false,   // deneysel: varsayılan olarak kapalı
};

const DEFAULTS = {
  on: true,           // bu tarayıcıda engelleme (ana anahtarın altındaki anahtar)
  filters: true,      // filtre listeleri (aşağıdaki tek tek seçimlerin anahtarı)
  lists: LIST_DEFAULTS, // hangi uBlock/EasyList listeleri açık
  cosmetic: true,     // sayfa içi reklam öğelerini gizle
  aggressive: true,   // genel reklam kapları, dış reklam banner'ları, boşluklar
  betting: true,      // bahis reklamları (marka adı geçen görsel/çerçeve/adres)
  youtube: true,      // video içi reklamlar
  paths: true,        // reklam adresi kalıpları (/ads/, /banners/ ...)
  disabledSites: [],  // engellemenin kapalı olduğu alan adları
};

/* Kural setlerinin adı manifestten okunur: liste büyüyünce dosya sayısı
 * değişse de arka planın haberi olur. */
const RULESETS = ((chrome.runtime.getManifest().declarative_net_request || {}).rule_resources || [])
  .map((r) => r.id);
const LIST_RULESETS = RULESETS.filter((id) => id !== 'core');
const ALARM = 'modpi:app-state';

/* Dinamik kural kimlikleri sabit aralıklarda: ayar değişince hangi kuralların
 * bizim olduğunu bilmek için aralık yeter. */
const SITE_ID_MIN = 8000;
const SITE_ID_MAX = 8099;
const PATH_ID_MIN = 9000;
const PATH_ID_MAX = 9099;
const BET_ID_MIN = 9100;
const BET_ID_MAX = 9299;

/* Reklam adresi kalıpları: yalnızca görsel, çerçeve ve medya kesilir; sayfanın
 * betikleri ve stilleri kesilmez ki site çalışmaya devam etsin. Liste
 * kuralları zaten bunu yapar; buradakiler onların kapsamadığı yollar için.
 * Banner'lar çoğu Türkçe film/dizi sitesinde sayfanın kendi alan adından
 * geliyor; alan adı listesi onları yakalayamaz, yol kalıbı yakalar. */
const AD_PATH_FILTERS = [
  '*/ads/*',
  '*/adserver/*',
  '*/advert*',
  '*/banners/*',
  '*/banner-ad*',
  '*/ad-banner*',
  '*/reklam*',
  '*/popunder*',
  '*/sponsor-banner*',
  '*/adsense/*',
  '*/banner*',
  '*/adv/*',
  '*/affiliate*',
  '*/promo/banner*',
  '*/images/ads/*',
  '*/uploads/ads/*',
  '*/uploads/banner*',
  '*/uploads/reklam*',
];

/* Bahis reklamları: marka adı adreste geçiyorsa istek hiç yapılmaz. Alan adı
 * listesi motorda; buradaki kurallar aynı markanın sitenin kendi CDN'inden
 * gelen banner'ını da (ör. /banners/palacebet.jpg) keser. Marka listesi
 * brands.js'te tek kaynak; boşluklu yazımlar adreste geçmez, atlanır. */
const BET_FILTERS = (Array.isArray(self.MODPI_BET_BRANDS) ? self.MODPI_BET_BRANDS : [])
  .filter((b) => b && !/\s/.test(b));

/* Site kuralı: engelleme kapatılan sitede ağ kuralları da durur. */
function siteRules(settings) {
  const list = Array.isArray(settings.disabledSites) ? settings.disabledSites : [];
  const out = [];
  list.slice(0, 100).forEach((raw, i) => {
    const d = String(raw || '').trim().toLowerCase().replace(/^www\./, '');
    if (!d || !/^[a-z0-9.-]+$/.test(d)) return;
    out.push({
      id: SITE_ID_MIN + i,
      priority: 500,
      action: { type: 'allowAllRequests' },
      condition: { urlFilter: '||' + d + '^', resourceTypes: ['main_frame', 'sub_frame'] },
    });
  });
  return out;
}

function pathRules(settings) {
  const out = [];
  if (settings.paths) {
    AD_PATH_FILTERS.forEach((f, i) => {
      out.push({
        id: PATH_ID_MIN + i,
        priority: 1,
        action: { type: 'block' },
        condition: { urlFilter: f, resourceTypes: ['image', 'sub_frame', 'media'] },
      });
    });
  }
  if (settings.betting) {
    BET_FILTERS.slice(0, BET_ID_MAX - BET_ID_MIN + 1).forEach((f, i) => {
      out.push({
        id: BET_ID_MIN + i,
        priority: 2,
        action: { type: 'block' },
        condition: {
          urlFilter: f,
          resourceTypes: ['image', 'sub_frame', 'media', 'xmlhttprequest', 'script'],
        },
      });
    });
  }
  return out;
}

async function getSettings() {
  try {
    const got = await chrome.storage.local.get('settings');
    const stored = got && got.settings ? got.settings : {};
    return {
      ...DEFAULTS,
      ...stored,
      lists: { ...LIST_DEFAULTS, ...(stored.lists || {}) },
    };
  } catch {
    return { ...DEFAULTS, lists: { ...LIST_DEFAULTS } };
  }
}

/* Uygulamanın yazdığı ana anahtar. Dosya okunamazsa (eski kopya, eksik
 * kurulum) engelleme açık varsayılır: kullanıcı eklentiyi zaten engellemek
 * için kurdu. */
async function readAppState() {
  try {
    const url = chrome.runtime.getURL('state.json') + '?t=' + Date.now();
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return null;
    const j = await res.json();
    return { appOn: j.adBlock !== false, updated: Number(j.updated) || 0 };
  } catch {
    return null;
  }
}

/* Panelde açık olan listeler kural seti olarak açılır; kapalı olanlar
 * kapatılır. Böylece kullanıcı EasyList'i kapatıp yalnızca AdGuard Türkçe ile
 * çalışabiliyor. "core" elle yazılan reklam ucu kurallarıdır ve filtre
 * listeleri ana anahtarına bağlıdır. */
async function applyRuleset(settings, active) {
  let enabled;
  try {
    enabled = await chrome.declarativeNetRequest.getEnabledRulesets();
  } catch {
    return;
  }
  const want = new Set();
  if (active && settings.filters !== false) {
    want.add('core');
    const lists = settings.lists || {};
    for (const id of LIST_RULESETS) if (lists[id] !== false) want.add(id);
  }

  const off = enabled.filter((id) => RULESETS.includes(id) && !want.has(id));
  if (off.length) {
    try {
      await chrome.declarativeNetRequest.updateEnabledRulesets({ disableRulesetIds: off });
    } catch (e) {
      console.warn('MoDPI: kural setleri kapatılamadı', e);
    }
  }

  const on = [...want].filter((id) => !enabled.includes(id));
  if (!on.length) return;
  try {
    await chrome.declarativeNetRequest.updateEnabledRulesets({ enableRulesetIds: on });
  } catch (e) {
    // Kural bütçesi başka eklentilerce doldurulduysa çekirdek set yeter.
    console.warn('MoDPI: tam liste açılamadı, çekirdek kurallar kullanılıyor', e);
    try {
      await chrome.declarativeNetRequest.updateEnabledRulesets({ enableRulesetIds: ['core'] });
    } catch (e2) {
      console.warn('MoDPI: çekirdek kurallar da açılamadı', e2);
    }
  }
}

async function applyDynamicRules(settings, active) {
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  const mine = existing
    .map((r) => r.id)
    .filter((id) =>
      (id >= SITE_ID_MIN && id <= SITE_ID_MAX) ||
      (id >= PATH_ID_MIN && id <= PATH_ID_MAX) ||
      (id >= BET_ID_MIN && id <= BET_ID_MAX)
    );
  const rules = siteRules(settings);
  if (active) rules.push(...pathRules(settings));
  await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: mine, addRules: rules });
}

async function setBadge(active) {
  try {
    await chrome.action.setBadgeBackgroundColor({ color: active ? '#1a7f37' : '#8b8f94' });
    await chrome.action.setBadgeText({ text: active ? '' : 'OFF' });
  } catch {
    /* rozet desteklenmiyorsa sorun değil */
  }
}

/* Ayarları ve uygulama durumunu birleştirip her iki tarafa da yazar.
 * seenAppOn: sayfadan gelen taze değer (state.json'ı tekrar okumaya gerek yok).
 *
 * Tüm tazelemeler sıraya girer: aynı anda iki refresh() çalışırsa ikisi de
 * aynı dinamik kural kimliklerini eklemeye çalışır ve Chrome "Rule with id
 * 9000 does not have a unique ID." diyerek ikincisini reddeder. Bu yüzden
 * gelen çağrılar tek bir zincire eklenir. */
let refreshChain = Promise.resolve();

function refresh(seenAppOn) {
  const run = refreshChain
    .then(() => refreshNow(seenAppOn))
    .catch((e) => {
      console.warn('MoDPI: ayarlar uygulanamadı', e);
      return null;
    });
  refreshChain = run.then(() => {}, () => {});
  return run;
}

async function refreshNow(seenAppOn) {
  const settings = await getSettings();
  let appOn;
  if (typeof seenAppOn === 'boolean') {
    appOn = seenAppOn;
  } else {
    const st = await currentAppState();
    appOn = st ? st.appOn : true;
  }
  const active = appOn && settings.on;
  // Sayfadan gelen taze değer önbelleğe de yazılır: yoklamalar beklemesin.
  stateValue = { appOn, updated: Date.now() };
  stateAt = Date.now();
  try {
    await chrome.storage.local.set({ appOn, settings });
  } catch {
    /* depo yazılamazsa kural yine uygulanır */
  }
  try {
    await applyRuleset(settings, active);
    await applyDynamicRules(settings, active);
  } catch (e) {
    console.warn('MoDPI: kurallar uygulanamadı', e);
  }
  await setBadge(active);
  return { appOn, active, settings };
}

/* ---------- kozmetik seçiciler ---------- */

let cosmeticsPromise = null;

function loadCosmetics() {
  if (!cosmeticsPromise) {
    cosmeticsPromise = (async () => {
      try {
        const res = await fetch(chrome.runtime.getURL('cosmetics.json'));
        if (!res.ok) return {};
        return await res.json();
      } catch {
        return {};
      }
    })();
  }
  return cosmeticsPromise;
}

/* Alan adı ve üst alan adları: example.co.uk için example.co.uk, co.uk.
 * uBO da kuralı alt alan adlarına uygular. Seçiciler liste başına yazılır:
 * panelde kapatılan listenin gizlemeleri de uygulanmaz. */
async function cosmeticFor(host) {
  const map = await loadCosmetics();
  const settings = await getSettings();
  if (settings.filters === false) return [];
  const lists = settings.lists || {};
  const parts = String(host || '').toLowerCase().split('.').filter(Boolean);
  const out = [];
  const seen = new Set();
  for (let i = 0; i < parts.length - 1; i++) {
    const domain = parts.slice(i).join('.');
    const entry = map[domain];
    if (!entry) continue;
    let selectors = [];
    if (Array.isArray(entry)) {
      // Eski biçim (düz dizi): tüm listeler açık sayılır.
      selectors = entry;
    } else {
      for (const id of Object.keys(entry)) {
        if (lists[id] === false) continue;
        if (Array.isArray(entry[id])) selectors.push(...entry[id]);
      }
    }
    for (const sel of selectors) {
      if (seen.has(sel)) continue;
      seen.add(sel);
      out.push(sel);
      if (out.length >= 800) return out;
    }
  }
  return out;
}

/* ---------- sayfaya varlık taşıma ---------- */

/* İçerik betikleri chrome-extension:// adreslerini fetch edemez: istek sayfanın
 * kaynağından yapılır ve Chrome "Domains, protocols and ports must match"
 * diyerek reddeder. CSS ve durum dosyası burada (eklentinin kendi kaynağında)
 * okunup mesajla sayfaya verilir. */
const CSS_FILE_RE = /^(cosmetic(-[a-z]+)?|aggressive|youtube)\.css$/;
const cssCache = new Map();

async function cssText(file) {
  if (cssCache.has(file)) return cssCache.get(file);
  let text = '';
  try {
    const res = await fetch(chrome.runtime.getURL(file), { cache: 'no-store' });
    if (res.ok) text = await res.text();
  } catch {
    text = '';
  }
  if (text) cssCache.set(file, text);
  return text;
}

/* Sayfa başına tek istek: içerik betiği gereken dosyaların hepsini birlikte
 * sorar, birleşik metin bir kez önbelleklenir. */
const cssBundleCache = new Map();

async function cssBundle(files) {
  const key = files.join('|');
  if (cssBundleCache.has(key)) return cssBundleCache.get(key);
  const parts = await Promise.all(files.map(cssText));
  const text = parts.filter(Boolean).join('\n');
  cssBundleCache.set(key, text);
  return text;
}

/* Birçok sekme aynı anda durumu sorduğu için dosya kısa süre önbelleklenir;
 * uygulamada anahtar değişince bir saniyelik yoklamada hemen görülür. */
const STATE_TTL = 400;
let stateAt = 0;
let stateValue = null;

async function currentAppState() {
  if (stateValue && Date.now() - stateAt < STATE_TTL) return stateValue;
  stateValue = await readAppState();
  stateAt = Date.now();
  return stateValue;
}

function safeReply(reply, value) {
  try {
    reply(value);
  } catch {
    /* sayfa bu arada kapandıysa yanıt kanalı yok */
  }
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg || typeof msg.type !== 'string') return undefined;

  if (msg.type === 'modpi:state') {
    currentAppState()
      .then((st) => safeReply(reply, st ? { known: true, appOn: st.appOn } : { known: false, appOn: true }))
      .catch(() => safeReply(reply, { known: false, appOn: true }));
    return true;
  }

  if (msg.type === 'modpi:css') {
    const files = Array.isArray(msg.files) ? msg.files.map(String) : [String(msg.file || '')];
    if (!files.length || files.length > 32 || files.some((f) => !CSS_FILE_RE.test(f))) {
      safeReply(reply, { text: '' });
      return undefined;
    }
    cssBundle(files)
      .then((text) => safeReply(reply, { text }))
      .catch(() => safeReply(reply, { text: '' }));
    return true;
  }

  if (msg.type === 'modpi:apply') {
    refresh(typeof msg.appOn === 'boolean' ? msg.appOn : undefined)
      .then((r) => reply(r))
      .catch(() => reply({ ok: false }));
    return true;
  }

  if (msg.type === 'modpi:get') {
    (async () => {
      const settings = await getSettings();
      const got = await chrome.storage.local.get('appOn');
      reply({ settings, appOn: got.appOn !== false });
    })();
    return true;
  }

  if (msg.type === 'modpi:cosmetic') {
    const host = (msg.host || (sender && sender.url ? new URL(sender.url).hostname : '') || '').toString();
    cosmeticFor(host)
      .then((selectors) => reply({ selectors }))
      .catch(() => reply({ selectors: [] }));
    return true;
  }

  return undefined;
});

/* Uygulamanın ana anahtarı sık denetlenir: kapatılınca eklenti de aynı anda
 * dursun. Chrome'un izin verdiği en kısa tekrarlı süre 30 saniyedir. */
chrome.runtime.onInstalled.addListener(() => {
  try { chrome.alarms.create(ALARM, { periodInMinutes: 0.5 }); } catch { /* yoksa atlanır */ }
  refresh();
});

chrome.runtime.onStartup.addListener(() => {
  try { chrome.alarms.create(ALARM, { periodInMinutes: 0.5 }); } catch { /* yoksa atlanır */ }
  refresh();
});

if (chrome.alarms && chrome.alarms.onAlarm) {
  chrome.alarms.onAlarm.addListener((a) => {
    if (a && a.name === ALARM) refresh();
  });
}

/* Service worker her uyandığında durum tazelenir: uygulama kapalıyken de son
 * ayar geçerli kalır. */
refresh();
