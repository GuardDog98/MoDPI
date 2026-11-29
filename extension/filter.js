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

  /* Genel seçici dosyaları liste başına üretilir (cosmetic-<liste>.css):
   * panelde liste kapatılınca o listenin gizlemeleri de durur. */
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

  /* Bahis markaları ortak dosyadan gelir (brands.js): eklenti ağı, sayfa içi
   * süzgeç ve DNS listesi aynı adları kullanır. brands.js yüklenemezse
   * (eski bir kopya) en çok görülen markalarla devam edilir. */
  const FALLBACK_BRANDS = [
    'grandpashabet', 'grandpasha', 'pashagaming', 'pashabet', 'royalbet', 'betasus',
    'leogrand', 'romabet', 'spinco', 'radissonbet', 'ramadabet', 'roketbet', 'venombet',
    'cratosroyal', 'wonodds', 'holiganbet', 'tipobet', 'superbahis', 'jojobet',
    'betwinner', 'casibom', 'matbet', 'perabet',
  ];
  const BET_BRANDS = Array.isArray(self.MODPI_BET_BRANDS) && self.MODPI_BET_BRANDS.length
    ? self.MODPI_BET_BRANDS
    : FALLBACK_BRANDS;

  /* Genel sözcükler: yalnızca tam sözcük olarak aranır (alphabet ≠ bet). */
  const BET_TOKENS = [
    'bet', 'bets', 'betting', 'bahis', 'bahisleri', 'casino', 'kasino', 'bonus',
    'iddaa', 'kumar', 'poker', 'rulet', 'sportsbook', 'bookmaker', 'slot',
  ];
  /* Yan sütun reklamlarındaki görsellerin adresinde/class'ında geçen izler. */
  const AD_URL_TOKENS = new Set([
    'ad', 'ads', 'adv', 'advert', 'adverts', 'advertising', 'banner', 'banners',
    'promo', 'promos', 'reklam', 'sponsor', 'sponsors', 'aff', 'affiliate',
    'casino', 'bahis', 'bonus', 'popunder',
  ]);

  /* Bahis reklamı yazıları: banner'ın üstündeki sözler görselin içinde olsa da
   * bazı siteler aynı metni gizli başlık/alt metin olarak DOM'a koyar. */
  const BET_HINTS = [
    'deneme bonusu', 'deneme bonus', 'hoşgeldin bonusu', 'hosgeldin bonusu',
    'slot bonusu', 'çekim limiti', 'cekim limiti', 'hemen üye ol', 'hemen uye ol',
    'yatırım bonusu', 'yatirim bonusu', 'kayıp bonusu', 'kayip bonusu',
    'üyelik bonusu', 'uyelik bonusu', 'free spin', 'freespin', 'canlı bahis',
    'canli bahis', 'sportsbook', 'casino', 'kasino', 'bahis sitesi',
  ];

  /* Bağlantı adresinde geçerse reklam sayılan alan adı parçaları. */
  const AD_HOST_TOKENS = new Set([
    'ads', 'ad', 'adserver', 'advert', 'adverts', 'advertising', 'banner',
    'banners', 'popunder', 'popads', 'reklam', 'reklamlar', 'sponsor',
    'sponsors', 'track', 'tracker', 'click', 'clicks', 'affiliate', 'aff',
    'promo', 'promos',
  ]);
  /* Bilinen reklam/tıklama ağları ve bahis yönlendiricileri. */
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
  /* Bir kez bakılan görsel/bağ yeniden ölçülmez: yedek turda binlerce
   * getBoundingClientRect çağrısı yapılmıyor. */
  const checkedMedia = new WeakSet();

  const host = (location.hostname || '').toLowerCase().replace(/^www\./, '');
  const isYouTube = /(^|\.)youtube\.com$/.test(host);
  const isTop = window === window.top;

  /* ---------- ayar ---------- */

  function effective() {
    if (!appOn || !settings.on) return false;
    const list = Array.isArray(settings.disabledSites) ? settings.disabledSites : [];
    for (const d of list) {
      const s = String(d || '').toLowerCase().replace(/^www\./, '');
      if (s && (host === s || host.endsWith('.' + s))) return false;
    }
    return true;
  }

  /* state.json'ı sayfa fetch edemez (Chrome "Domains, protocols and ports must
   * match" diye reddeder); dosyayı arka plan okur, buraya mesajla gelir. */
  async function readAppState() {
    try {
      const r = await chrome.runtime.sendMessage({ type: 'modpi:state' });
      if (!r || !r.known) return null;
      return r.appOn !== false;
    } catch {
      return null;
    }
  }

  /* ---------- stil ---------- */

  /* Stil dosyaları da arka plandan metin olarak alınır: içerik betiği
   * chrome-extension:// adresini kendi başına okuyamaz. Dosyalar tek
   * istekte istenir: liste başına ayrı mesaj, her sayfa açılışında 14 tur
   * bekleme demekti ve servis çalışanı uykudaysa sayfa bunu bekliyordu. */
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

  /* Alan adına özel seçiciler listeden gelir (uBO'nun ## kuralları). */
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
      /* Genel seçiciler (18 bin kural, ~650 KB) yalnızca üst çerçeveye girer.
       * Alt çerçeveler (gömülü oynatıcılar, reklam alanları) aynı listeden
       * dosya başına bir kopya taşıdığı için sayfa belirgin yavaşıyordu. */
      if (isTop) {
        const lists = settings.lists || {};
        let any = false;
        for (const id of COSMETIC_LISTS) {
          if (lists[id] === false) continue;
          files.push('cosmetic-' + id + '.css');
          any = true;
        }
        // Liste ayarı hiç yoksa (çok eski depo) birleşik dosya kullanılır.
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

  /* ---------- adres çözümleme ---------- */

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
    for (const token of adHostname.split(/[^a-z0-9]+/)) {
      if (AD_HOST_TOKENS.has(token)) return true;
    }
    return false;
  }

  /* Bağlantı hedefi için daha dar ölçüt: sayfadaki her bağ taranıyor, bu
   * yüzden "click", "track", "aff" gibi tek başına masum olabilen sözcükler
   * sayılmaz. Yalnızca bilinen ağlar, bahis markaları ve kesin reklam sözcükleri. */
  const STRONG_AD_TOKENS = new Set([
    'ads', 'adserver', 'advert', 'adverts', 'advertising', 'banner', 'banners',
    'popunder', 'popads', 'reklam', 'reklamlar',
  ]);

  function adLinkHost(href) {
    const h = hostOf(href);
    if (!h) return false;
    for (const known of AD_LINK_HOSTS) {
      if (h === known || h.endsWith('.' + known)) return true;
    }
    for (const b of BET_BRANDS) if (h.includes(b)) return true;
    for (const token of h.split(/[^a-z0-9]+/)) {
      if (STRONG_AD_TOKENS.has(token)) return true;
    }
    return false;
  }

  function tokens(s) {
    return s.split(/[^a-z0-9]+/);
  }

  function hit(text) {
    if (!text) return false;
    const low = String(text).toLowerCase();
    if (low.length > 2048) return false;
    for (const b of BET_BRANDS) if (low.includes(b)) return true;
    for (const t of tokens(low)) if (BET_TOKENS.includes(t)) return true;
    return false;
  }

  function adUrl(value) {
    if (!value) return false;
    if (hit(value)) return true;
    const h = hostOf(value);
    return adHost(h);
  }

  /* Görsel adresi, class/id ya da bağlantı hedefi reklam kokuyor mu?
   * withBrands=false: yalnızca yol/sınıf izleri (bahis markaları hariç). */
  function adishUrl(value, withBrands = true) {
    if (!value) return false;
    const low = String(value).toLowerCase();
    if (!low || low.length > 600 || low.startsWith('data:')) return false;
    if (withBrands) for (const b of BET_BRANDS) if (low.includes(b)) return true;
    for (const t of low.split(/[^a-z0-9]+/)) {
      if (!t) continue;
      if (AD_URL_TOKENS.has(t)) return true;
      if (t.startsWith('advert') || t.startsWith('banner') || t.startsWith('reklam') || t.startsWith('sponsor')) return true;
      if (t.startsWith('denemebonus') || t.startsWith('bonus')) return true;
    }
    return false;
  }

  function betText(text) {
    const low = String(text || '').toLowerCase();
    if (!low) return false;
    for (const b of BET_BRANDS) if (low.includes(b)) return true;
    let hits = 0;
    for (const h of BET_HINTS) {
      if (low.includes(h)) {
        hits++;
        if (hits >= 2) return true;
      }
    }
    return false;
  }

  /* ---------- gizleme ---------- */

  /* Sayfanın ana içeriği asla reklam kabı sayılmaz: bir reklamın kaplayıcısı
   * yanlışlıkla <main> ya da makale gövdesi seçilirse sayfanın tamamı
   * kaybolurdu. 1.0.12'de tek bir banner bütün içerik sütununu gizleyebiliyordu. */
  const PROTECTED_IDS = new Set(['main', 'content', 'primary', 'page', 'wrapper']);
  const PROTECTED_CLASS = /(^|[\s_-])(site|page|entry|main|post|article|content)([\s_-]|$)/i;

  function protectedBox(node) {
    if (!node || node.nodeType !== 1) return true;
    if (node === document.body || node === document.documentElement) return true;
    const tag = node.tagName;
    if (tag === 'MAIN' || tag === 'ARTICLE' || tag === 'NAV' || tag === 'HEADER' || tag === 'FOOTER' || tag === 'FORM') return true;
    if (node.getAttribute('role') === 'main') return true;
    if (PROTECTED_IDS.has((node.id || '').toLowerCase())) return true;
    return PROTECTED_CLASS.test(node.getAttribute('class') || '');
  }

  function allChildrenHidden(node) {
    for (const ch of node.children) if (!ch.hasAttribute(HIDDEN)) return false;
    return true;
  }

  function mediaSrc(el) {
    const direct =
      el.getAttribute('src') ||
      el.getAttribute('data-src') ||
      el.getAttribute('data-lazy-src') ||
      el.getAttribute('data-original') ||
      el.getAttribute('data-url') ||
      '';
    if (direct) return direct;
    const srcset = el.getAttribute('srcset') || el.getAttribute('data-srcset') || '';
    return srcset ? srcset.split(',')[0].trim().split(/\s+/)[0] : '';
  }

  /* Kapta reklamdan başka içerik var mı? Reklam yazısı (marka, "deneme
   * bonusu") içerik sayılmaz; böylece banner'ın kendi kabuğu gizlenebilir. */
  function hasOtherContent(node, el) {
    const text = (node.textContent || '').trim();
    if (text.length > 400) return true;
    const media = node.querySelectorAll(MEDIA_SEL + ', picture, svg').length;
    if (media > 2) return true;
    const links = node.querySelectorAll('a[href]').length;
    if (links > 3) return true;
    for (const ch of node.children) {
      if (ch === el || ch.contains(el) || ch.hasAttribute(HIDDEN)) continue;
      const t = (ch.textContent || '').trim();
      if (t && !betText(t) && !adishUrl(t)) return true;
      if (ch.querySelector('img, iframe, video, picture, canvas, svg')) return true;
    }
    return false;
  }

  /* Reklamın kaplayıcısı: görselin kendisi kalmasın diye birkaç üst öğe,
   * içinde başka içerik yoksa birlikte gizlenir. Ana içerik kaplarına
   * (main/article/site-content...) asla çıkılmaz. */
  function wrapper(el) {
    let node = el.parentElement;
    let best = el;
    for (let i = 0; i < 4 && node; i++) {
      if (protectedBox(node)) break;
      if (hasOtherContent(node, el)) break;
      best = node;
      node = node.parentElement;
    }
    return best;
  }

  /* Gizlenen öğeden boşalan alt kaplar: kendi metni yok ve tüm çocukları
   * gizliyse o da kapanır (sayfada boş şerit kalmasın). */
  function collapseUp(el) {
    let node = el.parentElement;
    for (let i = 0; i < 3 && node; i++) {
      if (protectedBox(node)) return;
      const ownText = Array.from(node.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim());
      if (ownText || !allChildrenHidden(node)) return;
      node.setAttribute(HIDDEN, '');
      node = node.parentElement;
    }
  }

  function hide(el, collapse = true) {
    if (!el || !el.isConnected) return false;
    if (protectedBox(el)) return false;
    if (el.hasAttribute(HIDDEN)) return false;
    // Neredeyse tüm görünümü kaplayan bir kabı gizlemek sayfayı boşaltır.
    const r = el.getBoundingClientRect();
    if (r.width * r.height > window.innerWidth * window.innerHeight * 0.9) return false;
    el.setAttribute(HIDDEN, '');
    hidden++;
    if (collapse) collapseUp(el);
    return true;
  }

  /* Reklam görselleri: sayfanın kendi alan adından gelen banner'lar dahil.
   * Ölçüt: marka/ad izi (adres, alt, sınıf, bağlantı) ya da dış bağlantılı
   * geniş banner, ya da yakın metinde iki bahis sözü + geniş banner. */
  function scanAdMedia(root, betting) {
    let n = 0;
    let els;
    try {
      els = root.querySelectorAll('img, iframe, video, object, embed');
    } catch {
      return 0;
    }
    const limit = Math.min(els.length, 3000);
    const vw = window.innerWidth || document.documentElement.clientWidth || 0;
    const vh = window.innerHeight || document.documentElement.clientHeight || 0;
    for (let i = 0; i < limit; i++) {
      const el = els[i];
      if (el.hasAttribute(HIDDEN) || checkedMedia.has(el)) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      checkedMedia.add(el);
      const wide = r.width >= 300 && r.height >= 35 && r.height <= r.width * 1.2;
      const tall = r.width >= 100 && r.height >= 200;
      if (!wide && !tall) continue;
      if (r.width > vw * 0.99 && r.height > vh * 0.9) continue;

      const src = mediaSrc(el);
      const alt = el.getAttribute('alt') || el.getAttribute('title') || '';
      const link = el.closest('a[href]');
      const href = link ? link.getAttribute('href') || '' : '';
      const cls = (
        (el.getAttribute('class') || '') + ' ' +
        (el.parentElement ? el.parentElement.getAttribute('class') || '' : '') + ' ' +
        (link ? link.getAttribute('class') || '' : '')
      ).trim();

      let brand = false;
      if (betting) {
        const low = (src + ' ' + alt + ' ' + cls + ' ' + href).toLowerCase();
        for (const b of BET_BRANDS) if (low.includes(b)) { brand = true; break; }
      }

      const target = hostOf(href);
      const own = target && (target === host || host.endsWith('.' + target) || target.endsWith('.' + host));
      const external = !!(target && !own);
      const strongHint =
        adishUrl(src, betting) || adishUrl(alt, betting) || adishUrl(href, betting);

      let nearAd = false;
      if (betting && !brand && !strongHint && !external) {
        /* Yalnızca görselin hemen üstündeki kaplara bakılır ve ana içerik
         * kaplarına çıkılmaz: <main> içindeki bahis metni sayfadaki her
         * görseli reklam yapıyordu. */
        let box = el.parentElement;
        for (let k = 0; k < 2 && box && !protectedBox(box); k++, box = box.parentElement) {
          if (betText((box.textContent || '').slice(0, 300))) { nearAd = true; break; }
        }
      }

      if (!brand && !strongHint && !(external && wide) && !(nearAd && wide)) {
        /* Yalnızca kap sınıfı ("banner", "reklam-alani"...) reklam diyorsa son
         * sözü içerik verir: manşet görselinin kabı da "banner" olabilir.
         * Yanında reklam sayılmayan metin/görsel varsa dokunulmaz. */
        if (!adishUrl(cls, betting)) continue;
        if (el.parentElement && hasOtherContent(el.parentElement, el)) continue;
      }
      const boxEl = wrapper(el);
      if (hide(boxEl)) n++;
    }
    return n;
  }

  /* Agresif: reklam kabı olduğu belli olan ama içi boşalmış alanlar. */
  function scanEmpty(root) {
    let n = 0;
    let els;
    try {
      els = root.querySelectorAll(AD_GENERIC);
    } catch {
      return 0;
    }
    const limit = Math.min(els.length, 1200);
    for (let i = 0; i < limit; i++) {
      const el = els[i];
      if (el.hasAttribute(HIDDEN)) continue;
      if ((el.textContent || '').trim().length) continue;
      if (el.querySelector('img:not([' + HIDDEN + ']),iframe:not([' + HIDDEN + ']),video:not([' + HIDDEN + ']),canvas')) continue;
      if (hide(el)) n++;
    }
    return n;
  }

  /* ---------- yan sütun reklamları ---------- */

  /* Sayfanın solunda/sağında sabit duran, yalnızca görsel taşıyan şeritler.
   * Bahis banner'larında bütün yazı görselin içindedir; bu yüzden metin değil
   * konum, görsel adresi ve bağlantı sayısı bakılır. */
  let railAt = 0;
  function railBox(el, vw) {
    let node = el;
    let best = null;
    for (let i = 0; i < 8 && node; i++) {
      const r = node.getBoundingClientRect();
      if (r.width > vw * 0.55 || r.height < 180) break;
      if (r.width >= 80) best = node;
      node = node.parentElement;
    }
    return best;
  }

  function railIsAd(box) {
    if (protectedBox(box)) return false;
    const text = (box.textContent || '').trim();
    if (text.length > 320) return false;
    const links = box.querySelectorAll('a[href]');
    if (links.length > 8) return false;
    const bg = (getComputedStyle(box).backgroundImage || '').slice(0, 400);
    if (betText(text) || adishUrl(box.id || '') || adishUrl(box.getAttribute('class') || '') || adishUrl(bg)) return true;
    const media = box.querySelectorAll(MEDIA_SEL + ', picture, svg');
    if (!media.length) return false;
    let hits = 0;
    for (const m of media) {
      const src = mediaSrc(m) || (getComputedStyle(m).backgroundImage || '').slice(0, 400);
      const a = m.closest ? m.closest('a[href]') : null;
      const href = a ? a.getAttribute('href') || '' : '';
      if (adishUrl(src) || adUrl(href)) {
        hits++;
        continue;
      }
      const target = hostOf(href);
      if (target && target !== host && !host.endsWith('.' + target) && !target.endsWith('.' + host)) hits++;
    }
    if (hits && hits >= Math.ceil(media.length / 2)) return true;
    // Kenara yaslı, sabit/absolute duran görsel şerit: reklam.
    const pos = getComputedStyle(box).position;
    return (pos === 'fixed' || pos === 'sticky' || pos === 'absolute') && media.length <= 3 && links.length <= 3;
  }

  function scanRails() {
    if (!document.body || window.innerWidth < 900) return 0;
    const now = Date.now();
    if (now - railAt < 5000) return 0;
    railAt = now;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const points = [
      [8, Math.round(vh * 0.35)],
      [vw - 8, Math.round(vh * 0.35)],
      [8, Math.round(vh / 2)],
      [vw - 8, Math.round(vh / 2)],
      [8, Math.round(vh * 0.75)],
      [vw - 8, Math.round(vh * 0.75)],
    ];
    let n = 0;
    for (const [x, y] of points) {
      let stack;
      try {
        stack = document.elementsFromPoint(x, y);
      } catch {
        continue;
      }
      for (const el of stack.slice(0, 6)) {
        if (!el || el.nodeType !== 1) continue;
        if (el === document.body || el === document.documentElement) break;
        const box = railBox(el, vw);
        if (!box || box.hasAttribute(HIDDEN) || protectedBox(box)) continue;
        const r = box.getBoundingClientRect();
        if (!(r.left < 24 || r.right > vw - 24)) continue;
        if (r.width < 80 || r.width > vw * 0.55 || r.height < 180) continue;
        if (!railIsAd(box)) continue;
        if (hide(box, false)) {
          n++;
          break;
        }
      }
    }
    return n;
  }

  /* ---------- reklam bağlantısı taşıyan banner'lar ---------- */

  /* Bahis banner'larının görseli sitenin kendi alan adından (ya da CDN'inden)
   * gelir; yalnızca tıklama hedefi reklam yönlendiricisine (shrgo.net gibi)
   * gider. Ağ kuralı bu yüzden devreye girmez, görselin adresinde de iz
   * olmadığı için medya taraması da sessiz kalır. Burada bağlantı hedefine
   * bakılır: reklam adresine çıkan bağ ve kenara yaslı şerit kabı gizlenir. */
  const checkedLinks = new WeakSet();

  function adRailFor(link) {
    const vw = window.innerWidth || 0;
    if (!vw) return null;
    let node = link.parentElement;
    for (let i = 0; i < 4 && node; i++, node = node.parentElement) {
      if (node === document.body || node === document.documentElement) return null;
      if (protectedBox(node)) return null;
      const r = node.getBoundingClientRect();
      if (r.width > vw * 0.5 || r.height < 180) return null;
      if ((node.textContent || '').trim().length > 320) return null;
      if (node.querySelectorAll('a[href]').length > 8) return null;
      // Salt bağ listesi (menü, sayfa kenarı gezinme) değil; banner kabı
      // görsel ya da arka plan görseli taşır.
      const visual = node.querySelector('img, picture, canvas, svg, iframe, video');
      const bg = visual ? '' : getComputedStyle(node).backgroundImage || '';
      if (!visual && !(bg && bg !== 'none')) return null;
      const pos = getComputedStyle(node).position;
      const edge = r.left < 24 || r.right > vw - 24;
      if (pos === 'fixed' || pos === 'sticky' || pos === 'absolute' || edge) return node;
    }
    return null;
  }

  function scanAdLinks(root) {
    let links;
    try {
      links = root.querySelectorAll('a[href]');
    } catch {
      return 0;
    }
    const limit = Math.min(links.length, 1200);
    let n = 0;
    for (let i = 0; i < limit; i++) {
      const a = links[i];
      if (checkedLinks.has(a) || a.hasAttribute(HIDDEN)) continue;
      const href = a.getAttribute('href') || '';
      if (!href || href.length > 512 || href.charAt(0) === '#') continue;
      if (!adLinkHost(href)) continue;
      checkedLinks.add(a);
      const rail = adRailFor(a);
      if (rail && hide(rail, false)) {
        n++;
        continue;
      }
      if (hide(a)) n++;
    }
    return n;
  }

  /* ---------- görünmez tıklama katmanı ---------- */

  /* Reklam görseli/iframesi kesilince geriye tam sayfayı kaplayan, hiçbir şey
   * göstermeyen bir <a> kalabiliyor: imleçle gezinince alt köşede reklam adresi
   * görünüyor, tıklayınca sayfa reklam sitesine gidiyor. Katman görsel olarak
   * yok olduğu için hiçbir seçici onu yakalayamaz; ölçüt üçlüdür: büyük alan +
   * sayfa dışı bağlantı + hiçbir şey boyamıyor. Manşet kartı, video oynatıcı
   * gibi meşru büyük bağlar bir şey boyadığı için dışarıda kalır. */

  /* Öğe ve atalarındaki saydamlık çarpımı (opacity:0 kaplar burada yaygın). */
  function effectiveOpacity(el) {
    let op = 1;
    let node = el;
    for (let i = 0; i < 4 && node && node.nodeType === 1; i++, node = node.parentElement) {
      const v = Number(getComputedStyle(node).opacity);
      if (Number.isFinite(v)) op *= v;
      if (op < 0.05) return 0;
    }
    return op;
  }

  const CLEAR_COLOR = /rgba\([^)]*,\s*0(?:\.\d+)?\)$/;

  /* Bağ ekranda bir şey boyuyor mu? (yazı, görsel, arka plan) */
  function paintsNothing(a) {
    if (effectiveOpacity(a) < 0.05) return true;
    const cs = getComputedStyle(a);
    const text = (a.textContent || '').replace(/\s+/g, ' ').trim();
    if (text) {
      const size = parseFloat(cs.fontSize) || 0;
      const color = cs.color || '';
      if (size >= 1 && color !== 'transparent' && !CLEAR_COLOR.test(color)) return false;
    }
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

  /* Görünmez katman gizlenir: tıklama imleci sayfaya döner, bağ klavyeyle de
   * odaklanamaz. Katman zaten hiçbir şey boyamadığı için sayfa bozulmaz.
   * Kaplayıcı div de yalnızca bu katmanı taşıyorsa o da kalkar: şeffaf perde
   * tıklamaları yutup altındaki içeriğe ulaşmayı engelliyordu. */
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

  /* Tıklama koruması: koruma document_start'ta bağlandığı için sayfanın kendi
   * dinleyicisinden önce çalışır; basılı tutup sürükleme de kesilir. */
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

  /* Görünmez katmanı gezinme sırası beklemeden de yakala: ekrandaki dokuz
   * noktada en üstte duran bağa bakılır. Saniyede en çok bir tur. */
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

  /* ---------- izleme ---------- */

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
        // Adres değiştiyse öğe yeniden değerlendirilir (tembel görseller).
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
    // Geç yüklenen görseller ve betikle kurulan reklamlar için yedek tur.
    // Her üç saniyede tam sayfa taraması (binlerce getBoundingClientRect)
    // büyük sayfalarda kaydırmayı ve açılışı yavaşlatıyordu; tarama artık
    // yalnızca yeni düğümlerde ve seyrek yedek turda çalışır.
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
      if (want) await applyStyles();
      return;
    }
    active = want;
    if (active) {
      /* Gözlemci ve ilk tarama stiller beklenmeden başlar: stil dosyaları
       * arka plandan gelene kadar geçen sürede banner'lar görünür kalıyordu. */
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

  /* ---------- uygulama durumu ---------- */

  /* Uygulamada ana anahtar kapatıldığında bu sayfa da hemen bırakır: dosya
   * on saniyede bir okunur, değişince depoya ve arka plana bildirilir. */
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

  /* ---------- başlangıç ---------- */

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
        // Liste seçimi değiştiyse alan adına özel seçiciler yeniden istenir.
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
      // Uygulamadaki ana anahtar kapatılınca hemen durulsun. Her saniye
      // arka plana soru gitmesi, çok sekmeli kullanımda boşuna uyandırıyordu;
      // sekme öne gelince ayrıca bakılır.
      setInterval(() => {
        if (document.visibilityState === 'hidden') return;
        checkApp();
      }, 3000);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') checkApp();
      });
    }

    // Yavaş kurulan sayfalarda banner'lar sonradan gelir: birkaç ek tur.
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
