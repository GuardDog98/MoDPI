'use strict';

/* MoDPI arayüz mantığı — window.modpi (contextBridge) üzerinden main process ile konuşur.
 * Tüm kullanıcıya görünen metinler renderer/i18n.js sözlüğünden gelir (8 dil). */

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));
const api = window.modpi || null;
const I18N = window.I18N || { t: (k) => k, LANGS: [{ id: 'tr', name: 'Türkçe' }], setLanguage: () => {}, applyToDom: () => {} };
const t = (k, p) => I18N.t(k, p);

const STRATEGY_LABELS = (id) => t(`strategy_label_${id}`);
const DNS_LABELS = { auto: null, cloudflare: 'Cloudflare', google: 'Google', quad9: 'Quad9', adguard: 'AdGuard', custom: null };

const state = {
  status: null,
  stats: null,
  lastBytesDown: 0,
  lastBytesUp: 0,
  lastSampleAt: 0,
  downRate: 0,
  upRate: 0,
  logFilter: '',
  logSearch: '',
  logs: [],
  updateState: null,
  ipv6: null,
  ipv6Auto: true,
  tor: null,
};

/* ---------- yardımcılar ---------- */
const fmtBytes = (n) => {
  n = Number(n) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
};
const fmtDuration = (sec) => {
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const pad2 = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${pad2(h)}:${pad2(m)}:${pad2(s)}` : `${pad2(m)}:${pad2(s)}`;
};
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* Bildirimler: solda tür simgesi, sağda kapatma düğmesi olan küçük kart;
 * açılış ve kapanış animasyonları CSS'te (toast-in / toast-out). */
const TOAST_ICONS = {
  ok: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5 13 4 4L19 7"/></svg>',
  error: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M12 6.5v7.5"/><path d="M12 18h.01"/></svg>',
  warn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4 2.8 20h18.4z"/><path d="M12 10v4"/><path d="M12 17.2h.01"/></svg>',
};

function dismissToast(el) {
  if (!el || el.classList.contains('out')) return;
  el.classList.add('out');
  el.addEventListener('animationend', () => el.remove(), { once: true });
  setTimeout(() => el.remove(), 280);
}

function toast(msg, type = 'ok', ms = 3600) {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');

  const ico = document.createElement('span');
  ico.className = 'toast-ico';
  ico.setAttribute('aria-hidden', 'true');
  ico.innerHTML = TOAST_ICONS[type] || TOAST_ICONS.ok;

  const text = document.createElement('span');
  text.className = 'toast-msg';
  text.textContent = msg;

  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'toast-x';
  close.setAttribute('aria-label', t('toast_dismiss'));
  close.title = t('toast_dismiss');
  close.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="m6 6 12 12M18 6 6 18"/></svg>';
  close.addEventListener('click', () => dismissToast(el));

  el.append(ico, text, close);
  const wrap = $('#toastWrap');
  wrap.appendChild(el);
  /* En fazla dört kart görünür; fazlası çıkış animasyonuyla kapatılır. */
  const extra = [...wrap.children].slice(0, Math.max(0, wrap.children.length - 4));
  extra.forEach(dismissToast);
  setTimeout(() => dismissToast(el), ms);
}

function confirmModal(titleKey, textKey, params) {
  return new Promise((resolve) => {
    $('#confirmTitle').textContent = t(titleKey, params);
    $('#confirmText').textContent = t(textKey, params);
    const modal = $('#confirmModal');
    modal.classList.remove('hidden');
    const done = (v) => {
      modal.classList.add('hidden');
      $('#confirmOk').onclick = null; $('#confirmCancel').onclick = null;
      resolve(v);
    };
    $('#confirmOk').onclick = () => done(true);
    $('#confirmCancel').onclick = () => done(false);
  });
}

/* ---------- navigasyon ---------- */
function showScreen(id) {
  $$('.screen').forEach((s) => s.classList.toggle('active', s.id === id));
  $$('.nav-btn').forEach((b) => b.setAttribute('aria-current', b.dataset.screen === id ? 'page' : 'false'));
  if (id === 'screen-about') refreshCommunity(false);
}

function initNav() {
  $$('.nav-btn').forEach((btn) => btn.addEventListener('click', () => showScreen(btn.dataset.screen)));
  $$('.settings-tab').forEach((tab) => tab.addEventListener('click', () => {
    $$('.settings-tab').forEach((t) => t.setAttribute('aria-selected', t === tab ? 'true' : 'false'));
    $$('.settings-panel').forEach((p) => p.classList.toggle('active', p.id === `panel-${tab.dataset.tab}`));
  }));
  $('#gotoLogsBtn').addEventListener('click', () => showScreen('screen-logs'));
}

/* ---------- başlık çubuğu ---------- */
function initTitlebar() {
  $('#btnMin').addEventListener('click', () => api && api.minimizeWindow());
  $('#btnMax').addEventListener('click', () => api && api.maximizeWindow());
  $('#btnClose').addEventListener('click', () => api && api.closeWindow());
}

/* ---------- durum → arayüz ---------- */
function toneFor(status) {
  if (!status) return 'off';
  if (status.starting) return 'starting';
  if (status.active) return status.proxy && status.proxy.ok === false ? 'error' : 'on';
  if (status.lastError) return 'error';
  return 'off';
}

function dnsLabel(s) {
  if (!s) return DNS_LABELS.auto ? DNS_LABELS.auto : t('dns_auto');
  const d = DNS_LABELS[s.dnsServer];
  return d || (s.dnsServer === 'custom' ? (s.customDns || t('dns_custom')) : (s.dnsServer === 'auto' ? t('dns_auto') : String(s.dnsServer)));
}

function strategyLabel(id) {
  return t(`strategy_label_${id}`);
}

const updateStateText = (s) => {
  if (!s) return '';
  switch (s.status) {
    case 'unsupported': return t('update_state_unsupported');
    case 'idle': return t('update_state_idle');
    case 'checking': return t('update_state_checking');
    case 'available': return t('update_state_available') + (s.available ? `: ${s.available}` : '');
    case 'not-available': return t('update_state_not_available');
    case 'downloading': return t('update_state_downloading', { percent: s.progress || 0 }) + speedText(s.speed);
    case 'downloaded': return `${t('update_state_downloaded')} ${s.available ? 'v' + s.available : ''}`;
    case 'error': return t('update_state_error');
    default: return String(s.status || '');
  }
};

/* İndirme hızı: " · 1,4 MB/s". Sunucu hız bildirmezse eklenmez. */
function speedText(bps) {
  const v = Number(bps) || 0;
  if (v <= 0) return '';
  const label = v < 1024 * 1024
    ? `${Math.max(1, Math.round(v / 1024))} KB/s`
    : `${(v / (1024 * 1024)).toFixed(1).replace('.', ',')} MB/s`;
  return ` · ${label}`;
}

function renderStatus(status) {
  state.status = status || state.status;
  const s = state.status;
  const tone = toneFor(s);
  const pill = $('#statusPill');
  pill.dataset.tone = tone;
  $('#statusPillText').textContent = t({ off: 'pill_off', starting: 'pill_starting', on: 'pill_on', error: 'pill_error' }[tone]);

  const btn = $('#powerBtn');
  if (s && s.starting) { btn.dataset.state = 'starting'; btn.setAttribute('aria-pressed', 'false'); }
  else if (s && s.active) { btn.dataset.state = 'on'; btn.setAttribute('aria-pressed', 'true'); }
  else if (s && s.lastError) { btn.dataset.state = 'error'; btn.setAttribute('aria-pressed', 'false'); }
  else { btn.dataset.state = 'off'; btn.setAttribute('aria-pressed', 'false'); }

  const heroKey = { off: 'hero_off', starting: 'hero_starting', on: 'hero_on', error: 'hero_error' }[tone];
  $('#heroTitle').textContent = t(`${heroKey}_title`);
  $('#heroSub').textContent = t(`${heroKey}_sub`);
  // Koruma kapalıyken yedek yol kartı görünmez.
  if (!s || !s.active) hideFallback();

  const portInfo = s && s.active ? ` · ${s.port}` : '';
  /* Alt şeritte etiket ayrı yazıldığı için değer yalnızca durum metnidir. */
  const engineEl = $('#engineChip');
  engineEl.textContent = s && s.active ? `${t('engine_running')}${portInfo}` : s && s.starting ? t('engine_starting_value') : t('engine_not_running');
  engineEl.className = `meta-value${s && s.active ? ' ok' : s && s.starting ? ' warn' : ''}`;
  /* Kart dar: "Otomatik (önerilen)" yerine yalnız "Otomatik" yazılır. */
  $('#strategyChip').textContent = strategyLabel((s && s.strategy) || 'auto').replace(/\s*\([^)]*\)\s*$/, '');

  // Tanılama ekranı
  $('#dEngine').textContent = !s ? t('engine_not_running') : s.active ? t('engine_running') : s.starting ? t('engine_starting_value') : t('engine_not_running');
  $('#dEngine').className = `v ${s && s.active ? 'ok' : ''}`;
  $('#dStrategy').textContent = strategyLabel((s && s.strategy) || 'auto');
  $('#dTechniques').textContent = s ? String(s.techniques || 0) : '—';
  $('#dPort').textContent = s && s.port ? String(s.port) : '—';
  const dnsOn = !!(s && s.dnsProtection);
  $('#dDns').textContent = dnsOn ? t('dns_on_tpl', { name: dnsLabel(s) }) : t('dns_off');
  $('#dDns').className = `v ${dnsOn ? 'ok' : 'warn'}`;
  const p = s && s.proxy;
  const proxyState = !s || !s.active ? t('proxy_off') : p && p.ok ? t('proxy_ok') : p && p.code === 'machine_policy' ? t('proxy_policy') : p && p.code === 'replaced' ? t('proxy_replaced') : p && p.code ? t('proxy_error', { code: p.code }) : t('proxy_ok');
  $('#dProxy').textContent = proxyState;
  $('#dProxy').className = `v ${p && p.ok ? 'ok' : s && s.active ? 'warn' : ''}`;
  $('#proxyStateLine').textContent = !s || !s.active ? t('proxy_state_off') : p && p.ok ? t('proxy_state_ok', { url: p.pacUrl || '' }) : p && p.code === 'machine_policy' ? t('proxy_state_policy') : p && p.code === 'replaced' ? t('proxy_state_replaced') : t('proxy_state_error');
}

/* Son çıkış yolu (Tor): arayüzde durum satırı ve tanılama hücresi. */
function torStatusText(tor) {
  if (!tor || tor.enabled === false) return t('tor_off');
  if (!tor.engineActive) return t('tor_idle');
  if (tor.mode === 'system') return t('tor_system', { port: tor.port });
  if (tor.ready) return t('tor_ready', { port: tor.port });
  if (tor.error === 'missing') return t('tor_missing');
  if (tor.running) return t('tor_bootstrapping', { percent: tor.bootstrap || 0 });
  if (tor.error) return t('tor_error');
  return t('tor_starting');
}

function renderTor(tor) {
  state.tor = tor || state.tor;
  const x = state.tor || {};
  const text = torStatusText(x);
  const line = $('#torStateLine');
  if (line) line.textContent = text;
  const cell = $('#dTor');
  if (cell) {
    cell.textContent = text;
    cell.className = `v ${x.enabled === false ? '' : x.ready ? 'ok' : x.error ? 'warn' : ''}`;
  }
}

async function refreshTor() {
  if (!api || !api.getTorStatus) return;
  try { renderTor(await api.getTorStatus()); } catch {}
}

/* ---------- yedek yol kartı (üç deneme + Tor) ----------
 * Ana süreç açılmayan bir adı üç kez kendisi dener; üçü de boş kalırsa
 * son çare Tor'dur. Her adım 'fallback:info' olarak buraya gelir ve
 * güncelleme şeridiyle aynı dilde (başlık/açıklama/çubuk) gösterilir. */
const FALLBACK_BADGE = { tor: 'fallback_badge_tor', ok: 'fallback_badge_ok', 'tor-ok': 'fallback_badge_ok', fail: 'fallback_badge_fail' };
const FALLBACK_TEXT = { retry: 'fallback_retrying', ok: 'fallback_probe_ok', 'tor-ok': 'fallback_tor_ok', fail: 'fallback_tor_fail' };
/* Sonuç satırı (açıldı / olmadı / Tor) 15 saniye görünür, sonra kendiliğinden
 * kalkar: kart ekranda kalıcı olarak durmaz. Yalnızca süren deneme kalır. */
const FALLBACK_HIDE_MS = 15000;
let fallbackHideTimer = null;

function hideFallback() {
  clearTimeout(fallbackHideTimer);
  const card = $('#fallbackCard');
  if (card) card.classList.add('hidden');
}

function renderFallback(info) {
  const card = $('#fallbackCard');
  if (!card) return;
  if (!info || !info.state || info.state === 'idle') { hideFallback(); return; }
  // Kart bir kez gösterilip kalktıysa sekme değişiminde geri gelmesin.
  if (info.state !== 'retry' && info.at && Date.now() - Number(info.at) > FALLBACK_HIDE_MS) { hideFallback(); return; }
  const host = info.host || '';
  const n = Math.max(1, Number(info.attempt) || 1);
  const total = Math.max(1, Number(info.total) || 3);
  let key = FALLBACK_TEXT[info.state] || 'fallback_retrying';
  if (info.state === 'tor') key = info.torReady ? 'fallback_tor_ready' : 'fallback_tor_wait';
  card.dataset.state = info.state;
  card.classList.remove('hidden');
  $('#fallbackState').textContent = t(key, { host, n, total });
  const badgeKey = FALLBACK_BADGE[info.state];
  $('#fallbackBadge').textContent = badgeKey ? t(badgeKey) : `${n}/${total}`;
  $('#fallbackProgress').classList.remove('hidden');
  $('#fallbackBar').style.width = info.state === 'retry' ? `${Math.round((n / total) * 100)}%` : '100%';
  clearTimeout(fallbackHideTimer);
  // Deneme sürerken kart kalır; deneme biter bitmez sonuç kısa süre görünür.
  if (info.state !== 'retry') fallbackHideTimer = setTimeout(hideFallback, FALLBACK_HIDE_MS);
}

async function refreshFallback() {
  if (!api || !api.getFallbackInfo) return;
  try { renderFallback(await api.getFallbackInfo()); } catch {}
}

/* ---------- gelişmiş mod satırı (Tanılama) ---------- */
function renderAdvanced(s) {
  const cell = $('#dAdvanced');
  if (!cell) return;
  if (!s) { cell.textContent = '—'; cell.className = 'v'; return; }
  if (!s.available) {
    cell.textContent = t('adv_state_unavailable');
    cell.className = 'v warn';
    cell.title = s.reason || '';
    return;
  }
  cell.title = '';
  if (s.active) {
    cell.textContent = t('adv_state_on');
    cell.className = 'v ok';
  } else if (s.pausedByGame) {
    cell.textContent = `${t('adv_state_paused')}${s.game ? ` (${s.game})` : ''}`;
    cell.className = 'v warn';
  } else {
    cell.textContent = t('adv_state_off');
    cell.className = 'v';
  }
}

async function refreshAdvanced() {
  if (!api || !api.advancedStatus) return;
  try { renderAdvanced(await api.advancedStatus()); } catch {}
}

/* ---------- topluluk sayıları (Hakkında) ---------- */
let communityBusy = false;

function fmtCount(n) {
  const v = Number(n) || 0;
  try { return new Intl.NumberFormat(window.I18N ? window.I18N.current() : 'tr').format(v); } catch { return String(v); }
}

/* Saat:dakika biçiminde "son güncelleme" zamanı (yerel biçim). */
function fmtUpdated(ts) {
  if (!ts) return '';
  const d = new Date(Number(ts) || 0);
  if (!isFinite(d.getTime())) return '';
  try {
    return new Intl.DateTimeFormat(window.I18N ? window.I18N.current() : 'tr', { hour: '2-digit', minute: '2-digit' }).format(d);
  } catch { return ''; }
}

function renderCommunity(s) {
  const total = $('#communityDownloads');
  const delta = $('#communityDelta');
  const latest = $('#communityLatest');
  const releases = $('#communityReleases');
  const stars = $('#communityStars');
  const note = $('#communityNote');
  if (!total) return;
  state.community = s;
  if (!s || s.error) {
    if (note) { note.textContent = t('community_error'); note.className = 'hint warn'; }
    return;
  }
  /* Büyük sayı artık tek ve doğrulanabilir: GitHub API'sinin kendi indirme
   * toplamı. "Şu anda çevrimiçi" gibi ölçülemeyen tahmin kaldırıldı. */
  total.textContent = typeof s.downloads === 'number' ? fmtCount(s.downloads) : '—';
  if (delta) {
    /* Artış tahmin değil: iki gerçek ölçümün (önceki referans - bugünkü
     * toplam) farkı. Referans yoksa sayı uydurulmaz, kaynağı yazılır. */
    const g = s.growth;
    if (g && Number(g.added) > 0) {
      delta.textContent = t('community_growth', { n: fmtCount(g.added), days: g.days });
      delta.className = 'live-chip';
    } else {
      delta.textContent = t('community_verified');
      delta.className = 'live-chip neutral';
    }
  }
  if (latest) latest.textContent = typeof s.latestDownloads === 'number' ? fmtCount(s.latestDownloads) : '—';
  /* "Yayınlanan sürüm": GitHub'daki son yayımın sürüm numarası. */
  if (releases) releases.textContent = s.latestVersion || fmtCount(s.releases);
  if (stars) stars.textContent = fmtCount(s.stars);
  if (note) {
    const when = fmtUpdated(s.fetchedAt);
    note.textContent = when ? `${t('community_note')} · ${t('community_updated')} ${when}` : t('community_note');
    note.className = 'hint';
  }
}

/* force=false: önbellek geçerliyse ana süreç ağa çıkmaz, eldeki sayıyı verir. */
async function refreshCommunity(force) {
  if (!api || !api.communityRefresh || communityBusy) return;
  communityBusy = true;
  try { renderCommunity(await api.communityRefresh(!!force)); }
  catch { renderCommunity({ error: true }); }
  finally { communityBusy = false; }
}

function renderStats(stats) {
  state.stats = stats;
  const nowMs = Date.now();
  if (state.lastSampleAt && stats) {
    const dt = (nowMs - state.lastSampleAt) / 1000;
    if (dt > 0) {
      const dDown = (stats.bytesDown || 0) - state.lastBytesDown;
      const dUp = (stats.bytesUp || 0) - state.lastBytesUp;
      state.downRate = dDown >= 0 ? dDown / dt : 0;
      state.upRate = dUp >= 0 ? dUp / dt : 0;
    }
  }
  state.lastBytesDown = stats ? stats.bytesDown || 0 : 0;
  state.lastBytesUp = stats ? stats.bytesUp || 0 : 0;
  state.lastSampleAt = nowMs;

  $('#stDown').innerHTML = `${fmtBytes(state.downRate)}<small>/s</small>`;
  $('#stUp').innerHTML = `${fmtBytes(state.upRate)}<small>/s</small>`;
  $('#stConns').textContent = String((stats && stats.connsActive) || 0);
  $('#stSession').textContent = fmtDuration(stats ? stats.uptimeSec : 0);
  $('#stTotalDown').textContent = fmtBytes(stats ? stats.bytesDown : 0);
  $('#stTotalUp').textContent = fmtBytes(stats ? stats.bytesUp : 0);
  /* Hücre dar: "Otomatik (önerilen)" yerine "Otomatik"; tam metin ipucunda. */
  const dnsFull = stats && stats.dnsProtection !== false ? dnsLabel(stats) : t('dns_off');
  $('#stDns').textContent = dnsFull.split(' (')[0];
  $('#stDns').title = dnsFull;
  $('#stBlocked').textContent = String((stats && stats.blocked) || 0);
  $('#dDesync').textContent = String((stats && stats.desync) || 0);
  $('#dTls').textContent = String((stats && stats.tlsSeen) || 0);
  $('#dBlocked').textContent = String((stats && stats.blocked) || 0);

  const s = state.status;
  const replaced = s && s.active && s.proxy && s.proxy.code === 'replaced';
  $('#stHealth').textContent = !s ? '—' : s.starting ? t('health_starting') : s.active ? (s.proxy && s.proxy.ok === false ? t('health_partial') : t('health_on')) : t('health_off');
  $('#stHealth').style.color = replaced ? 'var(--warn)' : s && s.active && s.proxy && s.proxy.ok !== false ? 'var(--ok)' : s && s.starting ? 'var(--warn)' : 'var(--text-faint)';
}

/* ---------- güç düğmesi ---------- */
function initPower() {
  $('#powerBtn').addEventListener('click', async () => {
    if (!api) return toast(t('bridge_missing'), 'error');
    const s = state.status;
    const wantStop = s && s.active;
    if (s && s.starting) return; // geçiş sürerken dokunma
    $('#powerBtn').dataset.state = 'starting';
    $('#statusPill').dataset.tone = 'starting';
    $('#statusPillText').textContent = t('pill_starting');
    try {
      if (wantStop) {
        await api.stopDPI();
        toast(t('toast_protection_stopped'), 'ok');
      } else {
        const r = await api.startDPI();
        if (r && r.ok === false) toast(r.message || t('toast_start_failed'), 'error', 5200);
        else toast(t('toast_protection_started'), 'ok');
      }
    } catch (e) {
      toast((e && e.message) || t('toast_action_failed'), 'error', 5200);
    } finally {
      const fresh = api && (await api.getDPIStatus());
      renderStatus(fresh);
    }
  });
}

/* ---------- ayarlar ---------- */
const BOOL_SET = {
  setAutoStart: 'autoStart', setMinimizeToTray: 'minimizeToTray', setShowTrayIcon: 'showTrayIcon',
  setShowNotifications: 'showNotifications', setDnsProtection: 'dnsProtection', setPreferIpv6: 'preferIpv6',
  setIpv4Only: 'ipv4Only', setIpv6Auto: 'ipv6Auto', setQuicBlock: 'quicBlock', setAdvancedQuicBlock: 'advancedQuicBlock',
  setAdBlock: 'adBlock',
  setAdvancedUdpFake: 'advancedUdpFake', setAutoUpdate: 'autoUpdate', setCustomDnsStrict: 'customDnsStrict',
  setAdvancedAutoStart: 'advancedAutoStart',
  setAdvancedFakeTtlAuto: 'advancedFakeTtlAuto',
  setAntiCheatGuard: 'antiCheatGuard',
  setTorFallback: 'torFallback',
  setNetworkAutoReset: 'networkAutoReset',
};

/* IPv6: otomatik mod açıkken iki anahtar ağdan gelen kararı gösterir ve elle
 * değiştirilemez. Kapalıyken kullanıcı kendisi seçer. */
function renderIpv6State() {
  const el = $('#ipv6State');
  if (!el) return;
  if (!state.ipv6Auto) { el.textContent = t('ipv6_state_manual'); return; }
  if (!state.ipv6) { el.textContent = t('ipv6_state_checking'); return; }
  el.textContent = state.ipv6.supported ? t('ipv6_state_on') : t('ipv6_state_off');
}

function syncIpv6Auto(auto) {
  state.ipv6Auto = auto !== false;
  for (const id of ['#setPreferIpv6', '#setIpv4Only']) {
    const el = $(id);
    if (el) el.disabled = state.ipv6Auto;
  }
  renderIpv6State();
}

function lineToList(v) {
  return String(v || '').split(/\r?\n/).map((s) => s.trim().toLowerCase()).filter(Boolean);
}

const ACCENTS = ['mavi', 'mor', 'pembe', 'turuncu', 'amber', 'yesil', 'turkuaz', 'indigo', 'kirmizi', 'lime'];

/* Vurgu rengi: <html data-accent="..."> seçicisi palet değişkenlerini devreye sokar. */
function applyAccent(name) {
  const key = ACCENTS.includes(name) ? name : 'mavi';
  document.documentElement.dataset.accent = key;
  document.querySelectorAll('.accent-dot').forEach((dot) => {
    dot.setAttribute('aria-checked', String(dot.dataset.accent === key));
  });
}

/* ---------- açılır seçiciler (tema + dil) ----------
 * Değer gizli <select>'te durur (ayar kaydı aynı kalır); yüzeyi kendi
 * düğmemiz ve listemiz çizer. Tema listesinde her seçeneğin üç tonlu küçük
 * önizlemesi var; dil listesi yalnız adları gösterir. */
const THEMES = ['koyu', 'oled', 'siyah', 'gece', 'grafit', 'buz', 'orman', 'lavanta', 'kahve'];
const THEME_PREVIEW = {
  koyu: ['#0b0f17', '#1c2438', '#a3afc4'],
  oled: ['#000000', '#0a0d14', '#8b97ad'],
  siyah: ['#000000', '#19191d', '#a9a9b2'],
  gece: ['#060a17', '#182241', '#a3aecb'],
  grafit: ['#141519', '#282c34', '#a7abb5'],
  buz: ['#08131f', '#15293c', '#a6bcd3'],
  orman: ['#08120d', '#11241b', '#a5c5b4'],
  lavanta: ['#0b0815', '#191431', '#b4aacd'],
  kahve: ['#110c09', '#201814', '#c0af9d'],
};
const TICK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5 13 4 4L19 7"/></svg>';

const pickers = { theme: null, lang: null, strategy: null, dns: null, route: null, ext: null };

function swatchEl(key) {
  const wrap = document.createElement('span');
  wrap.className = 'picker-swatch';
  wrap.setAttribute('aria-hidden', 'true');
  for (const c of THEME_PREVIEW[key] || THEME_PREVIEW.koyu) {
    const i = document.createElement('i');
    i.style.background = c;
    wrap.appendChild(i);
  }
  return wrap;
}

/* Ortak seçici: düğme + liste + gizli <select>. Liste her açılışta yeniden
 * kurulur, böylece dil değişince etiketler tazelenir. */
function makePicker(cfg) {
  const root = $(cfg.root);
  const btn = $(cfg.btn);
  const menu = $(cfg.menu);
  const sel = $(cfg.select);
  if (!root || !btn || !menu || !sel) return null;
  const label = cfg.label ? $(cfg.label) : null;
  const swatch = cfg.swatch ? $(cfg.swatch) : null;

  function sync() {
    const opt = sel.options[sel.selectedIndex] || sel.options[0] || null;
    if (label) label.textContent = opt ? opt.textContent : '—';
    if (btn) btn.disabled = !!sel.disabled;
    if (swatch && cfg.preview) {
      const shades = cfg.preview[sel.value] || cfg.preview.koyu;
      swatch.querySelectorAll('i').forEach((el, i) => { el.style.background = shades[i] || shades[0]; });
    }
    menu.querySelectorAll('.picker-option').forEach((o) => {
      o.setAttribute('aria-selected', String(o.dataset.value === sel.value));
    });
  }

  function build() {
    menu.innerHTML = '';
    for (const opt of sel.options) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'picker-option';
      item.dataset.value = opt.value;
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', String(opt.value === sel.value));
      if (cfg.preview) item.appendChild(swatchEl(opt.value));
      const text = document.createElement('span');
      text.textContent = opt.textContent;
      item.appendChild(text);
      const tick = document.createElement('span');
      tick.className = 'tick';
      tick.innerHTML = TICK_SVG;
      item.appendChild(tick);
      menu.appendChild(item);
    }
  }

  /* Açılışta liste kayarak belirir; kapanışta önce kısa çıkış animasyonu
   * oynar, sonra gizlenir (menü yeniden kurulduğunda sıçrama olmasın). */
  let closeTimer = 0;
  function setOpen(open) {
    clearTimeout(closeTimer);
    if (open) {
      if (btn.disabled || !sel.options.length) return;
      build();
      menu.classList.remove('closing');
      menu.classList.remove('hidden');
      root.dataset.open = 'true';
      btn.setAttribute('aria-expanded', 'true');
      /* Kaydırılabilir panelde alta yer kalmadıysa liste düğmenin üstüne açılır. */
      menu.classList.remove('up');
      const box = menu.getBoundingClientRect();
      const scroller = menu.closest('.screen');
      const bottom = scroller ? scroller.getBoundingClientRect().bottom : window.innerHeight;
      menu.classList.toggle('up', box.bottom > bottom - 6);
      const cur = menu.querySelector('.picker-option[aria-selected="true"]') || menu.querySelector('.picker-option');
      if (cur) cur.focus();
    } else {
      if (root.dataset.open !== 'true') return;
      root.dataset.open = 'false';
      btn.setAttribute('aria-expanded', 'false');
      menu.classList.add('closing');
      closeTimer = setTimeout(() => {
        menu.classList.remove('closing');
        menu.classList.add('hidden');
        menu.classList.remove('up');
      }, 140);
    }
  }

  function choose(value) {
    if (sel.value !== value) {
      sel.value = value;
      sel.dispatchEvent(new Event('change'));
    }
    sync();
    setOpen(false);
    btn.focus();
  }

  btn.addEventListener('click', () => setOpen(root.dataset.open !== 'true'));
  menu.addEventListener('click', (e) => {
    const item = e.target.closest('.picker-option');
    if (item) choose(item.dataset.value);
  });
  menu.addEventListener('keydown', (e) => {
    const items = [...menu.querySelectorAll('.picker-option')];
    const i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = e.key === 'ArrowDown' ? (i + 1) % items.length : (i <= 0 ? items.length - 1 : i - 1);
      items[next].focus();
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      items[e.key === 'Home' ? 0 : items.length - 1].focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      btn.focus();
    }
  });
  document.addEventListener('click', (e) => {
    if (root.dataset.open === 'true' && !root.contains(e.target)) setOpen(false);
  });
  return { sync, setOpen, choose, root, menu, btn, select: sel };
}

function initPickers() {
  pickers.theme = makePicker({
    root: '#themeSelect', btn: '#themeBtn', menu: '#themeMenu', select: '#setDarkTheme',
    label: '#themeBtnLabel', swatch: '#themeSwatch', preview: THEME_PREVIEW,
  });
  pickers.lang = makePicker({
    root: '#langSelect', btn: '#langBtn', menu: '#langMenu', select: '#setLanguage', label: '#langBtnLabel',
  });
  pickers.strategy = makePicker({
    root: '#strategySelect', btn: '#strategyBtn', menu: '#strategyMenu', select: '#setStrategy', label: '#strategyBtnLabel',
  });
  pickers.dns = makePicker({
    root: '#dnsSelect', btn: '#dnsBtn', menu: '#dnsMenu', select: '#setDnsServer', label: '#dnsBtnLabel',
  });
  pickers.route = makePicker({
    root: '#routeSelect', btn: '#routeBtn', menu: '#routeMenu', select: '#setRouteMode', label: '#routeBtnLabel',
  });
  pickers.ext = makePicker({
    root: '#extBrowserPicker', btn: '#extBrowserBtn', menu: '#extBrowserMenu', select: '#adblockExtBrowser',
    label: '#extBrowserBtnLabel',
  });
  syncAllPickers();
}

/* Düğme yüzeyleri gizli <select>'lerden beslenir; değer ya da dil değişince
 * hepsi birlikte tazelenir. */
function syncAllPickers() {
  for (const key of Object.keys(pickers)) {
    const p = pickers[key];
    if (p) p.sync();
  }
}

function applyTheme(name) {
  const key = THEMES.includes(name) ? name : 'koyu';
  document.documentElement.dataset.theme = key;
  const sel = $('#setDarkTheme');
  if (sel && sel.value !== key) sel.value = key;
  if (pickers.theme) pickers.theme.sync();
}

function syncThemeButton() { if (pickers.theme) pickers.theme.sync(); }
function syncLangButton() { if (pickers.lang) pickers.lang.sync(); }

async function loadSettings() {
  if (!api) return;
  try {
    const s = await api.getAllSettings();
    for (const [id, key] of Object.entries(BOOL_SET)) { const el = $(`#${id}`); if (el) el.checked = !!s[key]; }
    $('#setLanguage').value = s.language || 'tr';
    I18N.setLanguage(s.language || 'tr');
    syncLangButton();
    applyTheme(s.darkTheme);
    applyAccent(s.accent);
    $('#setStrategy').value = s.strategy || 'auto';
    $('#setCustomStrategy').value = s.customStrategy || '';
    $('#customStrategyRow').classList.toggle('hidden', s.strategy !== 'custom');
    $('#setDnsServer').value = s.dnsServer || 'auto';
    $('#setCustomDns').value = s.customDns || '';
    $('#customDnsRow').classList.toggle('hidden', s.dnsServer !== 'custom');
    $('#setRouteMode').value = s.routeMode || 'all';
    $('#setSiteList').value = (s.siteList || []).join('\n');
    $('#siteListRow').classList.toggle('hidden', (s.routeMode || 'all') !== 'listed');
    syncAllPickers();
    $('#setExceptions').value = (s.exceptions || []).join('\n');
    $('#setAdBlockAllow').value = (s.adBlockAllow || []).join('\n');
    $('#adBlockAllowRow').classList.toggle('hidden', s.adBlock === false);
    $('#setAdvancedMode').checked = !!s.advancedMode;
    $('#setAdvancedAutoStart').checked = !!s.advancedAutoStart;
    $('#setAdvancedApps').checked = !!s.advancedMode;
    $('#setAdvancedFakeTtl').value = s.advancedFakeTtl || 4;
    $('#setDiscordMode').checked = !!s.discordMode;
    $('#setStoreApps').checked = !!s.storeAppsMode;
    $('#setTorBridges').value = (s.torBridges || []).join('\n');
    $('#torBridgesRow').classList.toggle('hidden', s.torFallback === false);
    $('#setHotspotMode').checked = !!s.hotspotMode;
    syncIpv6Auto(s.ipv6Auto !== false);
    await showReleaseNotes();
  } catch (e) {
    toast(t('toast_settings_load_error'), 'error');
  }
}

