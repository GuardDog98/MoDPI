'use strict';

/*
 * MoDPI Reklam Engelleyici — sayfa içi süzgeç (content script).
 *
 * Ağ tarafı (rules/core.json + rules/extra.json) uBlock Origin'in kullandığı
 * listelerden derlenir ve reklam isteğini daha yüklenmeden keser. Burada
 * uBlock'un kozmetik süzgecinin yaptığı iş yapılır:
 *   - listeden gelen genel seçiciler (cosmetic.css),
 *   - alan adına özel seçiciler (cosmetics.json, arka plandan istenir),
 *   - adında reklam izi taşıyan kaplar (aggressive.css),
 *   - bahis/reklam bağlantısına giden görsel, çerçeve ve banner'lar,
 *   - kendi alan adı dışına çıkan büyük görsel banner'lar,
 *   - gizlenen öğeden boşalan kaplar kapatılır.
 *
 * Hepsi ayarlardan yönetilir (eklenti simgesine basınca açılan panel) ve
 * uygulamadaki ana anahtar kapalıyken hiçbiri çalışmaz.
 */

(() => {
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

  const COSMETIC_LISTS = [
    'easylist', 'easyprivacy', 'ublock', 'ublockbadware', 'adguardtr', 'peterlowe',
    'adguardmobile', 'urlhaus', 'cookies', 'annoyances', 'social', 'notifications',
    'lanblock', 'ublockexp',
  ];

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

  const HIDDEN = 'data-modpi-hidden';
  const STYLE_ID = 'modpi-style';
  const MEDIA_SEL = 'img, iframe, video, object, embed, canvas';
  const AD_GENERIC =
    '[class*="reklam"],[id*="reklam"],[class*="advert"],[id*="advert"],' +
    '[class*="banner"],[class*="sponsor"],[class*="adsbygoogle"],' +
    '[class*="ad-slot"],[class*="adslot"],[id*="ad-slot"],[class*="ad-container"],' +
    '[class*="ad-wrapper"],[class*="adbox"],[class*="ad-box"],[class*="popunder"]';

  const FALLBACK_BRANDS = [
    'grandpashabet', 'grandpasha', 'pashagaming', 'pashabet', 'royalbet', 'betasus',
    'leogrand', 'romabet', 'spinco', 'radissonbet', 'ramadabet', 'roketbet', 'venombet',
    'cratosroyal', 'wonodds', 'holiganbet', 'tipobet', 'superbahis', 'jojobet',
    'betwinner', 'casibom', 'matbet', 'perabet',
  ];
  const BET_BRANDS = Array.isArray(self.MODPI_BET_BRANDS) && self.MODPI_BET_BRANDS.length
    ? self.MODPI_BET_BRANDS
    : FALLBACK_BRANDS;

  const BET_TOKENS = [
    'bet', 'bets', 'betting', 'bahis', 'bahisleri', 'casino', 'kasino', 'bonus',
    'iddaa', 'kumar', 'poker', 'rulet', 'sportsbook', 'bookmaker', 'slot',
  ];

  const AD_URL_TOKENS = new Set([
    'ad', 'ads', 'adv', 'advert', 'adverts', 'advertising', 'banner', 'banners',
    'promo', 'promos', 'reklam', 'sponsor', 'sponsors', 'aff', 'affiliate',
    'casino', 'bahis', 'bonus', 'popunder',
  ]);

  const BET_HINTS = [
    'deneme bonusu', 'deneme bonus', 'hoşgeldin bonusu', 'hosgeldin bonusu',
    'slot bonusu', 'çekim limiti', 'cekim limiti', 'hemen üye ol', 'hemen uye ol',
    'yatırım bonusu', 'yatirim bonusu', 'kayıp bonusu', 'kayip bonusu',
    'üyelik bonusu', 'uyelik bonusu', 'free spin', 'freespin', 'canlı bahis',
    'canli bahis', 'sportsbook', 'casino', 'kasino', 'bahis sitesi',
  ];

  const AD_HOST_TOKENS = new Set([
    'ads', 'ad', 'adserver', 'advert', 'adverts', 'advertising', 'banner',
    'banners', 'popunder', 'popads', 'reklam', 'reklamlar', 'sponsor',
    'sponsors', 'track', 'tracker', 'click', 'clicks', 'affiliate', 'aff',
    'promo', 'promos',
  ]);

  const AD_LINK_HOSTS = [
    'bsinplus.com', 'shrgo.net', 'clbanners.com', 'adbetnetwork.com', 'adnatro.com',
    'adzbaba.com', 'gmgreklam.com', 'intermediaworks.com', 'kingads2.org',
    'likevertising.com', 'medyanative.com', 'piaads.com', 'pixad.com.tr',
    'publisher-network.com', 'reklam7.com', 'reklam8.net', 'reklamaction.com',
    'reklamagaci.com', 'reklamatik.com', 'reklamdor.com', 'reklamnative.com',
    'reklamstore.com', 'siberreklam.com', 'yelads2.com', 'propellerads.com',
    'popads.net', 'popcash.net', 'adcash.com', 'hilltopads.net', 'exoclick.com',
    'juicyads.com', 'trafficjunky.com', 'clickadu.com', 'adsterra.com',
    'onclickads.net', 'mgid.com', 'taboola.com', 'outbrain.com', 'revcontent.com',
    'shorteleven.online',
  ];

  let settings = { ...DEFAULTS };
  let appOn = true;
  let active = false;
  let hidden = 0;
  let styleEl = null;
  let observer = null;
  let rescanTimer = null;
  let queueTimer = null;
  let domainCss = '';
  let domainLoaded = false;
  const queue = new Set();
  const cssCache = new Map();
  let checkedMedia = new WeakSet();

  const host = (location.hostname || '').toLowerCase().replace(/^www\./, '');
  const isYouTube = /(^|\.)youtube\.com$/.test(host);
  const isTop = window === window.top;

  function effective() {
    if (!appOn || !settings.on) return false;
    const list = Array.isArray(settings.disabledSites) ? settings.disabledSites : [];
    for (const d of list) {
      const s = String(d || '').toLowerCase().replace(/^www\./, '');
      if (s && (host === s || host.endsWith('.' + s))) return false;
    }
    return true;
  }

  async function readAppState() {
    try {
      const r = await chrome.runtime.sendMessage({ type: 'modpi:state' });
      if (!r || !r.known) return null;
      return r.appOn !== false;
    } catch {
      return null;
    }
  }

  async function cssText(files) {
    const key = files.join('|');
    if (cssCache.has(key)) return cssCache.get(key);
    let text = '';
    try {
      const r = await chrome.runtime.sendMessage({ type: 'modpi:css', files });
      if (r && typeof r.text === 'string') text = r.text;
    } catch {
      text = '';
    }
    if (text) cssCache.set(key, text);
    return text;
  }

  async function loadDomainCss() {
    if (domainLoaded || !host) return;
    domainLoaded = true;
    try {
      const r = await chrome.runtime.sendMessage({ type: 'modpi:cosmetic', host });
      const list = (r && r.selectors) || [];
      domainCss = list.map((s) => s + '{display:none!important}').join('\n');
    } catch {
      domainCss = '';
    }
  }

  async function applyStyles() {
    const cosmetic = settings.cosmetic && settings.filters !== false;
    const files = [];
    if (cosmetic) {
      if (isTop) {
        const lists = settings.lists || {};
        let any = false;
        for (const id of COSMETIC_LISTS) {
          if (lists[id] === false) continue;
          files.push('cosmetic-' + id + '.css');
          any = true;
        }
        if (!any && !settings.lists) files.push('cosmetic.css');
      }
      await loadDomainCss();
    } else domainCss = '';
    if (settings.aggressive) files.push('aggressive.css');
    if (isYouTube && settings.youtube) files.push('youtube.css');
    const parts = [];
    if (files.length) parts.push(await cssText(files));
    if (domainCss) parts.push(domainCss);
    parts.push('[' + HIDDEN + ']{display:none!important}');
    const css = parts.join('\n');
    const root = document.head || document.documentElement;
    if (!root) return;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = STYLE_ID;
    }
    if (styleEl.textContent !== css) styleEl.textContent = css;
    if (styleEl.parentNode !== root) root.appendChild(styleEl);
  }

  function removeStyles() {
    if (styleEl && styleEl.parentNode) styleEl.parentNode.removeChild(styleEl);
    styleEl = null;
  }

  function hostOf(value) {
    try {
      const u = new URL(String(value), location.href);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
      return u.hostname.toLowerCase().replace(/^www\./, '');
    } catch {
      return '';
    }
  }

  function adHost(adHostname) {
    if (!adHostname) return false;
    for (const known of AD_LINK_HOSTS) {
      if (adHostname === known || adHostname.endsWith('.' + known)) return true;
    }
    for (const b of BET_BRANDS) if (adHostname.includes(b)) return true;
    for (const token of AD_HOST_TOKENS) {
      if (adHostname.split('.').some((part) => part === token)) return true;
    }
    return false;
  }

  function hasBetHint(value) {
    const s = String(value || '').toLowerCase();
    return BET_HINTS.some((hint) => s.includes(hint));
  }

  function hasBetToken(value) {
    const s = String(value || '').toLowerCase();
    return BET_TOKENS.some((token) => new RegExp(`\\b${token}\\b`, 'i').test(s));
  }

  function isAdUrl(value) {
    const h = hostOf(value);
    return !!h && adHost(h);
  }

  function getLink(el) {
    if (!el || !el.closest) return null;
    return el.closest('a[href]');
  }

  function isHidden(el) {
    return !!el && el.nodeType === 1 && el.hasAttribute(HIDDEN);
  }

  function hide(el) {
    if (!el || el.nodeType !== 1 || isHidden(el)) return false;
    if (el === document.body || el === document.documentElement) return false;
    el.setAttribute(HIDDEN, '');
    hidden++;
    return true;
  }

  function protectedBox(el) {
    if (!el || el.nodeType !== 1) return false;
    return /^(BODY|HTML|MAIN|HEADER|FOOTER|NAV|ARTICLE|VIDEO|AUDIO)$/.test(el.tagName);
  }

  function elementText(el) {
    return (el.innerText || el.textContent || '').slice(0, 500).toLowerCase();
  }

  function scanAdLinks(root) {
    const links = [];
    if (root.matches && root.matches('a[href]')) links.push(root);
    if (root.querySelectorAll) links.push(...root.querySelectorAll('a[href]'));
    for (const a of links) {
      if (checkedLinks.has(a)) continue;
      checkedLinks.add(a);
      if (isAdUrl(a.href)) {
        let node = a;
        for (let i = 0; i < 4 && node && !protectedBox(node); i++, node = node.parentElement) {
          if (hide(node)) break;
        }
      }
    }
  }

  function scanAdMedia(root, bettingOnly) {
    const media = [];
    if (root.matches && root.matches(MEDIA_SEL)) media.push(root);
    if (root.querySelectorAll) media.push(...root.querySelectorAll(MEDIA_SEL));
    for (const el of media) {
      if (checkedMedia.has(el)) continue;
      checkedMedia.add(el);
      if (isHidden(el)) continue;
      const a = getLink(el);
      const href = a && a.href ? a.href : '';
      const external = a ? externalLink(a) : false;
      const brand = href && isAdUrl(href);
      const strongHint = href && hasBetHint(href);
      const nearAd = a && hasBetHint(elementText(a));
      const r = el.getBoundingClientRect();
      const wide = r.width >= 180 && r.height >= 70;
      if (brand || strongHint || (nearAd && wide)) {
        let node = a || el;
        for (let i = 0; i < 4 && node && !protectedBox(node); i++, node = node.parentElement) {
          if (hide(node)) break;
        }
      }
    }
  }

  function scanRails() {
    const candidates = document.querySelectorAll('aside, [class*="sidebar"], [id*="sidebar"], [class*="rail"]');
    for (const el of candidates) {
      if (isHidden(el) || protectedBox(el)) continue;
      const text = elementText(el);
      if (!hasBetHint(text)) continue;
      if (hide(el)) continue;
    }
  }

  function scanEmpty(root) {
    const candidates = [];
    if (root.matches && root.matches('div,section,aside')) candidates.push(root);
    if (root.querySelectorAll) candidates.push(...root.querySelectorAll('div,section,aside'));
    for (const el of candidates) {
      if (isHidden(el) || protectedBox(el)) continue;
      if (!el.children.length && !elementText(el).trim()) continue;
      if (el.querySelector('img,video,iframe,canvas,svg')) continue;
      if (el.textContent.trim()) continue;
      if (hide(el)) hidden--;
    }
  }

  const CLEAR_COLOR = /^(rgba?\(0,\s*0,\s*0,\s*0\)|transparent)$/i;

  function paintsNothing(a) {
    if (!a || !a.isConnected) return false;
    const cs = getComputedStyle(a);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return true;
    const media = a.querySelectorAll('img,svg,video,canvas,picture,iframe');
    for (let i = 0; i < media.length && i < 12; i++) {
      const r = media[i].getBoundingClientRect();
      if (r.width > 4 && r.height > 4) return false;
    }
    const bg = cs.backgroundImage || 'none';
    if (bg !== 'none') return false;
    const bgc = cs.backgroundColor || '';
    return bgc === 'transparent' || CLEAR_COLOR.test(bgc);
  }

  function externalLink(a) {
    const h = hostOf(a.getAttribute('href') || '');
    if (!h) return false;
    return !(h === host || host.endsWith('.' + h) || h.endsWith('.' + host));
  }

  function overlayAd(a) {
    if (!a || a.nodeType !== 1 || a.tagName !== 'A') return false;
    const href = a.getAttribute('href') || '';
    if (!href || href.length > 512 || href.charAt(0) === '#') return false;
    const vw = window.innerWidth || 0;
    const vh = window.innerHeight || 0;
    if (!vw || !vh) return false;
    const r = a.getBoundingClientRect();
    if (r.width * r.height < vw * vh * 0.25) return false;
    if (!externalLink(a)) return false;
    return paintsNothing(a);
  }

  function shieldOverlay(a) {
    if (!a || !a.isConnected || a.hasAttribute(HIDDEN)) return false;
    a.setAttribute(HIDDEN, '');
    hidden++;
    let node = a.parentElement;
    for (let i = 0; i < 3 && node; i++, node = node.parentElement) {
      if (node === document.body || node === document.documentElement) break;
      if (node.hasAttribute(HIDDEN) || protectedBox(node)) break;
      if (!paintsNothing(node) || hasOtherContent(node, a)) break;
      node.setAttribute(HIDDEN, '');
      hidden++;
    }
    return true;
  }

  const GUARD_EVENTS = ['pointerdown', 'mousedown', 'click', 'auxclick'];

  function onGuard(e) {
    if (!active) return;
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [e.target];
    const limit = Math.min(path.length, 8);
    for (let i = 0; i < limit; i++) {
      const el = path[i];
      if (!el || el.nodeType !== 1 || el.tagName !== 'A') continue;
      if (!overlayAd(el)) continue;
      e.preventDefault();
      e.stopImmediatePropagation();
      shieldOverlay(el);
      return;
    }
  }

  function addGuard() {
    for (const t of GUARD_EVENTS) window.addEventListener(t, onGuard, true);
  }

  function removeGuard() {
    for (const t of GUARD_EVENTS) window.removeEventListener(t, onGuard, true);
  }

  let overlayAt = 0;

  function scanOverlays() {
    const now = Date.now();
    if (now - overlayAt < 1000) return 0;
    overlayAt = now;
    const vw = window.innerWidth || 0;
    const vh = window.innerHeight || 0;
    if (!vw || !vh || !document.elementFromPoint) return 0;
    let n = 0;
    for (const fx of [0.15, 0.5, 0.85]) {
      for (const fy of [0.2, 0.5, 0.8]) {
        let stack;
        try {
          stack = document.elementsFromPoint(Math.round(vw * fx), Math.round(vh * fy));
        } catch {
          continue;
        }
        for (let i = 0; i < Math.min(stack.length, 4); i++) {
          const el = stack[i];
          if (!el || el.nodeType !== 1 || el.tagName !== 'A') continue;
          if (!overlayAd(el)) continue;
          if (shieldOverlay(el)) n++;
        }
      }
    }
    return n;
  }

  function scan(root) {
    if (!active || !root) return;
    try {
      scanAdLinks(root);
      scanOverlays();
      if (settings.betting || settings.aggressive) scanAdMedia(root, !!settings.betting);
      if (isTop && (settings.betting || settings.aggressive)) scanRails();
      if (settings.aggressive) scanEmpty(root);
    } catch {
      /* tarayıcı DOM'u değiştiyse bu tur atlanır */
    }
  }

  function queueNode(node) {
    if (!node || node.nodeType !== 1) return;
    queue.add(node);
    if (queueTimer) return;
    queueTimer = setTimeout(() => {
      queueTimer = null;
      const nodes = Array.from(queue);
      queue.clear();
      for (const n of nodes) if (n.isConnected) scan(n);
    }, 300);
  }

  function onMutations(records) {
    for (const r of records) {
      if (r.type === 'childList') {
        for (const n of r.addedNodes) queueNode(n);
      } else if (r.target) {
        checkedMedia.delete(r.target);
        checkedLinks.delete(r.target);
        queueNode(r.target);
      }
    }
  }

  function startObserving() {
    if (!document.documentElement) return;
    if (observer) return;
    observer = new MutationObserver(onMutations);
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['src', 'data-src', 'data-lazy-src', 'href'],
    });
    rescanTimer = setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      scan(document.body || document);
    }, 8000);
  }

  function stopObserving() {
    if (observer) observer.disconnect();
    observer = null;
    if (rescanTimer) clearInterval(rescanTimer);
    rescanTimer = null;
    if (queueTimer) clearTimeout(queueTimer);
    queueTimer = null;
    queue.clear();
  }

  async function resync() {
    const want = effective();
    if (want === active) {
      if (want) {
        await applyStyles();
        scan(document.body || document);
      }
      return;
    }
    active = want;
    if (active) {
      addGuard();
      startObserving();
      scan(document.body || document);
      await applyStyles();
    } else {
      removeGuard();
      stopObserving();
      removeStyles();
      for (const el of document.querySelectorAll('[' + HIDDEN + ']')) el.removeAttribute(HIDDEN);
      hidden = 0;
    }
  }

  async function checkApp() {
    const next = await readAppState();
    if (next === null || next === appOn) return;
    appOn = next;
    try {
      await chrome.storage.local.set({ appOn });
    } catch {
      /* depo yazılamazsa yine de bu sayfada uygulanır */
    }
    chrome.runtime.sendMessage({ type: 'modpi:apply', appOn: next }).catch(() => {});
    resync();
  }

  async function init() {
    try {
      const got = await chrome.storage.local.get(['appOn', 'settings']);
      const stored = got.settings || {};
      appOn = got.appOn !== false;
      settings = { ...DEFAULTS, ...stored, lists: { ...LIST_DEFAULTS, ...(stored.lists || {}) } };
    } catch {
      appOn = true;
      settings = { ...DEFAULTS, lists: { ...LIST_DEFAULTS } };
    }

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes.appOn) appOn = changes.appOn.newValue !== false;
      if (changes.settings) {
        const next = changes.settings.newValue || {};
        settings = { ...DEFAULTS, ...next, lists: { ...LIST_DEFAULTS, ...(next.lists || {}) } };
        for (const el of document.querySelectorAll('[' + HIDDEN + ']')) {
          el.removeAttribute(HIDDEN);
        }
        hidden = 0;
        checkedMedia = new WeakSet();
        checkedLinks = new WeakSet();
        domainLoaded = false;
      }
      resync();
    });

    if (isTop) {
      chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
        if (msg && msg.type === 'modpi:stats') {
          reply({ active, hidden, host });
          return undefined;
        }
        return undefined;
      });
    }

    await resync();

    if (isTop) {
      checkApp();
      setInterval(() => {
        if (document.visibilityState === 'hidden') return;
        checkApp();
      }, 3000);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') checkApp();
      });
    }

    setTimeout(() => scan(document), 1200);
    setTimeout(() => scan(document), 4000);
  }

  if (document.documentElement) init();
  else document.addEventListener('readystatechange', function once() {
    if (!document.documentElement) return;
    document.removeEventListener('readystatechange', once);
    init();
  });
})();