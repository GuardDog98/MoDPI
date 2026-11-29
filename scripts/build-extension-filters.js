'use strict';

/*
 * Filtre listelerini tarayıcı eklentisinin anladığı biçime çevirir.
 *
 * Kaynak: uBlock Origin / AdGuard / EasyList aynı süzgeç dilini kullanır.
 * Buradaki iş, o listenin ağ kurallarını Chrome'un declarativeNetRequest
 * (DNR) kural dosyalarına, kozmetik kurallarını da CSS'e ve alan adı
 * eşlemesine dönüştürmek.
 *
 *   node scripts/build-extension-filters.js
 *
 * Üretilenler:
 *   extension/rules/core.json          elle yazılan reklam ucu kuralları
 *   extension/rules/easylist.json      liste başına bir kural seti
 *   extension/rules/easyprivacy.json   (panelden tek tek açılıp kapanır)
 *   extension/rules/ublock.json
 *   extension/rules/ublockbadware.json
 *   extension/rules/adguardtr.json
 *   extension/rules/peterlowe.json
 *   extension/rules/adguardmobile.json
 *   extension/rules/lanblock.json
 *   extension/rules/urlhaus.json
 *   extension/rules/ublockexp.json
 *   extension/rules/cookies.json
 *   extension/rules/notifications.json
 *   extension/rules/annoyances.json
 *   extension/rules/social.json
 *   extension/cosmetic.css             her sitede geçerli kozmetik seçiciler
 *   extension/cosmetics.json           alan adına özel seçiciler
 *
 * Chrome'un statik kural bütçesi 30.000'dir; toplam (engelleme + istisna)
 * bunun altında kalır. Kural kimlikleri dosya başına 1'den başlar.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const LISTS = path.join(ROOT, 'tools', 'filter-lists');
const EXT = path.join(ROOT, 'extension');

const LIST_FILES = [
  'easylist.txt',
  'easyprivacy.txt',
  'ublock-filters.txt',
  'ublock-badware.txt',
  'adguard-turkish.txt',
  'peter-lowe.txt',
  'adguard-mobile.txt',
  'urlhaus.txt',
  'cookie-notices.txt',
  'other-annoyances.txt',
  'social-widgets.txt',
  'notifications.txt',
  'lan-block.txt',
  'ublock-experimental.txt',
];

/* Statik bütçe: 30.000 kuralın altında kalınır (engelleme + istisna). */
const MAX_BLOCKS = 26200;
const MAX_EXCEPTIONS = 2700;

/* Liste başına kota: kalabalık listeler (EasyPrivacy, EasyList) bütçeyi tek
 * başına doldurmasın; kotaların toplamı MAX_BLOCKS'u aşmaz. Kalan yer varsa
 * en iyi kurallarla tamamlanır. */
const LIST_QUOTA = {
  'easylist.txt': 8500,
  'easyprivacy.txt': 5500,
  'ublock-filters.txt': 2200,
  'ublock-badware.txt': 1200,
  'adguard-turkish.txt': 3000,
  'peter-lowe.txt': 1000,
  'adguard-mobile.txt': 900,
  'urlhaus.txt': 900,
  'cookie-notices.txt': 800,
  'other-annoyances.txt': 700,
  'social-widgets.txt': 300,
  'notifications.txt': 250,
  'lan-block.txt': 500,
  'ublock-experimental.txt': 400,
};

/* Liste dosyası → eklentideki kural seti kimliği. */
const RULESET_IDS = {
  'easylist.txt': 'easylist',
  'easyprivacy.txt': 'easyprivacy',
  'ublock-filters.txt': 'ublock',
  'ublock-badware.txt': 'ublockbadware',
  'adguard-turkish.txt': 'adguardtr',
  'peter-lowe.txt': 'peterlowe',
  'adguard-mobile.txt': 'adguardmobile',
  'urlhaus.txt': 'urlhaus',
  'cookie-notices.txt': 'cookies',
  'other-annoyances.txt': 'annoyances',
  'social-widgets.txt': 'social',
  'notifications.txt': 'notifications',
  'lan-block.txt': 'lanblock',
  'ublock-experimental.txt': 'ublockexp',
};

