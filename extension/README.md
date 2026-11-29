# MoDPI Reklam Engelleyici (tarayıcı eklentisi)

MoDPI motoruyla aynı yaklaşımı izler: reklam isteğini daha yüklenmeden
keser, sayfada kalan reklam öğelerini gizler, YouTube reklamlarını oynatıcı
verisinden siler.

## Süzgeç listeleri

`scripts/fetch-filter-lists.js` listeleri indirir, `scripts/build-extension-filters.js`
(`tools/filter-lists/`) derler. Her liste kendi kural seti dosyasına yazılır,
böylece panelden tek tek açılıp kapatılabilir:

| Liste | Kural seti | Ne yapar |
| --- | --- | --- |
| EasyList | `rules/easylist.json` | genel reklam ağları ve banner'lar |
| EasyPrivacy | `rules/easyprivacy.json` | izleyiciler, ölçüm ve tıklama takibi |
| MoDPI Filtreleri | `rules/ublock.json` | reklam ağları, site düzeltmeleri ve YouTube uçları |
| MoDPI Zararlı Yazılım | `rules/ublockbadware.json` | zararlı yazılım dağıtan reklam ağları |
| AdGuard Türkçe | `rules/adguardtr.json` | Türkçe siteler, bahis ve film/dizi reklamları |
| Peter Lowe | `rules/peterlowe.json` | bilinen reklam sunucuları |
| AdGuard Mobil Reklamlar | `rules/adguardmobile.json` | mobil reklam ağları |
| Malicious URL Blocklist | `rules/urlhaus.json` | URLhaus zararlı/kimlik avı adresleri |
| LAN'a dışarıdan sızma | `rules/lanblock.json` | sayfanın yerel ağdaki cihazlara erişimi |
| Çerez bildirimleri | `rules/cookies.json` | çerez kabul katmanları |
| Diğer rahatsız ediciler | `rules/annoyances.json` | anket, sohbet, duyuru katmanları |
| Sosyal widget'lar | `cosmetic-social.css` | yalnızca sayfa içi gizleme (ağ kuralı üretmez) |
| Bildirim istekleri | `cosmetic-notifications.css` | yalnızca sayfa içi gizleme |
| MoDPI Deneysel | `cosmetic-ublockexp.css` | deneysel, varsayılan kapalı |

`rules/core.json` elle yazılan reklam ucu kurallarıdır (YouTube pagead,
doubleclick, videoplayback reklam akışı). Toplam 28.698 statik kural:
Chrome'un 30.000'lik bütçesinin altında.

Kuralı olmayan (tamamen kozmetik) listeler için kural seti açılmaz; paneldeki
anahtar o listenin `cosmetic-<liste>.css` dosyasını devreye alır.

Diğer üretilenler:

- `cosmetic-<liste>.css` — liste başına genel gizleme seçicileri,
- `cosmetic.css` — tüm listelerin birleşimi (eski kopyalar için yedek),
- `cosmetics.json` — alan adına özel seçiciler, liste kimliğine göre
  gruplanmış (42.000'den fazla site).

Listeleri tazelemek için:

```
npm run fetch:filters
npm run build:filters
```

## Bahis markaları

`brands.js` tek kaynak: `self.MODPI_BET_BRANDS`. Arka plan (`importScripts`),
sayfa içi süzgeç (`content_scripts` içinde önce yüklenir) ve alan adı listesi
üreteci (`electron/tools/adblock/build-list.js`) aynı listeyi kullanır, böylece
ağ kuralı, gizleme ve DNS listesi birbirinden ayrı düşmez. Boşluklu yazımlar
("pasha gaming") yalnızca metin/görsel alt metni eşlemesinde kullanılır.

## Yan sütun reklamları

Sayfanın solunda/sağında sabit duran ve yalnızca görsel taşıyan şeritler
(bahis banner'ları) `filter.js` → `scanRails` ile gizlenir. Banner yazısı
görselin içinde olduğundan karar konum (kenara yaslı, `fixed`/`sticky`),
görsel adresi (`banner`, `ads`, `reklam`, marka adı) ve bağlantı sayısına
göre verilir; form, menü veya uzun metin içeren sütunlara dokunulmaz. "HEMEN
ÜYE OL" düğmesi tek başına reklamı kurtarmaz.

Ana içerik kapları (`main`, `article`, `nav`, `header`, `footer`, `form`,
`[role=main]`, `#content`, `.site-content`...) hiçbir zaman gizlenmez; bir
banner'ın kaplayıcısı seçilirken bu sınırda durulur. Aynı alan adından gelen
banner'lar görsel adresi/alt metni ve bağlantı hedefiyle yakalanır; yanında
reklam sayılmayan metin bulunan görseller korunur.

## YouTube

`yt-main.js` sayfanın kendi dünyasında (`world: "MAIN"`) çalışır ve
oynatıcı verisindeki reklam anahtarlarını temizler: `/youtubei/v1/player`
yanıtlarında ve `ytInitialPlayerResponse` içinde `adPlacements`, `playerAds`,
`adSlots`, `adBreakHeartbeatParams` anahtarları **yalnızca kök seviyede**
silinir. Ağacın tamamında gezinilmez; derin silme oynatıcıyı bozar ve video
hiç açılmaz.

`youtube.js` ayrıca "Reklamı atla" düğmesine basar, atlanamayan reklamın
sonuna sarar (sesi kısmadan) ve reklam katmanlarını kaldırır.

## Eşitleme

`state.json` dosyasını MoDPI yazar (`adBlock`). Dosyayı arka plan (service
worker) okur; içerik betikleri `chrome-extension://` adresini kendileri
okuyamaz (Chrome "Domains, protocols and ports must match" hatası verir), bu
yüzden CSS ve durum mesajla sayfaya taşınır. Durum saniyede bir sorulur:
uygulamada ana anahtar kapalıyken ağ kural setleri, sayfa içi süzgeç ve
YouTube süzgeci birlikte durur. Eklentinin kendi panelinde (simgeye
basınca) tarayıcı bazında aç/kapa, liste bazında filtre seçimi (kapatılan
listenin ağ kuralları ve sayfa içi gizlemeleri birlikte durur), sayfa içi
reklamlar, agresif mod, bahis reklamları, reklam yolları, YouTube ve site
bazında istisna anahtarları var.

## Kurulum

1. MoDPI → Ayarlar → **Reklam ve izleyici engelleme** → **Klasörü aç**.
2. Chrome/Edge'de `chrome://extensions` adresini açın.
3. **Geliştirici modu**nu açın, **Paketlenmemiş öğe yükle** ile klasörü seçin.
4. Güncellemeden sonra aynı sayfada **↻** düğmesine basın.