async function saveSetting(key, value, silent = false) {
  if (!api) return { ok: false };
  try {
    const r = await api.setSetting(key, value);
    if (r && r.ok === false) { toast(r.message || t('toast_setting_save_error'), 'error'); return r; }
    return r || { ok: true };
  } catch (e) {
    toast((e && e.message) || t('toast_setting_save_error'), 'error');
    return { ok: false, message: (e && e.message) || String(e) };
  }
}

function initSettings() {
  for (const [id, key] of Object.entries(BOOL_SET)) {
    const el = $(`#${id}`);
    if (el) el.addEventListener('change', () => saveSetting(key, el.checked));
  }
  // Dil seçici
  const langSel = $('#setLanguage');
  I18N.LANGS.forEach((l) => {
    const o = document.createElement('option');
    o.value = l.id;
    o.textContent = l.name;
    langSel.appendChild(o);
  });
  langSel.addEventListener('change', async (e) => {
    const lang = I18N.setLanguage(e.target.value);
    renderIpv6State();
    renderCommunity(state.community);
    syncAllPickers();
    await saveSetting('language', lang);
  });
  initPickers();
  $('#setDarkTheme').addEventListener('change', (e) => {
    applyTheme(e.target.value);
    saveSetting('darkTheme', e.target.value, true);
  });
  $('#accentPicker').addEventListener('click', (e) => {
    const dot = e.target.closest('.accent-dot');
    if (!dot) return;
    applyAccent(dot.dataset.accent);
    saveSetting('accent', dot.dataset.accent, true);
  });
  $('#setStrategy').addEventListener('change', (e) => {
    $('#customStrategyRow').classList.toggle('hidden', e.target.value !== 'custom');
    saveSetting('strategy', e.target.value, true);
  });
  $('#setCustomStrategy').addEventListener('change', (e) => saveSetting('customStrategy', e.target.value.trim()));
  $('#setDnsServer').addEventListener('change', (e) => {
    $('#customDnsRow').classList.toggle('hidden', e.target.value !== 'custom');
    saveSetting('dnsServer', e.target.value, true);
  });
  $('#setCustomDns').addEventListener('change', (e) => saveSetting('customDns', e.target.value.trim()));
  $('#setRouteMode').addEventListener('change', (e) => {
    $('#siteListRow').classList.toggle('hidden', e.target.value !== 'listed');
    saveSetting('routeMode', e.target.value, true);
  });
  $('#setSiteList').addEventListener('change', (e) => saveSetting('siteList', lineToList(e.target.value), true));
  $('#setExceptions').addEventListener('change', (e) => saveSetting('exceptions', lineToList(e.target.value), true));
  $('#setAdBlockAllow').addEventListener('change', (e) => saveSetting('adBlockAllow', lineToList(e.target.value), true));
  const adBlockSwitch = $('#setAdBlock');
  if (adBlockSwitch) {
    adBlockSwitch.addEventListener('change', () => {
      $('#adBlockAllowRow').classList.toggle('hidden', !adBlockSwitch.checked);
    });
  }
  const torSwitch = $('#setTorFallback');
  if (torSwitch) {
    torSwitch.addEventListener('change', () => {
      $('#torBridgesRow').classList.toggle('hidden', !torSwitch.checked);
      setTimeout(refreshTor, 1200);
    });
  }
  $('#setTorBridges').addEventListener('change', (e) => saveSetting('torBridges',
    String(e.target.value || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean), true));
  const extBrowser = $('#adblockExtBrowser');
  const extInstallBtn = $('#adblockExtInstall');
  const extPathEl = $('#adblockExtPath');
  const showExtPath = (dir) => {
    if (!extPathEl) return;
    extPathEl.textContent = dir || '';
    extPathEl.classList.toggle('hidden', !dir);
  };
  if (extBrowser && extInstallBtn && api && api.adblockExtensionInfo) {
    api.adblockExtensionInfo().then((r) => {
      if (!r || !r.ok) return;
      showExtPath(r.dir);
      const list = r.browsers || [];
      extBrowser.innerHTML = '';
      for (const b of list) {
        const opt = document.createElement('option');
        opt.value = b.id;
        opt.textContent = b.name;
        extBrowser.appendChild(opt);
      }
      if (!list.length) {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = t('adblock_ext_none');
        extBrowser.appendChild(opt);
        extBrowser.disabled = true;
        extInstallBtn.disabled = true;
      } else if (r.defaultId && list.some((b) => b.id === r.defaultId)) {
        extBrowser.value = r.defaultId;
      }
      if (pickers.ext) pickers.ext.sync();
    }).catch(() => {});
  }
  if (extInstallBtn) {
    extInstallBtn.addEventListener('click', async () => {
      if (!api || !api.adblockExtensionInstall) return toast(t('bridge_missing'), 'error');
      extInstallBtn.disabled = true;
      try {
        const r = await api.adblockExtensionInstall(extBrowser ? extBrowser.value : '');
        if (r && r.ok) {
          showExtPath(r.dir);
          toast(t(r.opened ? 'toast_adblock_ext_install' : 'toast_adblock_ext_no_browser'), r.opened ? 'ok' : 'warn', 9000);
        } else {
          toast((r && r.message) || t('toast_action_failed'), 'error', 7000);
        }
      } catch (e) {
        toast((e && e.message) || t('toast_action_failed'), 'error', 7000);
      } finally {
        extInstallBtn.disabled = !!(extBrowser && extBrowser.disabled);
      }
    });
  }
  const adblockExtBtn = $('#adblockExtBtn');
  if (adblockExtBtn) {
    adblockExtBtn.addEventListener('click', async () => {
      if (!api || !api.adblockExtensionFolder) return toast(t('bridge_missing'), 'error');
      try {
        const r = await api.adblockExtensionFolder();
        if (r && r.ok) { showExtPath(r.path); toast(t('toast_adblock_ext_opened'), 'ok', 6500); }
        else toast((r && r.message) || t('toast_action_failed'), 'error', 6000);
      } catch (e) { toast((e && e.message) || t('toast_action_failed'), 'error', 6000); }
    });
  }
  $('#setAdvancedFakeTtl').addEventListener('change', (e) => saveSetting('advancedFakeTtl', Number(e.target.value) || 4, true));

  $('#setIpv6Auto').addEventListener('change', (e) => {
    syncIpv6Auto(e.target.checked);
    if (e.target.checked) state.ipv6 = null; // yeni ölçüm gelene kadar "denetleniyor"
    renderIpv6State();
  });

  $('#setDiscordMode').addEventListener('change', async (e) => {
    if (!api) return;
    const want = e.target.checked;
    e.target.disabled = true;
    try {
      const r = await api.discordSet(want);
      if (r && r.ok === false) { e.target.checked = !want; toast(r.message || t('toast_setting_save_error'), 'error', 6000); }
      else toast(want ? t('toast_discord_on') : t('toast_discord_off'), 'ok', 4500);
    } finally { e.target.disabled = false; }
  });
  $('#setStoreApps').addEventListener('change', async (e) => {
    if (!api) return;
    const want = e.target.checked;
    e.target.disabled = true;
    try {
      const r = await api.loopbackSet(want);
      if (r && r.ok === false) {
        e.target.checked = !want;
        /* Sebep Windows'tan geldiği için ham metin kısaltılıp sonuna eklenir;
         * "yönetici izni gerekiyor olabilir" gibi tahmin gösterilmez. */
        const why = r.error ? ` (${String(r.error).slice(0, 120)})` : '';
        toast(t('store_err_failed') + why, 'error', 9000);
      } else toast(want ? t('toast_store_on', { count: (r && r.count) || 0 }) : t('toast_store_off'), 'ok', 4500);
    } finally { e.target.disabled = false; }
  });
  $('#setAdvancedApps').addEventListener('change', async (e) => {
    if (!api) return;
    const want = e.target.checked;
    e.target.disabled = true;
    try {
      const r = await api.setSetting('advancedMode', want);
      if (r && r.ok === false) { e.target.checked = !want; const ap = $('#setAdvancedMode'); if (ap) ap.checked = !want; toast(r.message || t('toast_start_failed'), 'error', 6000); }
      else {
        const ap = $('#setAdvancedMode'); if (ap) ap.checked = want;
        toast(want ? t('toast_advanced_on') : t('toast_advanced_off'), 'ok');
      }
    } finally { e.target.disabled = false; }
  });

  // Hotspot modu kayıt defterine yazar: başarısız olursa (yönetici izni yok)
  // ana süreç {ok:false} döner; düğme eski durumuna alınır.
  $('#setHotspotMode').addEventListener('change', async (e) => {
    if (!api) return;
    const want = e.target.checked;
    e.target.disabled = true;
    try {
      const r = await saveSetting('hotspotMode', want);
      if (r && r.ok === false) {
        e.target.checked = !want;
        toast(r.message || t('toast_setting_save_error'), 'error', 8000);
      } else {
        toast(want ? t('toast_hotspot_on') : t('toast_hotspot_off'), 'ok', 5000);
      }
    } finally { e.target.disabled = false; }
  });

  // Gelişmiş mod düğmesi main süreçte açılır/kapanır
  $('#setAdvancedMode').addEventListener('change', async (e) => {
    if (!api) return;
    e.target.disabled = true;
    try {
      const r = await api.setSetting('advancedMode', e.target.checked);
      if (r && r.ok === false) { toast(r.message || t('toast_start_failed'), 'error', 6000); e.target.checked = false; const ap=$('#setAdvancedApps'); if(ap) ap.checked=false; }
      else { toast(e.target.checked ? t('toast_advanced_on') : t('toast_advanced_off'), 'ok'); const ap=$('#setAdvancedApps'); if(ap) ap.checked=e.target.checked; }
    } finally { e.target.disabled = false; }
  });

  $('#restartEngineBtn').addEventListener('click', async () => {
    const r = await api.restartEngine();
    toast(r && r.restarted ? t('toast_engine_restarted') : t('toast_engine_already_stopped'), r && r.ok === false ? 'error' : 'ok');
  });
  $('#reapplyProxyBtn').addEventListener('click', async () => {
    const r = await api.reapplyProxy();
    if (r && r.ok) toast(t('toast_proxy_reapplied'));
    else toast(r && r.message ? r.message : t('toast_start_first'), 'warn');
  });

  // Ağ onarımı
  const doRepair = async (btn) => {
    btn.disabled = true;
    try {
      const r = await api.repairApp();
      if (r && r.missing && r.missing.length) toast(t('toast_repair_missing', { files: r.missing.join(', ') }), 'warn', 6000);
      else toast(t('toast_repair_done'), 'ok');
    } catch (e) { toast(t('toast_repair_failed'), 'error'); }
    btn.disabled = false;
  };
  $('#repairBtn').addEventListener('click', (e) => doRepair(e.currentTarget));
  $('#appRepairBtn').addEventListener('click', (e) => doRepair(e.currentTarget));

  // Ayarları sıfırla
  $('#resetSettingsBtn').addEventListener('click', async () => {
    const ok = await confirmModal('toast_reset_confirm_title', 'toast_reset_confirm_text');
    if (ok) { await api.resetSettings(); }
  });

  // Yedekleme
  $('#exportBackupBtn').addEventListener('click', async () => {
    const r = await api.exportBackup();
    if (r && r.ok) toast(t('export_backup_done'));
  });
  $('#importBackupBtn').addEventListener('click', async () => {
    const ok = await confirmModal('toast_import_confirm_title', 'toast_import_confirm_text');
    if (ok) await api.importBackup();
  });

  // Gelişmiş mod kullanılabilirliği
  if (api) api.advancedAvailable().then((r) => {
    if (r && !r.available) {
      $('#setAdvancedMode').disabled = true;
      $('#advancedDesc').textContent = `${t('advanced_desc')} — ${r.reason || ''}`;
      $('#advancedDesc').style.color = 'var(--warn)';
    }
  }).catch(() => {});
}

