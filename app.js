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

function toast(msg, type = 'ok', ms = 3600) {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  $('#toastWrap').appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 220); }, ms);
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
    case 'downloading': return t('update_state_downloading', { percent: s.progress || 0 });
    case 'downloaded': return `${t('update_state_downloaded')} ${s.available ? 'v' + s.available : ''}`;
    case 'error': return t('update_state_error');
    default: return String(s.status || '');
  }
};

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

  const portInfo = s && s.active ? ` · ${s.port}` : '';
  $('#engineChip').textContent = `${t('engine_off').split(':')[0]}: ${s && s.active ? t('engine_running') + portInfo : s && s.starting ? t('engine_starting_value') : t('engine_not_running')}`;
  $('#engineChip').className = `chip ${s && s.active ? 'ok' : s && s.starting ? 'warn' : ''}`;
  $('#strategyChip').textContent = `${t('strategy_prefix')}${strategyLabel((s && s.strategy) || 'auto')}`;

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
  $('#stDns').textContent = stats && stats.dnsProtection !== false ? dnsLabel(stats) : t('dns_off');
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
  setIpv4Only: 'ipv4Only', setQuicBlock: 'quicBlock', setAdvancedQuicBlock: 'advancedQuicBlock',
  setAdvancedUdpFake: 'advancedUdpFake', setAutoUpdate: 'autoUpdate', setCustomDnsStrict: 'customDnsStrict',
};

function lineToList(v) {
  return String(v || '').split(/\r?\n/).map((s) => s.trim().toLowerCase()).filter(Boolean);
}

