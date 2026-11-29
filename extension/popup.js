'use strict';

/*
 * Eklenti paneli: uygulamadaki ana anahtarla eşit çalışan tek bir aç/kapa,
 * filtre listeleri (liste bazında seçim) ve sayfa içi süzgecin ayarları.
 * Ayarlar chrome.storage.local'da tutulur; filter.js ve background.js aynı
 * anahtarları okur, değişiklik anında uygulanır.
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
  ublockexp: false,
};

const DEFAULTS = {
  on: true,
  filters: true,
  lists: LIST_DEFAULTS,
  cosmetic: true,
  aggressive: true,
  betting: true,
  youtube: true,
  paths: true,
  disabledSites: [],
};

/* [satır, anahtar, liste kimliği] — manifestteki kural seti kimlikleriyle aynı.
 * Kural seti olmayan (yalnızca sayfa içi gizleme üreten) listeler de burada:
 * aç/kapa durumu cosmetic-<liste>.css dosyasını yönetir. */
const LIST_ROWS = [
  ['#rowEasyList', '#swEasyList', 'easylist'],
  ['#rowEasyPrivacy', '#swEasyPrivacy', 'easyprivacy'],
  ['#rowPeterlowe', '#swPeterlowe', 'peterlowe'],
  ['#rowUblock', '#swUblock', 'ublock'],
  ['#rowAdguardmobile', '#swAdguardmobile', 'adguardmobile'],
  ['#rowLanblock', '#swLanblock', 'lanblock'],
  ['#rowUblockbadware', '#swUblockbadware', 'ublockbadware'],
  ['#rowUrlhaus', '#swUrlhaus', 'urlhaus'],
  ['#rowCookies', '#swCookies', 'cookies'],
  ['#rowNotifications', '#swNotifications', 'notifications'],
  ['#rowAnnoyances', '#swAnnoyances', 'annoyances'],
  ['#rowSocial', '#swSocial', 'social'],
  ['#rowUblockexp', '#swUblockexp', 'ublockexp'],
  ['#rowAdguardtr', '#swAdguardtr', 'adguardtr'],
];

const $ = (sel) => document.querySelector(sel);

let settings = { ...DEFAULTS, lists: { ...LIST_DEFAULTS } };
let appOn = true;
let host = '';
let tabId = null;

