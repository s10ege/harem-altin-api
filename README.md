# Harem Altin API

[English](#english) · [Türkçe](#türkçe)

## English

**Your own live Kapalıçarşı gold and currency API. Self-host anywhere, free.**

Run on a VPS, home server or laptop with Docker or Node.js 22+. Prices come from Harem Altın's public pages on [doviz.com](https://altin.doviz.com/harem), with a verified fallback to [anlikaltinfiyatlari.com](https://anlikaltinfiyatlari.com).

- Gold, silver and major currencies, served as clean JSON.
- REST queries and full-snapshot WebSocket updates.
- Global and per-symbol multipliers for your own pricing.
- Provider timestamps and `stale` flags; last prices survive upstream outages.
- Automatic fallback to a backup source, with a `source` tag on every quote.
- Optional GitHub issue alert when quotes stay stale or on the fallback source.
- One lightweight collector, no browser, account or subscription.

### Quickstart

Run a prebuilt `linux/amd64` container image from GitHub Container Registry without cloning or building (published after tests pass on `main`, tagged by full commit SHA with no moving tag):

```sh
echo 'API_KEY=<key>' > .env
docker run -d --name harem-gold-api \
  --restart unless-stopped \
  --env-file .env \
  -p 127.0.0.1:8787:8787 \
  ghcr.io/s10ege/harem-altin-api:<full-commit-sha>
```

The image contains no settings or secrets, runs as the unprivileged `node` user, and defines a `HEALTHCHECK` against `/health` that reads `API_KEY` (or `CONFIG_PATH`) from the container environment without placing a key on any command line.

Or clone the repo and build locally with Docker Compose:

```sh
git clone https://github.com/s10ege/harem-altin-api.git
cd harem-altin-api
cp .env.example .env # set API_KEY in .env
docker compose up -d
```

Or, from the cloned directory with Node.js 22+:

```sh
npm ci --omit=dev
node server.js
```

### Configuration

Environment variables override JSON settings. For a file, use `node server.js --config config.json`; see [config.example.json](config.example.json).

| Environment | JSON key | Default | Purpose |
| --- | --- | --- | --- |
| `CONFIG_PATH` | - | unset | JSON config path |
| `HOST` | `host` | `127.0.0.1` | Node bind address |
| `PORT` | `port` | `8787` | Node listen port |
| `POLL_INTERVAL_MS` | `pollIntervalMs` | `3000` | Poll interval, minimum `1000` ms |
| `API_KEY` | `apiKey` | empty | Protect every endpoint |
| `PRICE_MULTIPLIER` | `multiplier` | `1` | Global buy/sell factor, greater than zero |
| `SYMBOL_MULTIPLIERS` | `symbolMultipliers` | `{}` | Overrides, e.g. `{"CEYREK":1.008}` |
| `GITHUB_TOKEN` | `githubToken` | empty | Token that can write issues in `GITHUB_REPO`; enables the alert |
| `GITHUB_REPO` | `githubRepo` | empty | Repo for alert issues, as `owner/name` |
| `BIND_ADDRESS` / `BIND_PORT` | - | `127.0.0.1` / `8787` | Docker Compose host address/port instead of `HOST`/`PORT`; with `docker run`, use `-p` |

### API

| Endpoint | Response |
| --- | --- |
| `GET /prices` | Snapshot with `prices` keyed by symbol |
| `GET /prices/:symbol` | One quote in `price`; case-insensitive, unknown symbol `404` |
| `GET /health` | `200` after first snapshot, `503` before it |
| `WS /stream` | Full `{ "type": "snapshot", ... }` on connection and collector updates |

When `API_KEY` is set, send `Authorization: Bearer <key>` (including for health), or `?token=<key>` for WebSocket.

```sh
curl -H "Authorization: Bearer <key>" http://127.0.0.1:8787/prices/GRAM
```

WebSocket: `ws://127.0.0.1:8787/stream?token=<key>`; use `wss://` behind HTTPS and reconnect with backoff.

Price endpoints return `503` until the first fetch. Prices live in memory; upstream failures retain the last snapshot marked stale. Check `stale` before displaying prices.

### Deploy

- **systemd (with root):** [deploy/harem-gold-api.service](deploy/harem-gold-api.service) expects a `harem-api` system user/group, `/usr/bin/node` (Node.js 22+), a checkout with `npm ci --omit=dev` at `/opt/harem-altin-api-REA`, and a `0600` `/etc/harem-gold-api/env` file before copying the unit to `/etc/systemd/system/`, reloading systemd, and enabling `harem-gold-api`.
- **systemd (without root):** [deploy/harem-gold-api.user.service](deploy/harem-gold-api.user.service) carries the setup steps in its comments. Run `sudo loginctl enable-linger "$USER"` once so it survives logout and starts at boot.

Keep access on a private network such as Tailscale, or use an HTTPS reverse proxy with `API_KEY` set. Keep keys server-side in public web apps.

### Sources and fallback

Doviz is the primary source. Its gold and currency pages are read by ordinary HTTP requests, without a login or token. Anlık is sampled independently even while Doviz is healthy, so a slow or failing Anlık request cannot delay Doviz. Prices switch as published; nothing is smoothed.

- Every quote carries `source` (`doviz` or `anlik`). The snapshot's `fallback` is true only while at least one Anlık quote is served; `primaryError` describes a Doviz failure or quiet page, or names the symbols served from Anlık. Existing fields and symbols keep their names.
- Quotes become `stale` after 5 minutes, or immediately if their provider time is unknown. Read `providerTimestamp` and each quote's `stale`, not `fetchedAt`, to judge its age. The date comes from each page's own Harem source line. A row clock later than that line belongs to the previous day; a missing date stays unknown. A Doviz row whose prices and clock time do not change keeps its first resolved day when the page date moves on. After a restart the true day of such a row cannot be known; it is dated from the page again and can look newer than it is. The currency page cannot borrow the gold page's date. The currency page currently publishes no date, so currency quotes have `providerTimestamp: null` and are always `stale: true`; treat them as stale reference prices.
- Newer quotes are retained per symbol, including through outages, quiet periods and older source responses. A recovering Doviz quote replaces a verified Anlık quote when its provider time catches up.
- Anlık can stand in for a missing, quiet or failing Doviz quote only after both its buy and sell prices have agreed with Doviz within 0.5%. Comparisons require fresh, dated quotes. There is no proof at startup. Proof expires after 30 minutes without a new comparison, and a price that diverges loses its proof. The service then retains the last Doviz quote with its actual time, marked `stale` when appropriate. Cached page fetches do not extend proof.
- `HAS` is calculated from the GRAM quote being served: buy = GRAM buy / 0.995 and sell = GRAM sell / 1.004. Exact decimal division is rounded half up to the kuruş before the service's multipliers. HAS then gets its own symbol multiplier (or the global multiplier), independently of GRAM's multiplier. It carries `calculated: true` and GRAM's source and provider time. Upstream HAS is never served.
- `ATA5` and `ATA5_ESKI` are not served. Other instruments without a Doviz counterpart cannot establish Anlık proof and are not served either.
- Doviz is requested at most every 15 seconds. Anlık is sampled at the collector's poll interval, with one request in flight at a time. An unchanged Anlık time-only quote keeps the day it was first resolved to; after a restart it still needs a new Doviz comparison to be served.

### Alert

With `GITHUB_TOKEN` and `GITHUB_REPO` set, the service opens one GitHub issue when it has been on the fallback source, or its quotes have been Stale, for more than 10 minutes, and closes it when quotes recover. Use a fine-grained token limited to that repo with the Issues read and write permission. Without a token the alert is disabled and the startup log says so.

### Multiplier

`PRICE_MULTIPLIER` scales buy/sell; `SYMBOL_MULTIPLIERS` overrides it per symbol.
Quotes keep `rawBuy`, `rawSell`, `raw` and the applied `multiplier`. Restart after changing settings.

### License

[MIT](LICENSE): free to use, modify and run, including commercially.

## Türkçe

**Kendi canlı Kapalıçarşı altın ve döviz API'niz. Her yerde barındırın, ücretsiz.**

Docker veya Node.js 22+ ile VPS, ev sunucusu ya da dizüstünde çalışır. Harem Altın fiyatlarını [doviz.com](https://altin.doviz.com/harem) sayfalarından alır; doğrulanmış [anlikaltinfiyatlari.com](https://anlikaltinfiyatlari.com) fiyatları yedek olabilir.

- Altın, gümüş ve başlıca dövizler, temiz JSON olarak.
- REST sorguları ve tam liste gönderen WebSocket güncellemeleri.
- Kendi fiyatlarınız için genel ve sembol bazında çarpanlar.
- Kaynak zaman damgası ve `stale` bayrağı; kesintide son fiyatlar korunur.
- Tek hafif toplayıcı; tarayıcı, hesap veya abonelik gerekmez.

### Hızlı başlangıç

Klonlama veya derleme yapmadan GitHub Container Registry'deki hazır `linux/amd64` konteyner imajını çalıştırın (`main` üzerindeki testler geçince tam commit SHA etiketiyle yayımlanır, hareketli etiket yoktur):

```sh
echo 'API_KEY=<anahtar>' > .env
docker run -d --name harem-gold-api \
  --restart unless-stopped \
  --env-file .env \
  -p 127.0.0.1:8787:8787 \
  ghcr.io/s10ege/harem-altin-api:<tam-commit-sha>
```

İmaj hiçbir ayar veya gizli anahtar içermez, yetkisiz `node` kullanıcısıyla çalışır ve `/health` için anahtarı komut satırına yazmadan konteyner ortamından (`API_KEY` veya `CONFIG_PATH`) okuyan yerleşik bir `HEALTHCHECK` içerir.

Ya da depoyu klonlayıp Docker ve Compose eklentisiyle yerel olarak derleyin:

```sh
git clone https://github.com/s10ege/harem-altin-api.git
cd harem-altin-api
cp .env.example .env # .env içinde API_KEY ayarlayın
docker compose up -d
```

Ya da klonlanan dizinde Node.js 22+ ile:

```sh
npm ci --omit=dev
node server.js
```

### Ayarlar ve API

Tüm ayarlar ve varsayılanlar [Configuration](#configuration) tablosundadır. Ortam değişkenleri JSON ayarlarından önceliklidir; dosya için `node server.js --config config.json` kullanın.
Docker Compose'da dış adres ve port `BIND_ADDRESS` / `BIND_PORT` ile ayarlanır; varsayılan `127.0.0.1:8787`. `docker run` ile `-p` kullanın.

[API tablosu](#api): `/prices` tüm fiyatları, `/prices/:symbol` tek fiyatı, `/health` durumu sunar; `/stream` WebSocket üzerinden tam liste gönderir.
`API_KEY` ayarlıysa tüm uç noktalar `Authorization: Bearer <anahtar>` ister; WebSocket için `?token=<anahtar>` da kullanılabilir.

```sh
curl -H "Authorization: Bearer <anahtar>" http://127.0.0.1:8787/prices/GRAM
```

WebSocket: `ws://127.0.0.1:8787/stream?token=<anahtar>`; HTTPS arkasında `wss://` kullanın, bağlantı kesilirse bekleyerek yeniden bağlanın.
İlk fiyatlar gelene kadar fiyat sorguları ve sağlık kontrolü `503` döner. Fiyatlar bellektedir; kaynak kesilirse son liste `stale` olarak sunulur. Gösterirken bu bayrağı kontrol edin.

### Dağıtım

- **systemd (root ile):** [deploy/harem-gold-api.service](deploy/harem-gold-api.service) birimi; `harem-api` sistem kullanıcısı/grubu, `/usr/bin/node` (Node.js 22+), `/opt/harem-altin-api-REA` dizininde `npm ci --omit=dev` kurulmuş kopya ve `0600` izinli `/etc/harem-gold-api/env` dosyası gerektirir; ardından birimi `/etc/systemd/system/` altına kopyalayıp systemd'yi yenileyin ve `harem-gold-api` servisini etkinleştirin.
- **systemd (root olmadan):** [deploy/harem-gold-api.user.service](deploy/harem-gold-api.user.service) dosyasının yorumlarında kurulum adımları yer alır. Oturum kapandıktan sonra ve açılışta çalışması için bir kez `sudo loginctl enable-linger "$USER"` çalıştırın.

Tailscale gibi özel bir ağ kullanın veya `API_KEY` ayarlayıp HTTPS ters vekil arkasında sunun. Herkese açık web uygulamalarında anahtarı sunucu tarafında tutun.

### Kaynak yedeği ve uyarı

Ana kaynak Doviz'dir. Altın ve döviz sayfaları giriş veya token olmadan normal HTTP istekleriyle okunur. Anlık, Doviz sağlıklıyken de bağımsız olarak okunur; yavaş veya hatalı Anlık isteği Doviz'i bekletmez. Fiyatlar kaynakta yayımlandığı gibi geçer, yumuşatılmaz.

- Her fiyatın `source` alanı (`doviz` veya `anlik`) vardır. Liste düzeyinde `fallback`, yalnızca en az bir Anlık fiyatı sunulurken `true` olur. `primaryError`, Doviz hatasını, güncel fiyat bulunmadığını veya Anlık'tan sunulan sembolleri belirtir. Mevcut alan ve sembol adları korunur.
- Fiyatlar 5 dakika sonra, kaynak zamanı bilinmiyorsa hemen `stale` olur. Yaş için `fetchedAt` yerine `providerTimestamp` ve her fiyatın `stale` alanına bakın. Tarih her sayfanın kendi Harem kaynak satırından okunur; satırdaki saat sayfanın saatinden ileriyse önceki güne aittir. Tarih yoksa tahmin edilmez. Fiyatları ve saati değişmeyen bir Doviz satırı, sayfanın tarihi ilerlese de ilk belirlenen gününü korur. Yeniden başlatmadan sonra böyle bir satırın gerçek günü bilinemez; tarihi yeniden sayfadan alınır ve fiyat olduğundan yeni görünebilir. Döviz sayfası altın sayfasının tarihini kullanmaz. Döviz sayfası şu anda tarih yayımlamadığı için döviz fiyatları `providerTimestamp: null` ve her zaman `stale: true` olarak sunulur; bunları güncel olmayan referans fiyatlar olarak değerlendirin.
- Her sembolde daha yeni fiyat korunur; kesinti, sessiz dönem veya eski kaynak yanıtı bunu geriye götürmez. Doviz geri geldiğinde, doğrulanmış Anlık fiyatının zamanına yetişince onun yerini alır.
- Anlık, eksik, eski veya hata veren Doviz fiyatının yerine ancak hem alış hem satış fiyatı Doviz ile %0,5 içinde uyuştuysa geçebilir. Karşılaştırma güncel ve tarihli fiyatlar gerektirir. Başlangıçta doğrulama yoktur. Yeni karşılaştırma olmadan doğrulama 30 dakikada biter; fiyat ayrışırsa doğrulaması kaldırılır. Son Doviz fiyatı gerçek zamanı ve gerektiğinde `stale` işaretiyle korunur. Önbellekteki sayfa doğrulamayı uzatmaz.
- `HAS`, sunulan GRAM fiyatından hesaplanır: alış = GRAM alış / 0,995, satış = GRAM satış / 1,004. Kesin ondalık bölme sonucu yarım kuruş yukarı yuvarlanır; ardından HAS'ın sembol çarpanı veya genel çarpan uygulanır. GRAM'ın çarpanı bu hesabı etkilemez. HAS `calculated: true` işaretiyle, GRAM'ın kaynak ve zamanını taşır. Kaynaktan gelen HAS kullanılmaz.
- `ATA5` ve `ATA5_ESKI` sunulmaz. Doviz karşılığı olmayan diğer semboller de Anlık doğrulaması alamaz ve sunulmaz.
- Doviz en sık 15 saniyede bir okunur. Anlık, toplayıcının sorgu aralığında ve aynı anda tek istekle okunur. Değişmeyen, yalnızca saat içeren Anlık fiyatı ilk belirlenen gününü korur; yeniden başlatmadan sonra sunulması için yeni Doviz karşılaştırması gerekir.

`GITHUB_TOKEN` ve `GITHUB_REPO` (`sahip/depo`) ayarlıysa servis yedekte ya da `stale` durumda 10 dakikadan uzun kalırsa o depoda bir issue açar, fiyatlar düzelince kapatır. Token yoksa uyarı kapalıdır.

### Çarpan ve lisans

`PRICE_MULTIPLIER` alış/satışı çarpar; `SYMBOL_MULTIPLIERS` sembol bazında bu değeri değiştirir.
`rawBuy`, `rawSell`, `raw` ve uygulanan `multiplier` korunur. Ayar değişikliğinden sonra yeniden başlatın.

[MIT](LICENSE): ticari kullanım dahil ücretsiz kullanım, değiştirme ve çalıştırma.