/* ---------- tanılama / testler ---------- */
/* Gelişmiş mod kullanıcı ayarında açık mı? Probe yalnızca userspace motoru
 * dener; mod açıkken "Gelişmiş modu deneyin" demek yanıltıcı olur. */
function advancedModeOn() {
  const cb = $('#setAdvancedMode');
  return !!(cb && cb.checked);
}

/* Yapıştırılan adresten yalnızca çıplak alan adı bırakılır:
 * "https://Discord.com/kanal?x=1" -> "discord.com". Motor çıplak ad bekler. */
function normalizeHost(raw) {
  let s = String(raw || '').trim().toLowerCase();
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
  s = s.split(/[/?#]/)[0];
  s = s.replace(/:\d+$/, '');
  return s.replace(/\.+$/, '');
}

/* ".con"/".comm" gibi sık TLD yazım hatalarında nazik öneri. */
function typoSuggestion(host) {
  if (/\.con$/.test(host)) return host.slice(0, -3) + 'com';
  if (/\.comm$/.test(host)) return host.slice(0, -1);
  return '';
}

/* IPC hata sarmalayıcısı ("Error invoking remote method ...") kullanıcıya
 * gösterilmez; yalnızca alttaki gerçek mesaj kalır. */
function cleanErrorText(e) {
  return String((e && e.message) || e || '')
    .replace(/^Error invoking remote method '[^']*':\s*(Error:\s*)?/i, '')
    .trim();
}

async function runProbe(rawHost, resultEl, buttonId) {
  if (!api || !resultEl) return;
  const input = $('#probeHost');
  const host = normalizeHost(rawHost);
  if (!host) {
    resultEl.textContent = t('probe_enter_host');
    resultEl.className = 'probe-result bad';
    if (input) input.focus();
    return;
  }
  if (input && resultEl.id === 'probeResult') input.value = host;
  if (!state.status || !state.status.active) {
    resultEl.textContent = t('engine_off_probe');
    resultEl.className = 'probe-result bad';
    return;
  }
  if (resultEl.dataset.busy === '1') return;
  const btn = buttonId ? $(buttonId) : null;
  const setBusy = (on) => {
    resultEl.dataset.busy = on ? '1' : '0';
    if (btn) btn.disabled = on;
  };
  const fail = (key, extra) => {
    let text = t(key, { host, ...(extra || {}) });
    const suggest = typoSuggestion(host);
    if (suggest) text += ' ' + t('probe_typo_hint', { suggest });
    resultEl.textContent = text;
    resultEl.className = 'probe-result bad';
  };
  setBusy(true);
  resultEl.textContent = t('toast_probe_start', { host });
  resultEl.className = 'probe-result pending';
  /* Motorun gerçek bütçesi 25 sn; 10 sn sonra beklemenin uzadığını belli et. */
  const slowTimer = setTimeout(() => {
    if (resultEl.dataset.busy === '1') resultEl.textContent = t('probe_working', { host });
  }, 10000);
  try {
    const r = await api.probeHost(host);
    if (r && r.ok) {
      resultEl.textContent = t('probe_ok', { host, strategy: r.strategy || t('strategy_label_auto') });
      resultEl.className = 'probe-result ok';
    } else if (r && r.code === 'engine_off') {
      resultEl.textContent = t('engine_off_probe');
      resultEl.className = 'probe-result bad';
    } else if (r && r.code === 'invalid_host') {
      fail('probe_bad_host');
    } else if (r && r.code === 'probe_timeout') {
      fail('probe_timeout');
    } else if (r && r.dnsBlocked) {
      fail('probe_dns_blocked');
    } else if (r && r.system) {
      /* Store/güncelleme adresleri bilerek proxy dışında; "Gelişmiş modu
       * deneyin" demek yanlış olurdu. */
      fail('probe_system_fail');
    } else {
      fail(advancedModeOn() ? 'probe_failed_advanced_on' : 'probe_failed');
    }
  } catch (e) {
    fail('probe_error', { message: cleanErrorText(e) });
  } finally {
    clearTimeout(slowTimer);
    setBusy(false);
  }
}

function initDiag() {
  const hostEl = $('#probeHost');
  const runBtn = $('#probeRunBtn');
  runBtn.addEventListener('click', () => runProbe(hostEl.value, $('#probeResult'), '#probeRunBtn'));
  $('#quickProbeBtn').addEventListener('click', () => runProbe('www.youtube.com', $('#quickProbeResult'), '#quickProbeBtn'));
  $$('.probe-quick').forEach((b) => b.addEventListener('click', async () => {
    const host = b.dataset.host;
    if (!state.status || !state.status.active) return toast(t('toast_start_first'), 'warn');
    b.disabled = true;
    try {
      const r = await api.probeHost(host);
      const failKey = advancedModeOn() ? 'toast_probe_failed_advanced_on' : 'toast_probe_failed';
      if (r && r.ok) toast(t('toast_probe_ok', { host, strategy: r.strategy || t('strategy_label_auto') }), 'ok', 5000);
      else if (r && r.code === 'probe_timeout') toast(t('toast_probe_timeout', { host }), 'warn', 6000);
      else if (r && r.code === 'engine_off') toast(t('engine_off_probe'), 'warn');
      else if (r && r.code === 'invalid_host') toast(t('probe_bad_host', { host }), 'warn', 6000);
      else if (r && r.system) toast(t('probe_system_fail', { host }), 'warn', 8000);
      else toast(t(failKey, { host }), 'warn', 5000);
    } catch (e) { toast(t('probe_error', { message: cleanErrorText(e) }), 'error'); }
    b.disabled = false;
  }));
  hostEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !runBtn.disabled) {
      e.preventDefault();
      runProbe(hostEl.value, $('#probeResult'), '#probeRunBtn');
    }
  });
}