function domainOf(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

async function send(msg) {
  try {
    return await chrome.runtime.sendMessage(msg);
  } catch {
    return null;
  }
}

function siteOff() {
  if (!host) return false;
  const list = Array.isArray(settings.disabledSites) ? settings.disabledSites : [];
  return list.some((d) => {
    const s = String(d || '').toLowerCase();
    return s && (host === s || host.endsWith('.' + s));
  });
}

function setRow(rowSel, inputSel, on, locked) {
  const input = $(inputSel);
  if (input) {
    input.checked = !!on;
    input.disabled = !!locked;
  }
  const row = $(rowSel);
  if (row) row.classList.toggle('disabled', !!locked);
}

function render() {
  const blocking = appOn && settings.on;
  const lists = { ...LIST_DEFAULTS, ...(settings.lists || {}) };

  $('#stateLine').textContent = !appOn
    ? 'MoDPI kapalı'
    : settings.on
      ? 'Açık'
      : 'Kapalı';
  const pill = $('#statePill');
  if (pill) pill.classList.toggle('off', !blocking);
  $('#masterDesc').textContent = appOn
    ? 'MoDPI ayarıyla eşit: uygulamada kapatınca burada da durur.'
    : 'MoDPI → Ayarlar → Reklam ve izleyici engelleme anahtarını açın.';

  const master = $('#swOn');
  master.checked = !!settings.on;
  master.disabled = !appOn;

  const listsLocked = !blocking || !settings.filters;
  let onCount = 0;
  for (const [row, input, id] of LIST_ROWS) {
    const on = lists[id] !== false;
    if (on) onCount++;
    setRow(row, input, on, listsLocked);
  }

  const statLists = $('#statLists');
  if (statLists) statLists.textContent = onCount + '/' + LIST_ROWS.length;

  $('#filtersDesc').textContent = !blocking
    ? 'Engelleme kapalıyken ağ kuralları da durur.'
    : !settings.filters
      ? 'Kapalı: reklam istekleri yüklenir.'
      : onCount + '/' + LIST_ROWS.length + ' liste açık. Kendi seçiminizi yapabilirsiniz.';

  setRow('#rowFilters', '#swFilters', settings.filters, !blocking);
  setRow('#rowCosmetic', '#swCosmetic', settings.cosmetic, !blocking);
  setRow('#rowAggressive', '#swAggressive', settings.aggressive, !blocking);
  setRow('#rowBetting', '#swBetting', settings.betting, !blocking);
  setRow('#rowPaths', '#swPaths', settings.paths, !blocking);
  setRow('#rowYoutube', '#swYoutube', settings.youtube, !blocking);

  if (host) {
    $('#siteHost').textContent = siteOff()
      ? host + ' — burada engelleme kapalı'
      : host;
    setRow('#siteRow', '#swSite', !siteOff(), !blocking);
  } else {
    $('#siteRow').classList.add('disabled');
    $('#siteHost').textContent = 'Bu sayfada site kuralı yok';
    $('#swSite').disabled = true;
  }
}

async function count() {
  // Sayaç kartı: büyük sayı + durum notu. Metin tek satırda toplanmaz ki
  // panelde sayı hızlı okunsun.
  const num = $('#statNum');
  const note = $('#statNote');
  const show = (n, text) => {
    if (num) num.textContent = n;
    if (note) note.textContent = text;
  };

  if (!appOn || !settings.on) {
    show('—', 'engelleme kapalı');
    return;
  }
  if (tabId == null) {
    show('—', 'sayaç yok');
    return;
  }
  try {
    const r = await chrome.tabs.sendMessage(tabId, { type: 'modpi:stats' });
    const hidden = r && typeof r.hidden === 'number' ? r.hidden : 0;
    show(String(hidden), 'bu sayfada gizlendi');
    if (r && r.active === false) {
      show('—', 'site kuralı dışında');
    }
  } catch {
    show('—', 'sayfayı yenileyin');
  }
}

async function patch(change) {
  settings = { ...settings, ...change };
  try {
    await chrome.storage.local.set({ settings });
  } catch {
    /* depo yazılamazsa panel yine de yeni değeri gösterir */
  }
  await send({ type: 'modpi:apply' });
  render();
  count();
}

async function patchSite(wantBlock) {
  const list = (Array.isArray(settings.disabledSites) ? settings.disabledSites : []).slice();
  const next = list.filter((d) => String(d || '').toLowerCase() !== host);
  if (!wantBlock) next.push(host);
  await patch({ disabledSites: next });
}

async function patchList(id, want) {
  const lists = { ...LIST_DEFAULTS, ...(settings.lists || {}), [id]: !!want };
  // Tek liste açılınca ana "Filtre listeleri" anahtarı da açılır.
  await patch({ lists, filters: want ? true : settings.filters });
}

async function load() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) {
    tabId = tab.id;
    host = domainOf(tab.url || '');
  }
  // Uygulamanın ana anahtarını tazele (state.json'ı arka plan okur).
  await send({ type: 'modpi:apply' });
  try {
    const got = await chrome.storage.local.get(['appOn', 'settings']);
    appOn = got.appOn !== false;
    const s = got.settings || {};
    settings = { ...DEFAULTS, ...s, lists: { ...LIST_DEFAULTS, ...(s.lists || {}) } };
  } catch {
    appOn = true;
    settings = { ...DEFAULTS, lists: { ...LIST_DEFAULTS } };
  }
  render();
  count();
}

$('#swOn').addEventListener('change', (e) => patch({ on: e.target.checked }));
$('#swFilters').addEventListener('change', (e) => patch({ filters: e.target.checked }));
$('#swCosmetic').addEventListener('change', (e) => patch({ cosmetic: e.target.checked }));
$('#swAggressive').addEventListener('change', (e) => patch({ aggressive: e.target.checked }));
$('#swBetting').addEventListener('change', (e) => patch({ betting: e.target.checked }));
$('#swPaths').addEventListener('change', (e) => patch({ paths: e.target.checked }));
$('#swYoutube').addEventListener('change', (e) => patch({ youtube: e.target.checked }));
$('#swSite').addEventListener('change', (e) => patchSite(e.target.checked));

for (const [, input, id] of LIST_ROWS) {
  $(input).addEventListener('change', (e) => patchList(id, e.target.checked));
}

load();