/* Kozmetik bütçesi: CSS her sayfaya enjekte edildiği için sınırlı tutulur.
 * Çerez/rahatsız edici listeleri çoğunlukla seçici üretir, ağ kuralı değil. */
const MAX_GENERIC_SELECTORS = 18000;
const MAX_SELECTORS_PER_DOMAIN = 300;
const MAX_DOMAIN_SELECTORS = 120000;

const CSS_HEADER =
  '/* Otomatik üretildi: scripts/build-extension-filters.js — elle düzenlemeyin. */\n';

/* main_frame bilerek dışarıda: sayfa gezinmesini kesmeyiz. Yalnızca
 * $popup kuralları sekme açılışını engellemek için main_frame kullanır. */
const SUBRESOURCE_TYPES = [
  'script',
  'image',
  'stylesheet',
  'object',
  'xmlhttprequest',
  'sub_frame',
  'ping',
  'media',
  'font',
  'websocket',
  'other',
];

const TYPE_MAP = {
  script: 'script',
  image: 'image',
  images: 'image',
  stylesheet: 'stylesheet',
  css: 'stylesheet',
  object: 'object',
  xmlhttprequest: 'xmlhttprequest',
  xhr: 'xmlhttprequest',
  subdocument: 'sub_frame',
  sub_frame: 'sub_frame',
  media: 'media',
  font: 'font',
  ping: 'ping',
  beacon: 'ping',
  websocket: 'websocket',
  other: 'other',
  webrtc: 'other',
  object_subrequest: 'object',
};

/* DNR'da karşılığı olmayan ya da davranışı değiştiren seçenekler: kural
 * atlanır, yanlış engelleme yapılmaz. */
const SKIP_OPTIONS = new Set([
  'csp', 'removeparam', 'queryprune', 'header', 'permissions', 'replace',
  'urltransform', 'uritransform', 'method', 'to', 'denyallow', 'generichide',
  'genericblock', 'elemhide', 'specifichide', 'inline-script', 'inline-font',
  'empty', 'mp4', 'ghide', 'shide', 'ehide', 'frame', 'strict1p', 'strict3p',
  'match-case', 'badfilter',
]);

const BAD_SELECTOR = [
  '+js(', ':has-text(', ':contains(', ':matches(', ':style(', ':remove(',
  ':upward(', ':xpath(', ':watch-attr(', ':min-text-length(', ':others(',
  ':if(', ':shadow', ':nth-ancestor(', ':matches-attr(', ':matches-css',
  ':matches-path(', ':matches-prop(', ':remove-attr(', ':remove-class(',
  ':has(', ':is(', ':where(', ':not(:has',
];

const stats = {
  lines: 0,
  cosmeticGeneric: 0,
  cosmeticDomain: 0,
  cosmeticSkipped: 0,
  networkParsed: 0,
  networkSkipped: 0,
  blocks: 0,
  exceptions: 0,
  duplicates: 0,
};

function readList(name) {
  const file = path.join(LISTS, name);
  if (!fs.existsSync(file)) {
    console.warn('  ! liste yok, atlandı: ' + name);
    return '';
  }
  return fs.readFileSync(file, 'utf8');
}

/* ---------- ağ kuralları ---------- */

