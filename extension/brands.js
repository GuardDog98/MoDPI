'use strict';

/*
 * Bahis/kumar reklamı markaları — tek kaynak.
 *
 * Aynı liste üç yerde kullanılıyor:
 *   - background.js: ağ kuralları (reklam isteği hiç yüklenmesin),
 *   - filter.js: sayfa içi gizleme (görsel, bağlantı ve metin),
 *   - electron/tools/adblock/build-list.js: alan adı listesi (motorda DNS).
 *
 * Liste yalnızca marka adlarını taşır; "bet", "casino", "bonus" gibi genel
 * sözcükler burada değil, kullanan tarafın kendi genel sözcük listesindedir
 * (filter.js BET_TOKENS). Böylece "alphabet" gibi bir sözcük "bet" diye
 * engellenmez.
 *
 * Boşluklu yazımlar ("pasha gaming") yalnızca metin/görsel alt metni
 * eşlemesinde işe yarar; ağ kuralı üretilirken atlanır.
 */

(function (root) {
  root.MODPI_BET_BRANDS = [
    '1xbet', '1win', '22bet', '24bet', '4rabet',
    'adabahis', 'ajansbahis', 'artemisbet', 'atabahis', 'avrupabet',
    'bahsegel', 'baywin', 'belugabahis', 'bet365', 'betadonis',
    'betandyou', 'betano', 'betasus', 'betboo', 'betcio',
    'betconstruct', 'betcup', 'betebet', 'betexper', 'betfair',
    'betfinal', 'betgram', 'betin', 'betist', 'betkolay',
    'betkolik', 'betkom', 'betli', 'betlike', 'betmatik',
    'betmoon', 'betnano', 'betnis', 'betnow', 'betonbet',
    'betorder', 'betorium', 'betpalace', 'betpark', 'betpipo',
    'betpuan', 'betrend', 'betroad', 'betroyal', 'betrun',
    'bets10', 'betsat', 'betseven', 'betshow', 'betsilin',
    'betsin', 'betsof', 'betsolid', 'betssen', 'betstan',
    'betstar', 'betstock', 'betsultan', 'betswallow', 'betticket',
    'betturkey', 'betunited', 'betvakti', 'betvole', 'betway',
    'betwinner', 'betwoon', 'betzula', 'beybet', 'beyzabahis',
    'bilyoner', 'birebin', 'bsinplus', 'casibom', 'casinomaxi',
    'casinomilyon', 'casinometropol', 'casinoroyal', 'casinovale', 'celtabet',
    'cratosslot', 'cratosroyal', 'crownbet', 'dinamobet', 'draftbet',
    'efesbet', 'elitbet', 'enbet', 'extrabet', 'favoribet',
    'fixbet', 'forzabet', 'galabet', 'goldenbahis', 'grandbetting',
    'grandpasha', 'grandpashabet', 'hiltonbet', 'hitbet', 'holiganbet',
    'imajbet', 'inbet', 'interbahis', 'jetbahis', 'jojobet',
    'jupiterbet', 'klasbahis', 'kralbet', 'leogrand', 'lidyabet',
    'limanbet', 'lordpalace', 'maltbahis', 'mariobet', 'marsbet',
    'matbet', 'mawbet', 'mebahis', 'megapari', 'melbet',
    'misli', 'mobilbahis', 'mostbet', 'mrbet', 'nasbet',
    'nesine', 'nobetci', 'oddsbet', 'oleobet', 'onwin',
    'palacebet', 'paribahis', 'parimatch', 'pashabet', 'pashagaming',
    'perabet', 'piabet', 'pinbahis', 'pinup', 'pokerbet',
    'princessbet', 'queenbet', 'radissonbet', 'ramadabet', 'restbet',
    'retrobet', 'rexbet', 'roketbet', 'romabet', 'royalbet',
    'sahabet', 'savoybetting', 'sekabet', 'setrabet', 'showbet',
    'sikayetbet', 'spinco', 'sportotobet', 'sultangaming', 'superbahis',
    'superbetin', 'tarafbet', 'tempobet', 'tigribet', 'timebet',
    'tipobet', 'tipobet365', 'trbet', 'tulipbet', 'tuttur',
    'unibet', 'vaycasino', 'vebet', 'venombet', 'verabet',
    'vipsbet', 'winbir', 'wonodds', 'yakabet', 'yobet',
    'youwin', 'zonbet',

    /* Metinde boşluklu yazılan markalar (yalnızca metin eşlemesi). */
    'grand pasha', 'pasha gaming', 'leo grand', 'venom bet',
    'mars bet', 'poker bet', 'cratos royal', 'cratos slot',
    'radisson bet', 'ramada bet', 'roket bet', 'savoy betting',
    'vay casino', 'lord palace', 'super bahis', 'sultan gaming',
    'won odds',
  ];
})(typeof self !== 'undefined' ? self : globalThis);
