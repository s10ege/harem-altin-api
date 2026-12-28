# Harem Altin API

[English](#english) · [Türkçe](#türkçe)

## English

**Your own live Kapalıçarşı gold and currency API. Self-host anywhere, free.**

Run on a VPS, home server or laptop with Docker or Node.js 22+. Prices come from the public [anlikaltinfiyatlari.com](https://anlikaltinfiyatlari.com) feed of Harem Altın prices, with an automatic fallback to the Harem prices republished by [doviz.com](https://altin.doviz.com/harem).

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
| `BIND_ADDRESS` / `BIND_PORT` | - | `127.0.0.1` / `8787` | Docker host address/port instead of `HOST`/`PORT` |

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

Prices come from the Anlık relay. When it fails, or answers with only Stale quotes, the service falls back to the Harem prices republished on doviz.com and returns to Anlık as soon as it recovers. Prices jump as published when the source switches; nothing is smoothed.

- Every quote carries `source` (`anlik` or `doviz`); the snapshot has `source` for the source now serving, `fallback` (`true` on the backup) and `primaryError`. Existing fields and symbols keep their names.
- doviz.com covers most instruments, not `HAS`, `XAUXAG`, `ATA5`, `ATA5_ESKI`, `XAGUSD`, `GUMUSUSD`, `JODTRY` and `KWDTRY`. Those keep their last Anlık price and turn `stale` after the freshness limit.
- A quote that stops changing keeps its real age, even when the source sends only a time of day. After a restart there is no earlier quote to compare with, so such a quote is dated to the latest day its time allows: one that stopped on an earlier day can read as fresh once, for a few minutes around that time, and then only ages.
- doviz.com is polled at most every 15 seconds, and only while the primary is unhealthy.

### Alert

With `GITHUB_TOKEN` and `GITHUB_REPO` set, the service opens one GitHub issue when it has been on the fallback source, or its quotes have been Stale, for more than 10 minutes, and closes it when quotes recover. Use a fine-grained token limited to that repo with the Issues read and write permission. Without a token the alert is disabled and the startup log says so.

### Multiplier

`PRICE_MULTIPLIER` scales buy/sell; `SYMBOL_MULTIPLIERS` overrides it per symbol.
Quotes keep `rawBuy`, `rawSell`, `raw` and the applied `multiplier`. Restart after changing settings.

### License

[MIT](LICENSE): free to use, modify and run, including commercially.

## Türkçe

**Kendi canlı Kapalıçarşı altın ve döviz API'niz. Her yerde barındırın, ücretsiz.**

Docker veya Node.js 22+ ile VPS, ev sunucusu ya da dizüstünde çalışır. Harem Altın fiyatlarını yayımlayan [anlikaltinfiyatlari.com](https://anlikaltinfiyatlari.com) akışını kullanır.

- Altın, gümüş ve başlıca dövizler, temiz JSON olarak.
- REST sorguları ve tam liste gönderen WebSocket güncellemeleri.
- Kendi fiyatlarınız için genel ve sembol bazında çarpanlar.
- Kaynak zaman damgası ve `stale` bayrağı; kesintide son fiyatlar korunur.
- Tek hafif toplayıcı; tarayıcı, hesap veya abonelik gerekmez.

### Hızlı başlangıç

Klonlama veya derleme yapmadan GitHub Container Registry'deki hazır `linux/amd64` konteyner imajını çalıştırın (`main` üzerindeki testler geçince tam commit SHA etiketiyle yayımlanır, hareketli etiket yoktur):

```sh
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
Docker'da dış adres ve port `BIND_ADDRESS` / `BIND_PORT` ile ayarlanır; varsayılan `127.0.0.1:8787`.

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

Anlık kaynağı hata verirse ya da yalnızca eski (`stale`) fiyat dönerse servis, doviz.com'da yayımlanan Harem fiyatlarına geçer; Anlık düzelince geri döner. Her fiyatta `source` alanı (`anlik` veya `doviz`) vardır; liste düzeyinde `fallback` yedeğe geçildiğini gösterir. doviz.com'da olmayan semboller (`HAS` gibi) son Anlık fiyatını korur ve süre dolunca `stale` olur.
Değişmeyen fiyat, kaynak yalnızca saat gönderse bile gerçek yaşını korur. Yeniden başlatmadan sonra karşılaştıracak önceki fiyat olmadığından böyle bir fiyat, saatinin izin verdiği en son güne yazılır: önceki bir günde durmuş fiyat o saat civarında bir kez, birkaç dakika güncel görünebilir, sonra yalnızca yaşlanır.
`GITHUB_TOKEN` ve `GITHUB_REPO` (`sahip/depo`) ayarlıysa servis yedekte ya da `stale` durumda 10 dakikadan uzun kalırsa o depoda bir issue açar, fiyatlar düzelince kapatır. Token yoksa uyarı kapalıdır.

### Çarpan ve lisans

`PRICE_MULTIPLIER` alış/satışı çarpar; `SYMBOL_MULTIPLIERS` sembol bazında bu değeri değiştirir.
`rawBuy`, `rawSell`, `raw` ve uygulanan `multiplier` korunur. Ayar değişikliğinden sonra yeniden başlatın.

[MIT](LICENSE): ticari kullanım dahil ücretsiz kullanım, değiştirme ve çalıştırma.
