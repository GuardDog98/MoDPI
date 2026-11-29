'use strict';

/*
 * YouTube video içi reklamları — tarayıcı tarafı.
 *
 * Asıl iş iki yerde:
 *   - yt-main.js (sayfanın kendi dünyası) oynatıcı verisindeki reklam
 *     listelerini siler: uBlock Origin'in json-prune betiği gibi.
 *   - buradaki betik, yine de reklam gösterilirse atlar: "Reklamı atla"
 *     düğmesine basılır, atlanamayan reklamın sonuna sarılır, reklam
 *     katmanları kaldırılır.
 *
 * İzole dünyadaki bu betik ayrıca <html data-modpi-yt="on|off"> yazar;
 * yt-main.js bu özniteliğe bakıp çalışıp çalışmayacağına karar verir.
 * Ayarlardan ya da uygulamadaki ana anahtardan kapatılabilir.
 */

(() => {
  const DEFAULTS = { on: true, youtube: true, disabledSites: [] };
  const SKIP_BUTTONS = [
    '.ytp-ad-skip-button',
    '.ytp-ad-skip-button-modern',
    '.ytp-skip-ad-button',
    '.ytp-ad-skip-button-container button',
    '.ytp-ad-skip-button-slot button',
    'button[class*="ytp-ad-skip"]',
    '.ytp-ad-survey-answer-button',
  ];
  const OVERLAYS = [
    '.ytp-ad-overlay-container',
    '.ytp-ad-image-overlay',
    '.ytp-ad-text-overlay',
    '.ytp-ad-player-overlay-layout',
    '.ytp-ad-overlay-slot',
    '.ytp-ad-module',
    '.ytp-ad-progress-list',
    '.ytp-ad-survey',
  ];
  const CLOSE_BUTTONS = ['.ytp-ad-overlay-close-button', '.ytp-ad-overlay-close-container button'];
  const AD_PLAYER = '.html5-video-player.ad-showing';
  const TICK_MS = 250;

  let timer = null;
  let active = true;

  const first = (root, list) => {
    for (const sel of list) {
      const el = root.querySelector(sel);
      if (el) return el;
    }
    return null;
  };

  function setMarker(on) {
    active = on;
    const write = () => {
      try {
        if (document.documentElement) {
          document.documentElement.setAttribute('data-modpi-yt', active ? 'on' : 'off');
        }
      } catch {
        /* öznitelik yazılamazsa varsayılan açık kalır */
      }
    };
    if (document.documentElement) write();
    else document.addEventListener('readystatechange', write, { once: true });
  }

  /* Atlanamayan reklamı bitir: reklam, oynatıcının <video> öğesinde oynar.
   * Ses kısılmaz; reklam bittiğinde içerik sesi olduğu gibi devam eder. */
  function finishAd(player) {
    const video = player.querySelector('video');
    if (!video || !Number.isFinite(video.duration) || video.duration <= 0) return;
    const end = Math.max(0, video.duration - 0.1);
    if (video.currentTime < end - 0.25) {
      try { video.currentTime = end; } catch { /* oynatıcı henüz hazır değil */ }
    }
  }

  function tick() {
    if (document.hidden || !active) return;
    const player = document.querySelector(AD_PLAYER);
    if (!player) return;

    const skip = first(player, SKIP_BUTTONS);
    if (skip) {
      skip.click();
      return;
    }
    const close = first(player, CLOSE_BUTTONS);
    if (close) close.click();
    for (const sel of OVERLAYS) {
      for (const el of player.querySelectorAll(sel)) el.remove();
    }
    finishAd(player);
  }

  /* ---------- ana akıştaki boş reklam hücreleri ----------
   * Reklamın iç öğesi gizlenince onu taşıyan ızgara hücresi boş (siyah)
   * kalıyordu; ana sayfada reklam yerine "iki kayıp kutu" görünüyordu.
   * Hücrenin kendisi kaldırılır, ızgara yeniden akar. */
  /* Reklamı işaretleyen öğeler: eski (ytd-*) ve yeni (view-model) arayüz. */
  const AD_MARKS = [
    'ytd-ad-slot-renderer',
    'ytd-in-feed-ad-layout-renderer',
    'ytd-display-ad-renderer',
    'ytd-promoted-sparkles-web-renderer',
    'ytd-promoted-sparkles-text-search-renderer',
    'ytd-promoted-video-renderer',
    'ytd-compact-promoted-video-renderer',
    'ytd-compact-promoted-item-renderer',
    'ytd-ads-engagement-panel-content-renderer',
    'yt-ad-slot-view-model',
    '[is-ad]',
    '[ad-slot]',
    '[data-ad-slot]',
  ];
  /* Reklamı taşıyan kart. Kart silinince ızgarada boşluk kalmaz.
   * Alan (shelf) düzeyindeki kaplar burada yok: içinde başka video olabilir,
   * onlar yalnızca CSS ile gizlenir. */
  const AD_CELLS_SEL =
    'ytd-rich-item-renderer, yt-lockup-view-model, ytd-video-renderer, ytd-compact-video-renderer, ytd-playlist-video-renderer, ytd-reel-item-renderer';
  const AD_BLOCKS = [
    '#masthead-ad',
    '#player-ads',
    'ytd-banner-promo-renderer',
    'ytd-statement-banner-renderer',
    'ytd-search-pyv-renderer',
    'ytd-watch-next-secondary-results-renderer > ytd-ad-slot-renderer',
  ];

  let scrubTimer = null;
  let observer = null;

  /* Rozetinde yalnızca "Ad/Reklam" yazan akış kartları da reklamdır; bazı
   * yerleşimlerde reklam, ad-slot yerine rozetle işaretlenir. Tam eşleşme:
   * "Yeni", "Canlı", "4K" gibi rozetlere dokunulmaz. */
  const AD_BADGE = /^(ad|ads|reklam|anzeige|publicit\u00e9|publicite|anuncio|\u0440\u0435\u043a\u043b\u0430\u043c\u0430|\u0625\u0639\u0644\u0627\u0646|\u062a\u0628\u0644\u06cc\u063a)$/i;
  const BADGE_SEL = [
    '#ad-badge',
    'ytd-badge-supported-renderer',
    'yt-thumbnail-badge-view-model',
    'yt-badge-view-model',
    '.badge-shape-wiz__text',
  ].join(',');

  function scrubBadgedCards() {
    for (const badge of document.querySelectorAll(BADGE_SEL)) {
      const text = (badge.textContent || '').replace(/\s+/g, ' ').trim();
      if (!AD_BADGE.test(text)) continue;
      const cell = badge.closest(AD_CELLS_SEL);
      if (cell) cell.remove();
    }
  }

  /* Reklamı işaretleyen öğeyi, onu taşıyan kartla birlikte siler. Ölçüt
   * yalnızca öznitelikse (ör. [is-ad]) öznitelik ızgara kabında da olabilir;
   * o durumda yalnızca bileşen (yt-*) kaldırılır, kap silinmez. */
  function dropAd(el, loose) {
    const cell = el.closest(AD_CELLS_SEL);
    if (cell) { cell.remove(); return; }
    if (loose && !el.tagName.includes('-')) return;
    el.remove();
  }

  function scrubAds() {
    if (!active || document.hidden) return;
    for (const sel of AD_MARKS) {
      const loose = sel.charAt(0) === '[';
      for (const el of document.querySelectorAll(sel)) dropAd(el, loose);
    }
    for (const sel of AD_BLOCKS) {
      for (const el of document.querySelectorAll(sel)) el.remove();
    }
    scrubBadgedCards();
  }

  function scheduleScrub() {
    if (!active || scrubTimer) return;
    scrubTimer = setTimeout(() => { scrubTimer = null; scrubAds(); }, 800);
  }

  const start = () => {
    if (!active) return;
    if (!timer) timer = setInterval(tick, TICK_MS);
    if (!observer) {
      observer = new MutationObserver(scheduleScrub);
      try { observer.observe(document.documentElement, { childList: true, subtree: true }); } catch { /* gözlemci kurulamazsa CSS yeter */ }
    }
    scheduleScrub();
  };
  const stop = () => {
    if (timer) { clearInterval(timer); timer = null; }
    if (observer) { observer.disconnect(); observer = null; }
    if (scrubTimer) { clearTimeout(scrubTimer); scrubTimer = null; }
  };

  function allowed(got) {
    const s = { ...DEFAULTS, ...((got && got.settings) || {}) };
    if ((got && got.appOn) === false || s.on === false || s.youtube === false) return false;
    const host = (location.hostname || '').toLowerCase().replace(/^www\./, '');
    const list = Array.isArray(s.disabledSites) ? s.disabledSites : [];
    for (const d of list) {
      const h = String(d || '').toLowerCase().replace(/^www\./, '');
      if (h && (host === h || host.endsWith('.' + h))) return false;
    }
    return true;
  }

  async function sync() {
    let ok = true;
    try {
      ok = allowed(await chrome.storage.local.get(['appOn', 'settings']));
    } catch {
      ok = true;
    }
    setMarker(ok);
    if (ok) start();
    else stop();
  }

  /* Uygulamada ana anahtar kapatılınca aynı anda durulsun: durum saniyede bir
   * okunur, değişince depo ve arka plan da güncellenir. */
  let lastAppOn = null;

  async function pollAppState() {
    let next = null;
    try {
      const r = await chrome.runtime.sendMessage({ type: 'modpi:state' });
      if (r && r.known) next = r.appOn !== false;
    } catch {
      next = null;
    }
    if (next === null || next === lastAppOn) return;
    lastAppOn = next;
    const got = await chrome.storage.local.get(['appOn']);
    if ((got.appOn !== false) === next) return;
    try {
      await chrome.storage.local.set({ appOn: next });
    } catch {
      /* depo yazılamazsa da bu sayfada uygulanır */
    }
    chrome.runtime.sendMessage({ type: 'modpi:apply', appOn: next }).catch(() => {});
    sync();
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop();
    else sync();
  });

  // YouTube tek sayfa uygulaması: her gezinmede yeniden kur.
  window.addEventListener('yt-navigate-finish', () => { if (active) start(); });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.appOn || changes.settings) sync();
  });

  setMarker(true);
  sync();
  pollAppState();
  setInterval(pollAppState, 1000);
})();
