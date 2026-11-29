'use strict';
/* MoDPI — Discord uygulaması modu: Discord'un güncelleyicisi sistem proxy'sini yok sayar;
 * bu mod, Discord'un ayar dosyasına tek satır (NEW_UPDATE_ENDPOINT) ekleyerek güncelleme ve
 * açılış trafiğini yerel röle üzerinden geçirir. Kapatma satırı siler. */

const DiscordRelay = require('./discord-relay');
const discordApp = require('./discord-app');
const logs = require('./logs');

let relay = null;

function builds() { return discordApp.installed(); }

async function status() {
  const list = builds();
  const line = list.map((v) => ({ id: v.id, app: v.app, settings: discordApp.settingsFile(v), ours: discordApp.hasOurs(v), running: false }));
  for (const b of line) { try { b.running = await discordApp.isRunning(discordApp.variants().find((v) => v.id === b.id)); } catch { b.running = false; } }
  return {
    supported: process.platform === 'win32',
    builds: line,
    relay: { running: !!relay && relay.running, port: relay ? relay.port : 0, requests: relay ? relay.requests : 0, lastOk: relay ? relay.lastOkAt : 0 },
    enabled: line.some((b) => b.ours) || !!(relay && relay.running),
  };
}

async function applyLine(port) {
  const results = [];
  for (const v of builds()) {
    try {
      const r = discordApp.patchSync(discordApp.settingsFile(v), discordApp.endpointUrl(port));
      results.push({ id: v.id, result: r });
    } catch (e) {
      results.push({ id: v.id, result: 'error', error: String((e && e.message) || e) });
    }
  }
  return results;
}

async function removeLine() {
  const results = [];
  for (const v of builds()) {
    try {
      const r = discordApp.patchSync(discordApp.settingsFile(v), null);
      results.push({ id: v.id, result: r });
    } catch (e) {
      results.push({ id: v.id, result: 'error', error: String((e && e.message) || e) });
    }
  }
  return results;
}

async function setEnabled(enable, { getSocksPort } = {}) {
  if (enable) {
    if (!relay) relay = new DiscordRelay((level, msg) => logs[level] ? logs[level](`[Discord] ${msg}`) : logs.info(`[Discord] ${msg}`), getSocksPort);
    const port = await relay.start();
    const results = await applyLine(port);
    logs.success(`Discord uygulaması modu açık (port ${port})`);
    return { ok: true, port, results };
  }
  const results = await removeLine();
  if (relay) { try { relay.stop(); } catch {} relay = null; }
  logs.info('Discord uygulaması modu kapatıldı');
  return { ok: true, results };
}

/* Rölenin dinlediği port (0 = kapalı). */
function relayPort() { return relay && relay.running ? relay.port : 0; }

/* Discord ayar dosyasında bizim satırımız eksikse geri koyar. Satırı Windows
 * kaldırıcısı (installer.nsh) siler; Discord dosyayı yalnız açılışta okuduğu
 * için satır yokken başlayan Discord'un güncelleyicisi filtreli ağda
 * "Update failed" der. Hem açılışta hem çalışırken eksikse geri eklenir. */
async function heal(preferredPort) {
  const port = Number(preferredPort) || relayPort();
  if (!port) return [];
  const healed = [];
  for (const v of builds()) {
    try {
      if (discordApp.hasOurs(v)) continue;
      const r = discordApp.patchSync(discordApp.settingsFile(v), discordApp.endpointUrl(port));
      if (r === 'changed') healed.push(v.id);
    } catch {}
  }
  return healed;
}

/* Uygulama açılışında: röleyi başlat ve ayar satırını geri koy (satır
 * kaldırılmışsa; örn. yeni sürüm kurulumundan sonra). */
async function ensureStarted({ getSocksPort } = {}) {
  try {
    if (!builds().length) return { port: 0, healed: [] };
    if (!relay) relay = new DiscordRelay((level, msg) => logs[level] ? logs[level](`[Discord] ${msg}`) : logs.info(`[Discord] ${msg}`), getSocksPort);
    const port = await relay.start();
    const healed = await heal(port);
    if (healed.length) logs.success(`Discord uygulaması modu: ayar satırı geri eklendi (${healed.join(', ')})`);
    else logs.info('Discord uygulaması rölesi hazır');
    return { port, healed };
  } catch (e) {
    logs.warning(`Discord rölesi başlatılamadı (${(e && e.message) || e})`);
    return { port: 0, healed: [] };
  }
}

function cleanupSync() {
  if (relay) { try { relay.stop(); } catch {} relay = null; }
}

module.exports = { status, setEnabled, ensureStarted, cleanupSync, heal, relayPort };