async function loadSettings() {
  if (!api) return;
  try {
    const s = await api.getAllSettings();
    for (const [id, key] of Object.entries(BOOL_SET)) { const el = $(`#${id}`); if (el) el.checked = !!s[key]; }
    $('#setLanguage').value = s.language || 'tr';
    I18N.setLanguage(s.language || 'tr');
    $('#setDarkTheme').value = s.darkTheme || 'koyu';
    document.documentElement.dataset.theme = s.darkTheme === 'oled' ? 'oled' : 'koyu';
    $('#setStrategy').value = s.strategy || 'auto';
    $('#setCustomStrategy').value = s.customStrategy || '';
    $('#customStrategyRow').classList.toggle('hidden', s.strategy !== 'custom');
    $('#setDnsServer').value = s.dnsServer || 'auto';
    $('#setCustomDns').value = s.customDns || '';
    $('#customDnsRow').classList.toggle('hidden', s.dnsServer !== 'custom');
    $('#setRouteMode').value = s.routeMode || 'all';
    $('#setSiteList').value = (s.siteList || []).join('\n');
    $('#siteListRow').classList.toggle('hidden', (s.routeMode || 'all') !== 'listed');
    $('#setExceptions').value = (s.exceptions || []).join('\n');
    $('#setAdvancedMode').checked = !!s.advancedMode;
    $('#setAdvancedFakeTtl').value = s.advancedFakeTtl || 4;
    $('#setDiscordMode').checked = !!s.discordMode;
    $('#setStoreApps').checked = !!s.storeAppsMode;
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
    await saveSetting('language', lang);
  });
  $('#setDarkTheme').addEventListener('change', (e) => {
    document.documentElement.dataset.theme = e.target.value === 'oled' ? 'oled' : 'koyu';
    saveSetting('darkTheme', e.target.value, true);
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
  $('#setAdvancedFakeTtl').addEventListener('change', (e) => saveSetting('advancedFakeTtl', Number(e.target.value) || 4, true));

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
      if (r && r.ok === false) { e.target.checked = !want; toast(r.message || t('toast_setting_save_error'), 'error', 6000); }
      else toast(want ? t('toast_store_on', { count: (r && r.count) || 0 }) : t('toast_store_off'), 'ok', 4500);
    } finally { e.target.disabled = false; }
  });
  $('#gotoAdvancedBtn').addEventListener('click', () => {
    showScreen('screen-settings');
    const tab = $('.settings-tab[data-tab="advanced"]');
    if (tab) tab.click();
    toast(t('goto_advanced_hint'), 'ok', 4500);
  });

  // Gelişmiş mod düğmesi main süreçte açılır/kapanır
  $('#setAdvancedMode').addEventListener('change', async (e) => {
    if (!api) return;
    e.target.disabled = true;
    try {
      const r = await api.setSetting('advancedMode', e.target.checked);
      if (r && r.ok === false) { toast(r.message || t('toast_start_failed'), 'error', 6000); e.target.checked = false; }
      else toast(e.target.checked ? t('toast_advanced_on') : t('toast_advanced_off'), 'ok');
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
async function runProbe(host, resultEl) {
  if (!api) return;
  if (!state.status || !state.status.active) {
    resultEl.textContent = t('engine_off_probe');
    resultEl.className = 'probe-result bad';
    return;
  }
  const clean = String(host || '').trim().toLowerCase();
  if (!clean) return;
  resultEl.textContent = t('toast_probe_start', { host: clean });
  resultEl.className = 'probe-result pending';
  try {
    const r = await api.probeHost(clean);
    if (r && r.ok) {
      resultEl.textContent = t('probe_ok', { host: clean, strategy: r.strategy || t('strategy_label_auto') });
      resultEl.className = 'probe-result ok';
    } else if (r && r.dnsBlocked) {
      resultEl.textContent = t('probe_dns_blocked', { host: clean });
      resultEl.className = 'probe-result bad';
    } else {
      resultEl.textContent = t('probe_failed', { host: clean });
      resultEl.className = 'probe-result bad';
    }
  } catch (e) {
    resultEl.textContent = t('probe_error', { message: (e && e.message) || e });
    resultEl.className = 'probe-result bad';
  }
}

function initDiag() {
  $('#probeRunBtn').addEventListener('click', () => runProbe($('#probeHost').value, $('#probeResult')));
  $('#quickProbeBtn').addEventListener('click', () => runProbe('www.youtube.com', $('#quickProbeResult')));
  $$('.probe-quick').forEach((b) => b.addEventListener('click', async () => {
    const host = b.dataset.host;
    if (!state.status || !state.status.active) return toast(t('toast_start_first'), 'warn');
    b.disabled = true;
    try {
      const r = await api.probeHost(host);
      toast(r && r.ok ? t('toast_probe_ok', { host, strategy: r.strategy || t('strategy_label_auto') }) : t('toast_probe_failed', { host }), r && r.ok ? 'ok' : 'warn', 5000);
    } catch (e) { toast(t('probe_error', { message: (e && e.message) || e }), 'error'); }
    b.disabled = false;
  }));
  $('#probeHost').addEventListener('keydown', (e) => { if (e.key === 'Enter') runProbe(e.target.value, $('#probeResult')); });
}

/* ---------- günlükler ---------- */
function renderLogs() {
  const view = $('#logView');
  const q = state.logSearch.toLowerCase();
  const rows = state.logs.filter((l) => (!state.logFilter || l.level === state.logFilter) && (!q || l.msg.toLowerCase().includes(q)));
  const frag = document.createDocumentFragment();
  for (const l of rows.slice(-800)) {
    const div = document.createElement('div');
    div.className = `log-line ${l.level}`;
    div.innerHTML = `<span class="t">${escapeHtml((l.t || '').slice(11, 19))}</span><span class="m">${escapeHtml(l.msg)}</span>`;
    frag.appendChild(div);
  }
  view.replaceChildren(frag);
  view.scrollTop = view.scrollHeight;
  $('#logCount').textContent = `${rows.length}`;
}

function initLogs() {
  $$('.chip-btn[data-filter]').forEach((b) => b.addEventListener('click', () => {
    state.logFilter = b.dataset.filter;
    $$('.chip-btn[data-filter]').forEach((x) => x.setAttribute('aria-pressed', x === b ? 'true' : 'false'));
    renderLogs();
  }));
  $('#logSearch').addEventListener('input', (e) => { state.logSearch = e.target.value; renderLogs(); });
  $('#copyLogsBtn').addEventListener('click', async () => { await api.copyLogs(); toast(t('logs_copied')); });
  $('#clearLogsBtn').addEventListener('click', async () => { await api.clearLogs(); state.logs = []; renderLogs(); toast(t('logs_cleared')); });
  const saveFn = async () => { const r = await api.saveLogs(); if (r && r.ok) toast(t('logs_saved')); };
  $('#saveLogsBtn').addEventListener('click', saveFn);
  $('#saveLogsBtn2').addEventListener('click', saveFn);

  if (api) {
    api.getLogs().then((list) => { state.logs = list || []; renderLogs(); }).catch(() => {});
    api.onNewLog((line) => {
      state.logs.push(line);
      if (state.logs.length > 3000) state.logs.splice(0, state.logs.length - 3000);
      renderLogs();
    });
  }
}

/* ---------- güncelleme ---------- */
function initUpdate() {
  const check = async () => {
    if (!api) return;
    $('#updateStateLine').textContent = t('update_state_checking');
    try { renderUpdate(await api.checkForUpdates()); }
    catch (e) { $('#updateStateLine').textContent = (e && e.message) || t('update_state_error'); }
  };
  $('#checkUpdateBtn').addEventListener('click', check);
  $('#aboutUpdateBtn').addEventListener('click', check);
  $('#downloadUpdateBtn').addEventListener('click', () => api && api.downloadUpdate().then(renderUpdate).catch((e) => toast((e && e.message) || t('toast_update_download_fail'), 'error')));
  $('#installUpdateBtn').addEventListener('click', () => api && api.installUpdate().catch(() => {}));
  if (api) { api.onUpdateState(renderUpdate); api.getUpdateState().then(renderUpdate).catch(() => {}); }
}

function renderUpdate(st) {
  state.updateState = st || state.updateState;
  const s = state.updateState;
  if (!s) return;
  $('#updateStateLine').textContent = updateStateText(s);
  $('#currentVersion').textContent = s.current || '—';
  $('#aboutVersion').textContent = s.current || '—';
  $('#updateProgress').classList.toggle('hidden', s.status !== 'downloading');
  if (s.status === 'downloading') $('#updateProgressBar').style.width = `${s.progress || 0}%`;
  $('#downloadUpdateBtn').classList.toggle('hidden', s.status !== 'available');
  $('#installUpdateBtn').classList.toggle('hidden', s.status !== 'downloaded');
}

/* ---------- hakkında ---------- */
const LICENSE_TEXT = `MoDPI (MIT Lisansı)
Copyright (c) 2026 Motion

Bu yazılım "olduğu gibi" sunulur; hiçbir garanti verilmez.

---------------------------------------------------
MoDPI, Shroudly projesinden türetilmiştir:
https://github.com/umutxyp/Shroudly
Copyright (c) Shroudly katkıda bulunanları
MIT Lisansı — izniyle, kaynağın bir kısmı (modpi-core motoru)
Shroudly'nin çekirdek motoruna dayanır; telif bildirimleri korunmuştur.
LICENSE-SHROUDLY.txt dosyasına bakınız.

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
  $('#aboutGithubBtn').addEventListener('click', () => api && api.openExternal('https://github.com/motion/modpi'));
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
  loadSettings();

  $('#aboutVersion').textContent = '—';
  $('#currentVersion').textContent = '—';
  if (api) {
    api.getDPIStatus().then(renderStatus).catch(() => {});
    api.onDPIStatusChanged(renderStatus);
    api.onEngineEvent((ev) => { if (ev && ev.type === 'probe') renderStats(state.stats); });
    const poll = async () => { try { renderStats(await api.getNetStats()); } catch {} };
    poll();
    setInterval(poll, 1000);
  } else {
    toast(t('bridge_missing'), 'warn', 5200);
  }
}

document.addEventListener('DOMContentLoaded', init);