function parseOptions(text) {
  const opts = {
    types: null,
    excludedTypes: null,
    domainType: null,
    initiatorDomains: null,
    excludedInitiatorDomains: null,
    popup: false,
    important: false,
  };

  for (const raw of text.split(',')) {
    const opt = raw.trim().toLowerCase();
    if (!opt) continue;

    if (opt === 'third-party' || opt === '3p') { opts.domainType = 'thirdParty'; continue; }
    if (opt === '~third-party' || opt === '~3p') { opts.domainType = 'firstParty'; continue; }
    if (opt === 'important') { opts.important = true; continue; }
    if (opt === 'popup') { opts.popup = true; continue; }
    if (opt === 'all') { opts.types = SUBRESOURCE_TYPES.slice(); continue; }
    if (opt === 'document' || opt === 'doc' || opt === 'main_frame') return null;
    if (opt === 'badfilter' || opt === 'match-case') return null;

    if (opt.startsWith('domain=') || opt.startsWith('from=')) {
      const value = opt.slice(opt.indexOf('=') + 1);
      const inc = [];
      const exc = [];
      for (const d of value.split('|')) {
        const name = d.trim().replace(/^www\./, '');
        if (!name) continue;
        if (!/^[a-z0-9.-]+$/.test(name)) return null;
        if (name.startsWith('~')) exc.push(name.slice(1));
        else inc.push(name);
      }
      if (inc.length) opts.initiatorDomains = inc;
      if (exc.length) opts.excludedInitiatorDomains = exc;
      continue;
    }

    if (SKIP_OPTIONS.has(opt)) return null;

    if (opt.startsWith('redirect') || opt.startsWith('rewrite')) continue; // engellemeye indirgenir

    const negated = opt.startsWith('~');
    const name = negated ? opt.slice(1) : opt;
    const type = TYPE_MAP[name];
    if (type) {
      if (negated) {
        opts.excludedTypes = opts.excludedTypes || [];
        opts.excludedTypes.push(type);
      } else {
        opts.types = opts.types || [];
        if (!opts.types.includes(type)) opts.types.push(type);
      }
      continue;
    }

    // Tanınmayan seçenek: kuralı olduğundan farklı uygulamamak için atla.
    return null;
  }

  return opts;
}

function validPattern(p) {
  if (!p || p.length > 1800) return false;
  if (p === '*' || p === '|' || p === '||') return false;
  // DNR urlFilter yazdırılabilir ASCII ister.
  if (!/^[\x21-\x7e]+$/.test(p)) return false;
  if (p.includes('##') || p.includes('#@#')) return false;
  // Seçenek ayırıcısı desende kalmışsa kural bozuktur.
  if (p.includes('$')) return false;
  // '|' yalnızca başta/sonda çapa olabilir.
  const middle = p.replace(/^\|\|?/, '').replace(/\|$/, '');
  if (middle.includes('|')) return false;
  // '||' bir alan adıyla devam etmeli.
  if (p.startsWith('||') && !/^[a-z0-9]/i.test(p.slice(2))) return false;
  return true;
}

function parseNetwork(line) {
  let exception = false;
  let body = line;
  if (body.startsWith('@@')) {
    exception = true;
    body = body.slice(2);
  }

  let pattern = body;
  let opts = {};
  const dollar = body.indexOf('$');
  if (dollar === 0) return null; // desensiz seçenek satırı
  if (dollar > 0) {
    pattern = body.slice(0, dollar);
    const parsed = parseOptions(body.slice(dollar + 1));
    if (!parsed) return null;
    opts = parsed;
  }

  pattern = pattern.trim();
  if (!validPattern(pattern)) return null;
  if (/^\/.*\/$/.test(pattern)) return null; // regex kuralları: paylaşılan 1.000 sınırı

  const types = opts.types && opts.types.length ? opts.types.slice() : SUBRESOURCE_TYPES.slice();
  if (opts.popup) {
    // Sekme/pencere açan reklam adresleri: yalnızca alan adı kuralıysa.
    if (!/^\|\|[a-z0-9.-]+\^?$/.test(pattern)) return null;
    types.length = 0;
    types.push('main_frame');
  }

  // Aynı tür hem dahil hem hariç olamaz: Chrome kuralı tümden reddeder.
  let excluded = opts.excludedTypes && opts.excludedTypes.length ? opts.excludedTypes.slice() : null;
  let included = types;
  if (excluded) {
    included = types.filter((t) => !excluded.includes(t));
    excluded = excluded.filter((t) => !included.includes(t));
    if (!included.length) return null;
  }

  const condition = { urlFilter: pattern, resourceTypes: included };
  if (excluded && excluded.length) {
    condition.excludedResourceTypes = excluded;
  }
  if (opts.domainType) condition.domainType = opts.domainType;
  if (opts.initiatorDomains) condition.initiatorDomains = opts.initiatorDomains;
  if (opts.excludedInitiatorDomains) condition.excludedInitiatorDomains = opts.excludedInitiatorDomains;
  if (opts.popup) delete condition.resourceTypes; // yalnızca main_frame
  if (opts.popup) condition.resourceTypes = ['main_frame'];

  return { exception, important: !!opts.important, condition, pattern, opts };
}