/* ---------- günlükler ----------
 * Her satır seviye şeridi + hizalı saat + mesaj olarak çizilir; mesajın
 * başındaki alan adı kalın, sondaki "(teknik: …)" küçük bir etiket olur.
 * Aynı satır kısa süre içinde tekrarlanırsa tek satırda ×N rozetiyle
 * toplanır. Liste her olayda baştan kurulmaz: kare başına en çok bir kez,
 * yalnızca son 600 satır çizilir; kullanıcı yukarı kaydırıp okurken ekran
 * aşağı atlamaz, yerine "N yeni satır" düğmesi çıkar. */
const LOG_RENDER_LIMIT = 600;
const LOG_GROUP_MS = 10000;
const LOG_HOST_RE = /^([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,})(?=\s|$)/i;
const LOG_TECH_RE = /\((?:teknik|technique):\s*([^)]+)\)\s*$/i;

let logRenderQueued = false;
let logLastRendered = 0;
let logFollow = true;

function logTimeMs(stamp) {
  const v = Date.parse(String(stamp || '').replace(' ', 'T'));
  return Number.isFinite(v) ? v : null;
}

/* Saat sütunu yerel saati gösterir. Kayıtlar ISO (UTC) tutulur; doğrudan
 * dilimlemek Türkiye'de 3 saat geride bir saat yazıyordu. */
