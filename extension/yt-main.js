'use strict';

/*
 * YouTube — sayfanın kendi dünyasında (MAIN world) çalışan süzgeç.
 *
 * uBlock Origin YouTube reklamlarını "json-prune" betiğiyle keser: oynatıcı
 * verisindeki reklam listeleri (adPlacements, playerAds, adSlots) yanıt
 * kökünden silinir, böylece oynatıcı reklamı hiç hazırlamaz.
 *
 * Önemli: silme yalnızca kök seviyede ve yalnızca bilinen yollarda yapılır.
 * Ağacın tamamını gezip anahtar silmek oynatıcının kullandığı yapıları da
 * bozar (video hiç açılmaz); bu yüzden burada derin gezinme yoktur.
 *
 *   - /youtubei/v1/player yanıtları: adPlacements, playerAds, adSlots,
 *     adBreakHeartbeatParams kökü ve playerResponse altındaki karşılıkları,
 *   - ytInitialPlayerResponse: aynı anahtarlar,
 *   - ytInitialData: yalnızca kökteki adSlots.
 *
 * İzole dünyadaki youtube.js <html data-modpi-yt="on|off"> yazar; engelleme
 * kapalıyken buradaki kanca hiçbir şeye dokunmaz.
 */

(() => {
  const PLAYER_KEYS = ['adPlacements', 'playerAds', 'adSlots', 'adBreakHeartbeatParams'];
  const PLAYER_PATH = /\/youtubei\/v1\/player(\?|$)/;
  const NEEDLE = 'adPlacements';

  function enabled() {
    try {
      const root = document.documentElement;
      return !root || root.getAttribute('data-modpi-yt') !== 'off';
    } catch {
      return true;
    }
  }

  function dropKeys(node, keys) {
    if (!node || typeof node !== 'object') return node;
    for (const key of keys) {
      try {
        if (Object.prototype.hasOwnProperty.call(node, key)) delete node[key];
      } catch {
        /* salt okunur özellik: dokunma */
      }
    }
    return node;
  }

  /* Oynatıcı yanıtı: kök ve playerResponse. Başka hiçbir yere girilmez. */
  function cleanPlayerResponse(data) {
    if (!data || typeof data !== 'object') return data;
    dropKeys(data, PLAYER_KEYS);
    try {
      const inner = data.playerResponse;
      if (inner && typeof inner === 'object') dropKeys(inner, PLAYER_KEYS);
    } catch {
      /* playerResponse okunamıyorsa kök temizliği yeter */
    }
    return data;
  }

  function looksLikePlayer(text) {
    return (
      text.length > 20 &&
      (text.indexOf('"adPlacements"') !== -1 ||
        text.indexOf('"playerAds"') !== -1 ||
        text.indexOf('"adSlots"') !== -1)
    );
  }

  /* 1) JSON.parse: sayfaya gömülen oynatıcı verisi. */
  try {
    const nativeParse = JSON.parse;
    JSON.parse = function (text, reviver) {
      const out = nativeParse.call(this, text, reviver);
      try {
        if (enabled() && typeof text === 'string' && looksLikePlayer(text)) {
          cleanPlayerResponse(out);
        }
      } catch {
        /* veri beklenen biçimde değilse dokunma */
      }
      return out;
    };
  } catch {
    /* sayfa JSON.parse'ı kilitlemişse bu kanca atlanır */
  }

  /* 2) Response.json: yalnızca oynatıcı ucu (/youtubei/v1/player). */
  try {
    const nativeJson = Response.prototype.json;
    Response.prototype.json = function () {
      const self = this;
      const player = (() => {
        try {
          return PLAYER_PATH.test(self && self.url ? self.url : '');
        } catch {
          return false;
        }
      })();
      const promise = nativeJson.apply(self, arguments);
      if (!player) return promise;
      return promise.then((data) => {
        try {
          if (enabled()) cleanPlayerResponse(data);
        } catch {
          /* yoksay */
        }
        return data;
      });
    };
  } catch {
    /* Response yoksa atlanır */
  }

  /* 3) Sayfaya gömülen ilk oynatıcı verisi (watch sayfasının HTML'i). */
  function hookGlobal(name, cleaner) {
    try {
      let stored;
      Object.defineProperty(window, name, {
        configurable: true,
        enumerable: true,
        get() {
          return stored;
        },
        set(value) {
          try {
            if (enabled()) cleaner(value);
          } catch {
            /* yoksay */
          }
          stored = value;
        },
      });
    } catch {
      /* özellik tanımlanamıyorsa sayfanın kendi değeri kullanılır */
    }
  }

  hookGlobal('ytInitialPlayerResponse', cleanPlayerResponse);
  hookGlobal('ytInitialData', (value) => dropKeys(value, ['adSlots']));
  hookGlobal('ytInitialReelWatchSequenceResponse', cleanPlayerResponse);

  /* 4) Yedek: oynatıcı verisi hazır olduğunda reklam listeleri hâlâ duruyorsa
   * (ör. başka bir betik yeniden yazdıysa) bir kez daha temizlenir. */
  function sweep() {
    try {
      if (!enabled()) return;
      const resp = window.ytInitialPlayerResponse;
      if (resp && typeof resp === 'object') {
        if (resp[NEEDLE] || resp.playerAds || resp.adSlots) cleanPlayerResponse(resp);
      }
    } catch {
      /* yoksay */
    }
  }

  document.addEventListener('yt-page-data-updated', sweep, true);
  document.addEventListener('yt-navigate-finish', sweep, true);
  setInterval(sweep, 5000);
})();