function conditionKey(rule) {
  const c = rule.condition;
  return [
    c.urlFilter,
    (c.resourceTypes || []).join('+'),
    (c.excludedResourceTypes || []).join('+'),
    c.domainType || '',
    (c.initiatorDomains || []).join('+'),
    (c.excludedInitiatorDomains || []).join('+'),
  ].join('|');
}

function scoreBlock(rule) {
  const p = rule.pattern;
  let s;
  if (/^\|\|[a-z0-9.*-]+\^?$/.test(p)) s = 1000;
  else if (/^\|\|[a-z0-9.-]+\//.test(p) || /^\|\|[a-z0-9.-]+\^/.test(p)) s = 800;
  else if (p.startsWith('||')) s = 600;
  else if (p.startsWith('|')) s = 500;
  else if (p.includes('*')) s = 300;
  else s = 200;
  if (rule.condition.domainType) s += 40;
  if (rule.condition.initiatorDomains) s -= 120;
  if ((rule.condition.resourceTypes || []).length <= 2) s += 20;
  return s;
}

function scoreException(rule) {
  const p = rule.pattern;
  if (/^\|\|[a-z0-9.-]+\^?$/.test(p)) return 100;
  if (p.startsWith('||')) return 70;
  return 40;
}

/* ---------- kozmetik kurallar ---------- */

function selectorOk(sel) {
  if (!sel || sel.length < 2 || sel.length > 500) return false;
  if (sel === '*' || sel.includes('{') || sel.includes('}')) return false;
  if (/[\r\n\t]/.test(sel)) return false;
  for (const bad of BAD_SELECTOR) if (sel.includes(bad)) return false;
  // Yalnızca okunabilir seçiciler: ASCII dışı karakter CSS'te kaçış ister.
  if (!/^[\x20-\x7e]+$/.test(sel)) return false;
  return true;
}

function parseCosmetic(line) {
  let exception = false;
  let idx = line.indexOf('#@#');
  if (idx !== -1) exception = true;
  else idx = line.indexOf('##');
  if (idx === -1) return null;

  // #?# / #$# gibi genişletilmiş sözdizimi desteklenmez.
  if (idx > 0) {
    const before = line.slice(0, idx);
    if (before.endsWith('#') || before.endsWith('$')) return null;
  }

  const domainPart = line.slice(0, idx).trim();
  const selector = line.slice(idx + (exception ? 3 : 2)).trim();
  if (!selectorOk(selector)) return null;

  const include = [];
  const exclude = [];
  if (domainPart) {
    for (const raw of domainPart.split(',')) {
      let d = raw.trim().toLowerCase();
      if (!d) continue;
      if (d.startsWith('~')) exclude.push(d.slice(1));
      else include.push(d);
    }
  }
  return { exception, include, exclude, selector };
}

/* ---------- derleme ---------- */

function compile() {
  const blockRules = [];
  const exceptionRules = [];
  const badfilters = new Set();
  const genericByList = new Map();   // liste kimliği → genel seçiciler
  const genericAll = new Set();      // tüm listelerin genel seçicileri
  const genericExceptions = new Set();
  const domainByList = new Map();    // alan adı → liste kimliği → seçiciler
  const domainExceptions = new Map();
  const seen = new Set();

  for (const name of LIST_FILES) {
    const text = readList(name);
    if (!text) continue;
    console.log('  okunuyor: ' + name);

    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('!') || line.startsWith('[')) continue;
      if (line.startsWith('#') && !line.includes('##') && !line.includes('#@#')) continue;
      stats.lines++;

      if (line.includes('##') || line.includes('#@#')) {
        const rule = parseCosmetic(line);
        if (!rule) { stats.cosmeticSkipped++; continue; }

        const key = rule.selector;
        const listId = RULESET_IDS[name];
        if (rule.exception) {
          if (!rule.include.length) genericExceptions.add(key);
          for (const d of rule.include) {
            if (!domainExceptions.has(d)) domainExceptions.set(d, new Set());
            domainExceptions.get(d).add(key);
          }
          continue;
        }

        const targets = rule.include.length ? rule.include : [''];
        for (const d of targets) {
          if (!d) {
            if (!genericByList.has(listId)) genericByList.set(listId, new Set());
            genericByList.get(listId).add(key);
            genericAll.add(key);
            stats.cosmeticGeneric++;
            continue;
          }
          if (!domainByList.has(d)) domainByList.set(d, new Map());
          const byList = domainByList.get(d);
          if (!byList.has(listId)) byList.set(listId, new Set());
          byList.get(listId).add(key);
          stats.cosmeticDomain++;
        }
        continue;
      }

      const rule = parseNetwork(line);
      if (!rule) { stats.networkSkipped++; continue; }

      if (line.includes('$badfilter')) {
        badfilters.add(rule.pattern);
        continue;
      }

      stats.networkParsed++;
      const key = (rule.exception ? '@' : '') + conditionKey(rule);
      if (seen.has(key)) { stats.duplicates++; continue; }
      seen.add(key);

      rule.list = name;
      if (rule.exception) exceptionRules.push(rule);
      else blockRules.push(rule);
    }
  }

  /* $badfilter: aynı desenli kuralı listeden çıkar (uBO'nun düzeltme yolu). */
  const blocks = blockRules.filter((r) => !badfilters.has(r.pattern));
  const exceptions = exceptionRules;

  blocks.sort((a, b) => scoreBlock(b) - scoreBlock(a));
  exceptions.sort((a, b) => scoreException(b) - scoreException(a));

  const pickedBlocks = [];
  const pickedKeys = new Set();
  for (const [list, quota] of Object.entries(LIST_QUOTA)) {
    let taken = 0;
    for (const rule of blocks) {
      if (taken >= quota || pickedBlocks.length >= MAX_BLOCKS) break;
      if (rule.list !== list) continue;
      const key = conditionKey(rule);
      if (pickedKeys.has(key)) continue;
      pickedKeys.add(key);
      pickedBlocks.push(rule);
      taken++;
    }
  }
  // Kotalar dolmadıysa kalan en iyi kurallarla bütçe tamamlanır.
  for (const rule of blocks) {
    if (pickedBlocks.length >= MAX_BLOCKS) break;
    const key = conditionKey(rule);
    if (pickedKeys.has(key)) continue;
    pickedKeys.add(key);
    pickedBlocks.push(rule);
  }
  const pickedExceptions = exceptions.slice(0, MAX_EXCEPTIONS);

  /* Elle yazılan çekirdek kurallar: YouTube reklam uçları ve reklam
   * ağlarının sayfa içi uçları. */
  const ALL_TYPES = ['main_frame'].concat(SUBRESOURCE_TYPES);

  /* Reklam yönlendiricileri: banner'ların görseli sitenin kendi sunucusunda
   * durur, yalnızca tıklama hedefi bu alan adlarına gider. Meşru içerik
   * sunmadıkları için gezinme (main_frame) de kesilir; aksi hâlde banner'a
   * tıklanınca reklam sekmesi açılıyordu. filter.js ve aggressive.css'teki
   * listeyle aynı tutulmalı. */
  const AD_REDIRECTORS = [
    'shrgo.net', 'bsinplus.com', 'clbanners.com', 'adbetnetwork.com',
    'adnatro.com', 'adzbaba.com', 'gmgreklam.com', 'kingads2.org',
    'yelads2.com', 'piaads.com', 'pixad.com.tr', 'shorteleven.online',
  ];

  const core = [
    ['||youtube.com/pagead/', ['script', 'image', 'xmlhttprequest', 'sub_frame', 'ping', 'other']],
    ['||youtube.com/api/stats/ads', ['xmlhttprequest', 'ping', 'other']],
    ['||youtube.com/get_midroll_info', ['xmlhttprequest']],
    ['||youtube.com/ptracking', ['image', 'xmlhttprequest', 'ping', 'other']],
    ['||youtube.com/api/stats/atr', ['xmlhttprequest', 'ping']],
    // Yalnızca reklam akışı: normal videoplayback istekleri kesilmez, yoksa
    // video hiç açılmaz.
    ['||googlevideo.com/videoplayback*&oad', ['media', 'xmlhttprequest', 'other']],
    ['||googleads.g.doubleclick.net/', SUBRESOURCE_TYPES],
    ['||pagead2.googlesyndication.com/', SUBRESOURCE_TYPES],
    ['||tpc.googlesyndication.com/', SUBRESOURCE_TYPES],
    ['||securepubads.g.doubleclick.net/', SUBRESOURCE_TYPES],
    ['||adservice.google.com/', SUBRESOURCE_TYPES],
    ['||googletagservices.com/tag/js/gpt.js', ['script']],
    ['||imasdk.googleapis.com/js/sdkloader/ima3.js', ['script']],
    ['||yandex.ru/ads/', SUBRESOURCE_TYPES],
    ['||an.yandex.ru/', SUBRESOURCE_TYPES],
    ...AD_REDIRECTORS.map((h) => ['||' + h + '^', ALL_TYPES]),
  ].map(([urlFilter, resourceTypes]) => ({
    priority: 200,
    action: { type: 'block' },
    condition: { urlFilter, resourceTypes: resourceTypes || SUBRESOURCE_TYPES },
  }));

  /* Kural setleri liste başına ayrı dosyaya yazılır: panelden her liste tek
   * tek açılıp kapatılabilir. Elle yazılan reklam ucu kuralları core.json'da
   * durur ve "Filtre listeleri" ana anahtarına bağlıdır. */
  const buckets = new Map();
  for (const id of Object.values(RULESET_IDS)) buckets.set(id, []);
  buckets.set('core', core.slice());
  for (const r of pickedExceptions) {
    buckets.get(RULESET_IDS[r.list]).push({
      priority: 100,
      action: { type: 'allow' },
      condition: r.condition,
    });
  }
  for (const r of pickedBlocks) {
    buckets.get(RULESET_IDS[r.list]).push({
      priority: r.important ? 20 : 10,
      action: { type: 'block' },
      condition: r.condition,
    });
  }
  const allRules = [];
  for (const list of buckets.values()) allRules.push(...list);

  /* Kozmetik: genel seçiciler liste başına ayrı CSS dosyasına yazılır; panelde
   * liste kapatılınca o listenin sayfa içi gizlemeleri de durur. Aynı seçici
   * birden çok listede geçiyorsa ilk listede kalır: CSS iki kez üretilmez. */
  const emitted = new Set();
  const genericPairs = [];
  for (const name of LIST_FILES) {
    const id = RULESET_IDS[name];
    const sels = genericByList.get(id);
    if (!sels) continue;
    for (const sel of sels) {
      if (emitted.has(sel) || genericExceptions.has(sel)) continue;
      emitted.add(sel);
      genericPairs.push({ id, sel });
    }
  }
  genericPairs.sort((a, b) => a.sel.length - b.sel.length);
  const keptPairs = genericPairs.slice(0, MAX_GENERIC_SELECTORS);

  const genericOut = new Map();
  for (const { id, sel } of keptPairs) {
    if (!genericOut.has(id)) genericOut.set(id, []);
    genericOut.get(id).push(sel);
  }

  /* Tüm listelerin birleşimi: eski kopyalar ve liste ayarı okunamadığında
   * kullanılan yedek dosya. */
  const cosmeticCss = keptPairs.map((p) => p.sel + '{display:none!important}').join('\n');

  let domainTotal = 0;
  const cosmetics = Object.create(null);
  for (const [domain, byList] of domainByList) {
    const exc = domainExceptions.get(domain);
    const out = Object.create(null);
    let count = 0;
    for (const name of LIST_FILES) {
      const id = RULESET_IDS[name];
      const sels = byList.get(id);
      if (!sels) continue;
      const arr = [];
      for (const sel of sels) {
        if (exc && exc.has(sel)) continue;
        if (genericExceptions.has(sel) && genericAll.has(sel)) continue;
        arr.push(sel);
        count++;
        if (count >= MAX_SELECTORS_PER_DOMAIN) break;
      }
      if (arr.length) out[id] = arr;
      if (count >= MAX_SELECTORS_PER_DOMAIN) break;
    }
    if (!count) continue;
    if (domainTotal + count > MAX_DOMAIN_SELECTORS) continue;
    domainTotal += count;
    cosmetics[domain] = out;
  }

  /* ---------- yaz ---------- */

  fs.mkdirSync(path.join(EXT, 'rules'), { recursive: true });
  // Eski derlemeden kalan kural dosyaları kalmasın.
  for (const old of fs.readdirSync(path.join(EXT, 'rules'))) {
    if (old.endsWith('.json')) fs.rmSync(path.join(EXT, 'rules', old));
  }
  // Eski derlemeden kalan liste CSS'leri de temizlenir.
  for (const old of fs.readdirSync(EXT)) {
    if (/^cosmetic-[a-z]+\.css$/.test(old)) fs.rmSync(path.join(EXT, old));
  }

  const files = [];
  for (const [id, list] of buckets) {
    const name = id + '.json';
    const numbered = list.map((rule, n) => Object.assign({ id: n + 1 }, rule));
    const file = path.join(EXT, 'rules', name);
    fs.writeFileSync(file, JSON.stringify(numbered), 'utf8');
    files.push({ name, count: numbered.length, size: fs.statSync(file).size });
  }

  /* Her liste için dosya yazılır (boş olsa da): içerik betiği eksik dosya
   * istemez, liste yalnızca alan adına özel seçicilerden oluşuyorsa burada 0
   * seçici kalır. */
  for (const id of Object.values(RULESET_IDS)) {
    const sels = genericOut.get(id) || [];
    const file = path.join(EXT, 'cosmetic-' + id + '.css');
    fs.writeFileSync(file, CSS_HEADER + sels.map((sel) => sel + '{display:none!important}').join('\n') + '\n', 'utf8');
  }

  fs.writeFileSync(path.join(EXT, 'cosmetic.css'), CSS_HEADER + cosmeticCss + '\n', 'utf8');

  fs.writeFileSync(path.join(EXT, 'cosmetics.json'), JSON.stringify(cosmetics), 'utf8');

  const cssSize = fs.statSync(path.join(EXT, 'cosmetic.css')).size;
  const jsonSize = fs.statSync(path.join(EXT, 'cosmetics.json')).size;

  console.log('\nliste satırı:', stats.lines);
  console.log('ağ kuralı okundu:', stats.networkParsed, 'atlanan:', stats.networkSkipped, 'yinelenen:', stats.duplicates);
  console.log('engelleme:', pickedBlocks.length, '/', blocks.length, 'istisna:', pickedExceptions.length, '/', exceptions.length);
  console.log('statik kural toplamı:', allRules.length);
  for (const f of files) console.log('  extension/rules/' + f.name, f.count, 'kural,', (f.size / 1048576).toFixed(2), 'MB');
  console.log('genel seçici:', keptPairs.length, '/', genericPairs.length, '-> cosmetic-<liste>.css, birleşik', (cssSize / 1024).toFixed(0), 'KB');
  for (const [id, sels] of genericOut) console.log('  cosmetic-' + id + '.css', sels.length, 'seçici');
  console.log('alan adı:', Object.keys(cosmetics).length, 'seçici:', domainTotal, '-> cosmetics.json', (jsonSize / 1048576).toFixed(2), 'MB');
}

console.log('MoDPI eklenti süzgeçleri derleniyor…');
compile();