function logClock(stamp) {
  const ms = logTimeMs(stamp);
  if (ms == null) return String(stamp || '').slice(11, 19);
  const d = new Date(ms);
  const p2 = (n) => String(n).padStart(2, '0');
  return `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
}

function groupLogs(rows) {
  const out = [];
  for (const l of rows) {
    const ts = logTimeMs(l.t);
    const prev = out[out.length - 1];
    const same = prev && prev.level === l.level && prev.msg === l.msg;
    if (same && (ts == null || prev.ts == null || ts - prev.ts <= LOG_GROUP_MS)) {
      prev.count += 1;
      if (ts != null) prev.ts = ts;
      continue;
    }
    out.push({ level: l.level, msg: l.msg, t: l.t, ts, count: 1 });
  }
  return out;
}

/* Mesajı metin düğümleriyle kurar (innerHTML yok): alan adı kalın, teknik
 * adı ayrı bir etiket. Tanınmayan biçim olduğu gibi yazılır. */
function buildLogMessage(msg) {
  const span = document.createElement('span');
  span.className = 'log-msg';
  const raw = String(msg || '');
  const tech = raw.match(LOG_TECH_RE);
  const rest = tech ? raw.slice(0, tech.index).trimEnd() : raw;
  const host = rest.match(LOG_HOST_RE);
  if (host) {
    const b = document.createElement('b');
    b.className = 'log-host';
    b.textContent = host[1];
    span.appendChild(b);
    if (rest.length > host[1].length) span.appendChild(document.createTextNode(rest.slice(host[1].length)));
  } else if (rest) {
    span.appendChild(document.createTextNode(rest));
  }
  if (tech) {
    const pill = document.createElement('span');
    pill.className = 'log-pill';
    pill.textContent = tech[1].trim();
    span.appendChild(pill);
  }
  return span;
}

function buildLogRow(g) {
  const row = document.createElement('div');
  row.className = `log-row ${g.level}`;
  const time = document.createElement('span');
  time.className = 'log-time';
  time.textContent = logClock(g.t);
  const dot = document.createElement('span');
  dot.className = 'log-dot';
  dot.setAttribute('aria-hidden', 'true');
  row.append(time, dot, buildLogMessage(g.msg));
  if (g.count > 1) {
    const badge = document.createElement('span');
    badge.className = 'log-repeat';
    badge.textContent = `×${g.count}`;
    row.appendChild(badge);
  }
  return row;
}

function renderLogs() {
  const view = $('#logView');
  if (!view) return;
  const q = state.logSearch.toLowerCase();
  const rows = state.logs.filter((l) => (!state.logFilter || l.level === state.logFilter) && (!q || l.msg.toLowerCase().includes(q)));
  const groups = groupLogs(rows).slice(-LOG_RENDER_LIMIT);
  const frag = document.createDocumentFragment();
  for (const g of groups) frag.appendChild(buildLogRow(g));
  const unseen = Math.max(0, rows.length - logLastRendered);
  view.replaceChildren(frag);
  const empty = $('#logEmpty');
  if (empty) empty.classList.toggle('hidden', groups.length > 0);
  if (q) view.scrollTop = 0;
  else if (logFollow) view.scrollTop = view.scrollHeight;
  const jump = $('#logJump');
  if (jump) {
    const show = !q && !logFollow && unseen > 0 && logLastRendered > 0;
    jump.classList.toggle('hidden', !show);
    if (show) jump.textContent = t('logs_jump_new', { n: unseen });
  }
  $('#logCount').textContent = String(rows.length);
  logLastRendered = rows.length;
}

function scheduleRenderLogs() {
  if (logRenderQueued) return;
  logRenderQueued = true;
  requestAnimationFrame(() => { logRenderQueued = false; renderLogs(); });
}

function initLogs() {
  const view = $('#logView');
  if (view) {
    view.addEventListener('scroll', () => {
      logFollow = view.scrollHeight - view.scrollTop - view.clientHeight < 48;
      if (logFollow) $('#logJump')?.classList.add('hidden');
    }, { passive: true });
  }
  $('#logJump')?.addEventListener('click', () => {
    logFollow = true;
    view.scrollTop = view.scrollHeight;
    $('#logJump').classList.add('hidden');
  });
  $$('.chip-btn[data-filter]').forEach((b) => b.addEventListener('click', () => {
    state.logFilter = b.dataset.filter;
    $$('.chip-btn[data-filter]').forEach((x) => x.setAttribute('aria-pressed', x === b ? 'true' : 'false'));
    logFollow = true;
    renderLogs();
  }));
  $('#logSearch').addEventListener('input', (e) => { state.logSearch = e.target.value; logFollow = true; renderLogs(); });
  $('#copyLogsBtn').addEventListener('click', async () => { await api.copyLogs(); toast(t('logs_copied')); });
  $('#clearLogsBtn').addEventListener('click', async () => {
    await api.clearLogs();
    state.logs = [];
    logLastRendered = 0;
    logFollow = true;
    renderLogs();
    toast(t('logs_cleared'));
  });
  const saveFn = async () => { const r = await api.saveLogs(); if (r && r.ok) toast(t('logs_saved')); };
  $('#saveLogsBtn').addEventListener('click', saveFn);
  $('#saveLogsBtn2').addEventListener('click', saveFn);

  if (api) {
    api.getLogs().then((list) => { state.logs = list || []; logFollow = true; renderLogs(); }).catch(() => {});
    api.onNewLog((line) => {
      state.logs.push(line);
      if (state.logs.length > 3000) state.logs.splice(0, state.logs.length - 3000);
      scheduleRenderLogs();
    });
  }
}

/* ---------- güncelleme ---------- */
function initUpdate() {
  const lines = () => [$('#updateStateLine'), $('#aboutUpdateState')].filter(Boolean);
  const buttons = () => [$('#checkUpdateBtn'), $('#aboutUpdateBtn')].filter(Boolean);
  const check = async () => {
    if (!api) return;
    for (const el of lines()) el.textContent = t('update_state_checking');
    for (const b of buttons()) b.disabled = true;
    try {
      const st = await api.checkForUpdates();
      renderUpdate(st);
      // Elle denetimde her sonuç görünür olsun ("hiçbir şey olmadı" kalmasın).
      if (st && ['not-available', 'available', 'error', 'unsupported'].includes(st.status)) {
        toast(updateStateText(st), st.status === 'error' ? 'error' : 'ok');
      }
    } catch (e) {
      const msg = (e && e.message) || t('update_state_error');
      for (const el of lines()) el.textContent = msg;
      toast(msg, 'error');
    } finally {
      for (const b of buttons()) b.disabled = false;
    }
  };
  const download = () => api && api.downloadUpdate().then(renderUpdate).catch((e) => toast((e && e.message) || t('toast_update_download_fail'), 'error'));
  const install = () => api && api.installUpdate().catch(() => {});
  $('#checkUpdateBtn').addEventListener('click', check);
  $('#aboutUpdateBtn').addEventListener('click', check);
  $('#downloadUpdateBtn').addEventListener('click', download);
  $('#aboutDownloadBtn').addEventListener('click', download);
  $('#installUpdateBtn').addEventListener('click', install);
  $('#aboutInstallBtn').addEventListener('click', install);
  $('#updateBannerInstall').addEventListener('click', install);
  if (api) { api.onUpdateState(renderUpdate); api.getUpdateState().then(renderUpdate).catch(() => {}); }
}

function renderUpdate(st) {
  state.updateState = st || state.updateState;
  const s = state.updateState;
  if (!s) return;
  $('#updateStateLine').textContent = updateStateText(s);
  const aboutLine = $('#aboutUpdateState');
  if (aboutLine) aboutLine.textContent = updateStateText(s);
  $('#currentVersion').textContent = s.current || '—';
  $('#aboutVersion').textContent = s.current || '—';
  $('#updateProgress').classList.toggle('hidden', s.status !== 'downloading');
  if (s.status === 'downloading') $('#updateProgressBar').style.width = `${s.progress || 0}%`;
  const aboutProgress = $('#aboutUpdateProgress');
  if (aboutProgress) aboutProgress.classList.toggle('hidden', s.status !== 'downloading');
  if (s.status === 'downloading') { const b = $('#aboutUpdateBar'); if (b) b.style.width = `${s.progress || 0}%`; }
  $('#downloadUpdateBtn').classList.toggle('hidden', s.status !== 'available');
  $('#installUpdateBtn').classList.toggle('hidden', s.status !== 'downloaded');
  const aboutDownload = $('#aboutDownloadBtn');
  if (aboutDownload) aboutDownload.classList.toggle('hidden', s.status !== 'available');
  const aboutInstall = $('#aboutInstallBtn');
  if (aboutInstall) aboutInstall.classList.toggle('hidden', s.status !== 'downloaded');
  renderUpdateBanner(s);
}

/* Yeni sürüm bulununca ekranın üstünde görünen şerit. İndirme kendiliğinden
 * başlar; indirme bitince "Kur ve yeniden başlat" düğmesi çıkar. */
function renderUpdateBanner(s) {
  const banner = $('#updateBanner');
  if (!banner) return;
  const show = s.status === 'available' || s.status === 'downloading' || s.status === 'downloaded';
  banner.classList.toggle('hidden', !show);
  if (!show) return;
  const ver = s.available ? `v${s.available}` : '';
  const title = $('#updateBannerTitle');
  const desc = $('#updateBannerDesc');
  const install = $('#updateBannerInstall');
  if (s.status === 'downloading') {
    title.textContent = t('update_state_downloading', { percent: s.progress || 0 }) + speedText(s.speed);
  } else if (s.status === 'downloaded') {
    title.textContent = `${t('update_state_downloaded')} ${ver}`.trim();
  } else {
    title.textContent = `${t('update_state_available')}${ver ? `: ${ver}` : ''}`;
    desc.textContent = t('update_banner_auto_download');
  }
  if (s.status === 'downloaded') desc.textContent = t('update_banner_ready');
  const progress = $('#updateBannerProgress');
  progress.classList.toggle('hidden', s.status !== 'downloading');
  if (s.status === 'downloading') $('#updateBannerBar').style.width = `${s.progress || 0}%`;
  install.classList.toggle('hidden', s.status !== 'downloaded');
}

/* ---------- hakkında ---------- */
const LICENSE_TEXT = `MoDPI (MIT Lisansı)
Copyright (c) 2026 Motion

Bu yazılım "olduğu gibi" sunulur; hiçbir garanti verilmez.

MoDPI'nin motoru açık kaynak bir projeye dayanır; telif bildirimleri
korunmuştur. Ayrıntılı atıf için uygulamada yer alan LICENSE ve
NOTICE.md dosyalarına bakınız.

Üçüncü taraf bileşenler (tümü açık kaynak):
  • Electron — MIT (https://github.com/electron/electron)
  • electron-builder — MIT (https://github.com/electron-userland/electron-builder)
  • electron-updater — MIT, electron-builder'ın parçası
  • electron-store — MIT
  • WinDivert 2.2 — LGPL (https://reqrypt.org/windivert.html)
    (yalnızca "Gelişmiş mod" sürücüsü olarak; kaynak ayrı dağıtılır)

MoDPI hiçbir kullanıcı verisi toplamaz.`;

function initAbout() {
  $('#licenseText').textContent = LICENSE_TEXT;
  $('#aboutGithubBtn').addEventListener('click', () => api && api.openExternal('https://github.com/MotionStudioTr/MoDPI'));
  /* Doğrulama: sayıların kaynağı olan sürümler sayfası açılır (her dosyanın
   * indirme sayısı orada görünür). */
  const verify = $('#communityVerify');
  if (verify) verify.addEventListener('click', () => api && api.openExternal('https://github.com/MotionStudioTr/MoDPI/releases'));
  // Önce önbellekteki sayılar, sonra (gerekliyse) ağdan tazeleme
  if (api && api.communityStats) api.communityStats().then((s) => { if (s) renderCommunity(s); }).catch(() => {});
  refreshCommunity(false);
}

/* ---------- sürüm notları ----------
 * Ekran kullanıcı kapatana kadar açık kalır (kendiliğinden kapanma yok);
 * kapatma ×, Tamam, Esc ya da boşluğa tıklama ile yapılır. */
let releaseNotesHideTimer = null;

/* Kapanış da yumuşak: önce görünürlüğü alır, 200 ms sonra gizler (tek zamanlayıcı,
 * kare başına JS yok — geçişi CSS yapıyor). */
function closeReleaseNotes() {
  const modal = $('#releaseNotesModal');
  if (!modal || modal.classList.contains('hidden')) return;
  // Odak modalın içinde kalırsa gizlenen düğmeye kilitli kalabilir; önce bırak.
  const focused = document.activeElement;
  if (focused && modal.contains(focused)) focused.blur();
  modal.classList.remove('open');
  if (releaseNotesHideTimer) clearTimeout(releaseNotesHideTimer);
  releaseNotesHideTimer = setTimeout(() => {
    releaseNotesHideTimer = null;
    modal.classList.add('hidden');
  }, 200);
}

function openReleaseNotesModal() {
  const modal = $('#releaseNotesModal');
  if (!modal) return;
  if (releaseNotesHideTimer) { clearTimeout(releaseNotesHideTimer); releaseNotesHideTimer = null; }
  modal.classList.remove('hidden');
  void modal.offsetWidth; // geçişin başlaması için bir yerleşim turu
  modal.classList.add('open');
}

async function showReleaseNotes() {
  if (!api || !api.getReleaseNotes) return;
  let r = null;
  try { r = await api.getReleaseNotes(); } catch { return; }
  if (!r || !Array.isArray(r.items) || !r.items.length) return;
  const list = $('#releaseNotesList');
  const modal = $('#releaseNotesModal');
  if (!list || !modal) return;
  list.innerHTML = '';
  for (const item of r.items) {
    const li = document.createElement('li');
    li.textContent = String(item);
    list.appendChild(li);
  }
  const version = $('#releaseNotesVersion');
  if (version) version.textContent = r.version ? `v${r.version}` : '';
  openReleaseNotesModal();
  const ok = $('#releaseNotesOk');
  if (ok) ok.focus();
}

function initReleaseNotes() {
  $('#releaseNotesClose')?.addEventListener('click', closeReleaseNotes);
  $('#releaseNotesOk')?.addEventListener('click', closeReleaseNotes);
  $('#releaseNotesModal')?.addEventListener('click', (e) => {
    if (e.target && e.target.id === 'releaseNotesModal') closeReleaseNotes();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const modal = $('#releaseNotesModal');
    if (modal && !modal.classList.contains('hidden')) closeReleaseNotes();
  });
}

/* ---------- başlat ---------- */
function init() {
  I18N.applyToDom(document);
  initNav();
  initTitlebar();
  initPower();
  initSettings();
  initDiag();
  initLogs();
  initUpdate();
  initAbout();
  initReleaseNotes();
  loadSettings();

  $('#aboutVersion').textContent = '—';
  $('#currentVersion').textContent = '—';
  if (api) {
    api.getDPIStatus().then(renderStatus).catch(() => {});
    api.onDPIStatusChanged(renderStatus);
    refreshTor();
    refreshFallback();
    api.onFallbackInfo((info) => renderFallback(info));
    refreshAdvanced();
    /* Ağ değişti (Wi-Fi ↔ Ethernet, hotspot, farklı ağ): ana süreç öğrenilmiş
     * teknikleri sıfırladı; kullanıcıya neden yeniden denenmesi gerektiğini söyle. */
    if (api.onNetworkChange) {
      api.onNetworkChange((info) => {
        if (!info || info.reset === false) return;
        toast(t('toast_net_changed', { name: info.label || '' }), 'warn', 7000);
      });
    }
    setInterval(refreshTor, 3000);
    setInterval(refreshAdvanced, 4000);
    // Topluluk sayıları 10 dakikada bir tazelenir (ana süreç de önbellek tutar)
    setInterval(() => refreshCommunity(false), 10 * 60 * 1000);
    api.getIpv6State().then((v) => { if (v) state.ipv6 = v; renderIpv6State(); }).catch(() => {});
    api.onIpv6State((v) => { state.ipv6 = v || null; renderIpv6State(); });
    api.onSettingsChanged((patch) => {
      if (!patch || typeof patch !== 'object') return;
      if (Object.prototype.hasOwnProperty.call(patch, 'preferIpv6')) {
        const el = $('#setPreferIpv6'); if (el) el.checked = !!patch.preferIpv6;
      }
      if (Object.prototype.hasOwnProperty.call(patch, 'ipv4Only')) {
        const el = $('#setIpv4Only'); if (el) el.checked = !!patch.ipv4Only;
      }
      if (Object.prototype.hasOwnProperty.call(patch, 'advancedFakeTtl')) {
        const el = $('#setAdvancedFakeTtl'); if (el) el.value = patch.advancedFakeTtl;
      }
      if (Object.prototype.hasOwnProperty.call(patch, 'advancedMode')) {
        const on = !!patch.advancedMode;
        const am = $('#setAdvancedMode'); if (am) am.checked = on;
        const aa = $('#setAdvancedApps'); if (aa) aa.checked = on;
      }
      if (Object.prototype.hasOwnProperty.call(patch, 'antiCheatGuard')) {
        const el = $('#setAntiCheatGuard'); if (el) el.checked = !!patch.antiCheatGuard;
      }
      if (Object.prototype.hasOwnProperty.call(patch, 'adBlock')) {
        const el = $('#setAdBlock'); if (el) el.checked = !!patch.adBlock;
        const row = $('#adBlockAllowRow'); if (row) row.classList.toggle('hidden', patch.adBlock === false);
      }
      if (Object.prototype.hasOwnProperty.call(patch, 'adBlockAllow')) {
        const el = $('#setAdBlockAllow'); if (el && Array.isArray(patch.adBlockAllow)) el.value = patch.adBlockAllow.join('\n');
      }
      if (Object.prototype.hasOwnProperty.call(patch, 'hotspotMode')) {
        const el = $('#setHotspotMode'); if (el) el.checked = !!patch.hotspotMode;
      }
      if (Object.prototype.hasOwnProperty.call(patch, 'networkAutoReset')) {
        const el = $('#setNetworkAutoReset'); if (el) el.checked = !!patch.networkAutoReset;
      }
    });
    // Hile koruması nedeniyle Gelişmiş mod kapanıp açıldığında düğmeleri
    // eşitle ve kullanıcıya kısa bir bildirim göster.
    api.onAdvancedState((st) => {
      if (!st) return;
      const on = !!st.active;
      const am = $('#setAdvancedMode'); if (am) am.checked = on;
      const aa = $('#setAdvancedApps'); if (aa) aa.checked = on;
      refreshAdvanced();
      if (st.pausedByGame) toast(t('toast_advanced_paused_game', { game: st.game || '' }), 'warn', 8000);
      else if (st.resumed) toast(t('toast_advanced_resumed'), 'ok', 6000);
    });
    api.onEngineEvent((ev) => { if (ev && ev.type === 'probe') renderStats(state.stats); });
    const poll = async () => { try { renderStats(await api.getNetStats()); } catch {} };
    poll();
    setInterval(poll, 1000);
  } else {
    toast(t('bridge_missing'), 'warn', 5200);
  }
}

document.addEventListener('DOMContentLoaded', init);
