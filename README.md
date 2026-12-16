# Harem Gold-Price API

**Your own real-time Kapalıçarşı gold and currency price API, self-hosted in minutes. Free.**

[English](#english) · [Türkçe](#türkçe)

---

## English

Harem Gold-Price API is a small Node.js service that streams live Harem Altın gold and FX prices into your own apps. One collector tracks the market for you; your apps read clean JSON over REST or get pushed updates over WebSocket. Run it on a VPS, a home server, a mini PC or a laptop. No browser, no account, no subscription.

- **Live prices** for gram gold, has altın, çeyrek, yarım, tam, ata, gremse, 14 and 22 ayar, ons, silver and major currencies against TRY.
- **REST and WebSocket**: poll `GET /prices`, or subscribe to `/stream` and get a full snapshot on every change.
- **Built-in history**: every price change is recorded in a local SQLite database and queryable by symbol and time range.
- **Your own pricing**: apply a global multiplier for calibration or markup, with per-symbol overrides for coins.
- **Honest freshness**: every quote carries the provider timestamp, its age and a `stale` flag; if the upstream feed drops, you keep the last known prices, clearly marked.
- **Lightweight**: one process, one dependency (`ws`), about 50-80 MB of RAM. Needs only Node.js.
- **Private by default**: binds to `127.0.0.1`, with an optional API key for everything.

### How it works

```
anlikaltinfiyatlari.com feed ──► collector ──► SQLite history
   (public Harem prices)            │
                                    ├──► REST   /prices, /history, /health
                                    └──► WS     /stream ──► your apps
```

A single collector polls the public price feed of [anlikaltinfiyatlari.com](https://anlikaltinfiyatlari.com), which republishes Harem Altın's Kapalıçarşı prices, every 3 seconds (never faster than once per second, matching the feed's own cache). It parses each quote, applies your multipliers, records changes in SQLite and pushes the new snapshot to every connected WebSocket client. Your apps talk only to your own API, so one polite poller serves any number of clients. On upstream errors the collector backs off exponentially and keeps serving the last snapshot.

### Quickstart

You need [Node.js](https://nodejs.org) 22.13 or newer (the service uses the built-in `node:sqlite`).

```sh
git clone https://github.com/s10ege/harem-altin-api-REA.git harem-gold-api
cd harem-gold-api
npm ci --omit=dev
node server.js
```

In another terminal:

```sh
curl -s http://127.0.0.1:8787/prices/GRAM
```

```json
{
  "source": "anlik",
  "upstreamSource": "HA",
  "fetchedAt": "2026-12-16T22:24:08.581Z",
  "fetchAgeMs": 2674,
  "stale": false,
  "staleAfterMs": 60000,
  "upstreamOk": true,
  "lastError": null,
  "price": {
    "symbol": "GRAM",
    "buy": 6055.04,
    "sell": 6147.23,
    "rawBuy": 6055.04,
    "rawSell": 6147.23,
    "multiplier": 1,
    "percent": -0.74,
    "raw": { "alis": "6055.04", "satis": "6147.23", "zaman": "01:24:06", "percent": "-0.74" },
    "providerTimestamp": "2026-12-16T22:24:06.000Z",
    "providerTimestampRaw": "01:24:06",
    "ageMs": 5255,
    "stale": false
  }
}
```

The first snapshot arrives a few seconds after start; until then price endpoints return `503`. Run `node server.js --help` for all options.

### Configuration

Settings come from environment variables, an optional JSON file, or both; environment variables win. To use a file, copy `config.example.json` to `config.json` (gitignored) and start with `node server.js --config config.json` or `CONFIG_PATH=config.json`.

| Env var | JSON key | Default | Description |
| --- | --- | --- | --- |
| `CONFIG_PATH` | - | unset | Path to a JSON config file (same as `--config <path>`) |
| `HOST` | `host` | `127.0.0.1` | Bind address, e.g. your Tailscale IP |
| `PORT` | `port` | `8787` | Listen port |
| `POLL_INTERVAL_MS` | `pollIntervalMs` | `3000` | Upstream poll interval in ms, minimum `1000` |
| `DB_PATH` | `dbPath` | `./data/prices.sqlite` | SQLite history file; its directory is created automatically |
| `API_KEY` | `apiKey` | empty | Shared secret; when set, every endpoint requires it |
| `PRICE_MULTIPLIER` | `multiplier` | `1.0` | Default factor (`> 0`) applied to `buy` and `sell` |
| `SYMBOL_MULTIPLIERS` | `symbolMultipliers` | `{}` | Per-symbol factors as a JSON object, e.g. `{"CEYREK":1.008}` |

Generate a strong API key with:

```sh
node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))'
```

### API reference

All responses are JSON with `Cache-Control: no-store`. Prices are numbers; the untouched upstream strings stay in `raw`.

**Authentication.** When `API_KEY` is set, REST requests (including `/health`) need `Authorization: Bearer <key>`, and WebSocket connections send the same header or, for clients that cannot set headers (such as browsers), `?token=<key>`. Missing or wrong keys get `401`.

#### `GET /prices`

The latest snapshot of every instrument. `prices` is an object keyed by symbol; each entry has the fields shown in the quickstart example. Top-level fields: `source`, `upstreamSource`, `fetchedAt`, `fetchAgeMs`, `stale`, `staleAfterMs`, `staleCount`, `upstreamOk`, `lastError`, `count`.

A quote is `stale` when its provider timestamp is more than 60 seconds old. The snapshot is `stale` when the upstream is failing, the last fetch is older than 60 seconds, or every quote is stale. Returns `503` only before the first snapshot; after that, upstream failures keep the last snapshot with `stale: true`, `upstreamOk: false` and `lastError`.

Symbols include `GRAM`, `HAS`, `AYAR14`, `AYAR22`, `CEYREK`, `CEYREK_ESKI`, `YARIM`, `YARIM_ESKI`, `TEK`, `TEK_ESKI`, `ATA`, `ATA_ESKI`, `ATA5`, `ATA5_ESKI`, `GREMSE`, `GREMSE_ESKI`, `ONS`, `USDKG`, `EURKG`, `XAUXAG`, `GUMUSTRY`, `GUMUSUSD`, `XAGUSD`, `USDTRY`, `EURTRY`, `GBPTRY`, `CHFTRY` and other `xxxTRY` pairs. The exact list follows the upstream feed; read it from `/prices`.

```sh
curl -s -H "Authorization: Bearer $API_KEY" http://127.0.0.1:8787/prices
```

#### `GET /prices/:symbol`

One instrument (case-insensitive), wrapped with the snapshot's freshness fields as in the quickstart example. The top-level `stale` is true when either the quote or the feed is stale. Unknown symbols return `404`.

#### `GET /history?symbol=&from=&to=&limit=`

Recorded ticks from the local database, oldest to newest.

- `symbol`: optional, case-insensitive; omit for all symbols.
- `from`, `to`: optional; `YYYY-MM-DD` (whole UTC days) or ISO-8601 with a timezone, e.g. `2026-12-16T09:00:00+03:00`.
- `limit`: `1` to `10000`, default `1000`. You get the most recent `limit` ticks in the range, and `truncated: true` when older ones were left out; narrow the range to reach them.

```sh
curl -s -H "Authorization: Bearer $API_KEY" \
  'http://127.0.0.1:8787/history?symbol=CEYREK&from=2026-12-16&limit=500'
```

Each tick holds `symbol`, `buy`, `sell`, `rawBuy`, `rawSell`, `multiplier`, `raw`, `providerTimestamp` and `ingestedAt` (when it was recorded; `from` and `to` filter on this time).

#### `GET /health`

`200` with `{ "ok": true, "hasSnapshot": true, "upstreamOk": ..., "stale": ..., ... }` once the first snapshot is loaded, `503` before that. When `API_KEY` is set, health checks must send the key too.

#### `WS /stream`

Sends `{ "type": "snapshot", ... }` right after connecting and again on every collector update, including when the feed turns stale or recovers. The rest of the frame has the same shape as `GET /prices`, so each frame is a complete replacement: no deltas to merge.

```js
// Node.js (npm i ws); in a browser use the built-in WebSocket with ?token=
import WebSocket from 'ws';

const ws = new WebSocket('ws://127.0.0.1:8787/stream', {
  headers: { Authorization: `Bearer ${process.env.API_KEY}` },
});
ws.on('message', data => {
  const snapshot = JSON.parse(data);
  const gram = snapshot.prices.GRAM;
  console.log(`GRAM buy ${gram.buy} sell ${gram.sell}${snapshot.stale ? ' (stale)' : ''}`);
});
```

```js
// Browser
const ws = new WebSocket(`wss://gold.example.com/stream?token=${encodeURIComponent(API_KEY)}`);
ws.onmessage = event => render(JSON.parse(event.data).prices);
```

Reconnect with a short backoff when the connection drops.

### Price multiplier

The multiplier lets your API return the prices you actually quote. Use it to calibrate against your reference shop, or to add a margin.

- `PRICE_MULTIPLIER` scales `buy` and `sell` of every symbol. `1.004724` turns `6350` into `6380`.
- `SYMBOL_MULTIPLIERS` overrides individual symbols, since coins often carry a different premium than bars, e.g. `{"CEYREK":1.008,"YARIM":1.006,"ATA":1.005}`.

Every quote and history tick keeps the adjusted values (`buy`, `sell`), the original values (`rawBuy`, `rawSell`, `raw`) and the `multiplier` used, so you can compare and retune at any time. Changing multipliers needs a restart and affects only new ticks.

### History

The collector writes a tick whenever a symbol's quote or provider timestamp changes, and keeps everything: there is no automatic pruning. At the default 3-second poll, expect roughly 150-200 MB per day on weekdays (weekends are much quieter). Watch the disk on small machines, and point `DB_PATH` at a volume with room to grow. The database runs in WAL mode, so history queries do not hold up the collector.

### Deploy anywhere

Any Linux machine with Node.js 22.13+ works: a cloud VPS, a home server, a Raspberry Pi-class mini PC. Pick one of the two systemd units in `deploy/`.

#### System-wide unit (with root)

`deploy/harem-gold-api.service` runs as a dedicated `harem-api` user with a hardened sandbox, using `/usr/bin/node` (install Node system-wide from your distribution or NodeSource; a Node under a home directory is not visible to it). Settings come from `/etc/harem-gold-api/env`.

```sh
sudo git clone https://github.com/s10ege/harem-altin-api-REA.git /opt/harem-altin-api-REA
cd /opt/harem-altin-api-REA && sudo npm ci --omit=dev
sudo useradd --system --no-create-home --shell /usr/sbin/nologin harem-api
sudo mkdir -p /etc/harem-gold-api /var/lib/harem-gold-api
sudo install -m 600 /dev/null /etc/harem-gold-api/env
sudoedit /etc/harem-gold-api/env   # HOST=..., PORT=8787, API_KEY=..., optional multipliers
sudo chown harem-api:harem-api /var/lib/harem-gold-api
sudo cp deploy/harem-gold-api.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now harem-gold-api
sudo systemctl status harem-gold-api
```

History is stored in `/var/lib/harem-gold-api/prices.sqlite`. To use a JSON config instead of the env file, follow the comment in the unit.

#### User unit (no root needed to run)

`deploy/harem-gold-api.user.service` runs under your own account from `~/apps/harem-gold-api`, with settings in `~/.config/harem-gold-api/env`. It suits Node installed with a version manager such as mise, nvm or fnm.

```sh
git clone https://github.com/s10ege/harem-altin-api-REA.git ~/apps/harem-gold-api
( cd ~/apps/harem-gold-api && npm ci --omit=dev )

mkdir -p -m 700 ~/.config/harem-gold-api
( umask 077 && cat > ~/.config/harem-gold-api/env <<EOF
HOST=127.0.0.1
PORT=8787
API_KEY=$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))')
EOF
)

mkdir -p ~/.config/systemd/user
cp ~/apps/harem-gold-api/deploy/harem-gold-api.user.service ~/.config/systemd/user/harem-gold-api.service
# Set ExecStart's node path to the output of `which node` (or `mise which node`)
systemctl --user daemon-reload

# Keep it running after you log out and start it at boot (needs sudo once)
sudo loginctl enable-linger "$USER"

systemctl --user enable --now harem-gold-api
systemctl --user status harem-gold-api
```

History is stored in `~/apps/harem-gold-api/data/prices.sqlite`. Logs: `journalctl --user -u harem-gold-api -f`.

#### Exposure and security

- **Best: keep it private.** Bind `HOST` to `127.0.0.1` for apps on the same machine, or to the machine's [Tailscale](https://tailscale.com) or WireGuard address so only your own devices reach it. Never bind `0.0.0.0` on a public interface.
- **Public access:** keep the service on `127.0.0.1`, set `API_KEY`, and put a TLS reverse proxy in front. With [Caddy](https://caddyserver.com), which fetches certificates automatically:

  ```
  gold.example.com {
      reverse_proxy 127.0.0.1:8787
  }
  ```

  nginx works the same way; forward the `Upgrade` and `Connection` headers so `/stream` works:

  ```nginx
  location / {
      proxy_pass http://127.0.0.1:8787;
      proxy_http_version 1.1;
      proxy_set_header Upgrade $http_upgrade;
      proxy_set_header Connection "upgrade";
  }
  ```

- Keep the env or config file readable only by the service user (mode `600`), since it holds the API key.

#### Updating

```sh
cd /opt/harem-altin-api-REA && sudo git pull && sudo npm ci --omit=dev && sudo systemctl restart harem-gold-api
# user unit:
cd ~/apps/harem-gold-api && git pull && npm ci --omit=dev && systemctl --user restart harem-gold-api
```

### Use it in your app

Read prices from your own server, not from the upstream feed:

- **Dashboards, bots, scripts:** poll `GET /prices` every few seconds, or `GET /prices/GRAM` for a single value.
- **Live UIs:** open `/stream` once and re-render on each frame; each frame is the complete snapshot.
- **Charts:** load `GET /history?symbol=...&from=...` for the initial series, then append live frames.
- Show a "prices may be delayed" hint whenever `stale` is true, and keep the API key on your backend for public web apps (proxy the calls through it).

#### Prompt for coding agents

Paste this into Claude Code, Codex, Gemini or any coding agent working in your app's repository, and fill in the first two lines:

```text
My app needs live Turkish gold and FX prices from my self-hosted Harem Gold-Price API.
Base URL: <https://gold.example.com or http://100.x.y.z:8787>
API key: read it from the environment variable HAREM_API_KEY; never hard-code or log it.

API contract:
- REST: send "Authorization: Bearer <key>". GET /prices returns
  { stale, upstreamOk, fetchedAt, prices: { <SYMBOL>: { symbol, buy, sell, percent,
  providerTimestamp, stale, ... } } }. GET /prices/<SYMBOL> returns { stale, price: {...} }.
  Symbols include GRAM, HAS, CEYREK, YARIM, TEK, ATA, AYAR22, ONS, USDTRY, EURTRY.
  503 means no data yet; retry shortly.
- History: GET /history?symbol=<SYMBOL>&from=<YYYY-MM-DD or ISO-8601>&to=...&limit=<=10000
  returns { ticks: [...] } oldest to newest, with truncated: true if older ticks were cut.
- Live: WebSocket <base>/stream (wss:// for https), auth via the same header or ?token=<key>.
  Every message is { type: "snapshot", ...same shape as GET /prices } and replaces the
  previous state completely. Reconnect with backoff on close.
- Prices are numbers, mostly in TRY; ounce and per-kg symbols (ONS, XAGUSD, GUMUSUSD,
  USDKG, EURKG) are in USD or EUR. Show a "delayed" indicator when
  stale is true.

Task: add a small, typed price client module following this repo's conventions, wire it
into <the screen/feature>, keep the key server-side if this is a browser app, and add tests
that mock the API responses above.
```

### Development

```sh
npm ci
npm test
```

Tests run offline against local servers. The code is small and dependency-light:

- `src/sources/anlik.js` - upstream feed client and parser (decimal parsing, Europe/Istanbul timestamps). New sources implement the same `{ name, fetchSnapshot(signal) }` contract.
- `src/collector.js` - single-flight polling loop with backoff and freshness tracking.
- `src/multiplier.js` - multiplier validation and math.
- `src/store.js` - SQLite history (`node:sqlite`, WAL).
- `src/app.js`, `server.js` - HTTP and WebSocket server and entrypoint.

### Fair use

The collector reads publicly published prices with one request every few seconds, honoring the feed's 1-second cache, backing off on errors and never sending parallel requests. Please keep that politeness: run one collector and let your apps share it rather than pointing each app at the upstream feed.

---

## Türkçe

**Kendi sunucunuzda çalışan, gerçek zamanlı Kapalıçarşı altın ve döviz fiyat API'niz. Dakikalar içinde kurulur, ücretsizdir.**

Harem Gold-Price API, Harem Altın'ın canlı altın ve döviz fiyatlarını kendi uygulamalarınıza taşıyan küçük bir Node.js servisidir. Tek bir toplayıcı piyasayı sizin yerinize takip eder; uygulamalarınız REST üzerinden temiz JSON okur ya da WebSocket ile anlık güncelleme alır. VPS'te, evdeki sunucuda, mini PC'de veya dizüstünüzde çalıştırabilirsiniz. Tarayıcı, hesap veya abonelik gerekmez.

- **Canlı fiyatlar:** gram altın, has altın, çeyrek, yarım, tam, ata, gremse, 14 ve 22 ayar, ons, gümüş ve TL karşısında başlıca dövizler.
- **REST ve WebSocket:** `GET /prices` ile sorgulayın ya da `/stream`'e bağlanıp her değişimde tam fiyat listesini alın.
- **Dahili geçmiş:** her fiyat değişimi yerel bir SQLite veritabanına kaydedilir; sembol ve tarih aralığıyla sorgulanır.
- **Kendi fiyatlandırmanız:** kalibrasyon veya kâr marjı için genel bir çarpan, sikkeler için sembol bazında ayrı çarpanlar.
- **Şeffaf güncellik:** her fiyat, kaynak zaman damgasını, yaşını ve `stale` (bayat) bayrağını taşır; kaynak kesilirse son bilinen fiyatlar açıkça işaretlenerek sunulmaya devam eder.
- **Hafif:** tek süreç, tek bağımlılık (`ws`), yaklaşık 50-80 MB RAM. Yalnızca Node.js gerekir.
- **Varsayılan olarak gizli:** `127.0.0.1` adresinde dinler; isteğe bağlı API anahtarı tüm uç noktaları korur.

### Nasıl çalışır

Tek bir toplayıcı, Harem Altın'ın Kapalıçarşı fiyatlarını yayınlayan [anlikaltinfiyatlari.com](https://anlikaltinfiyatlari.com) sitesinin herkese açık fiyat akışını 3 saniyede bir okur (kaynağın kendi önbelleğine uygun olarak hiçbir zaman saniyede birden sık değil). Fiyatları ayrıştırır, çarpanlarınızı uygular, değişimleri SQLite'a yazar ve yeni listeyi bağlı tüm WebSocket istemcilerine iletir. Uygulamalarınız yalnızca kendi API'nizle konuşur; böylece tek bir nazik toplayıcı istediğiniz kadar istemciye hizmet verir. Kaynak hata verirse toplayıcı bekleme süresini artırarak yeniden dener ve son fiyatları sunmaya devam eder.

### Hızlı başlangıç

[Node.js](https://nodejs.org) 22.13 veya üzeri gerekir.

```sh
git clone https://github.com/s10ege/harem-altin-api-REA.git harem-gold-api
cd harem-gold-api
npm ci --omit=dev
node server.js
```

Başka bir terminalde:

```sh
curl -s http://127.0.0.1:8787/prices/GRAM
```

İlk fiyatlar başlatmadan birkaç saniye sonra gelir; o zamana kadar fiyat uç noktaları `503` döner. Tüm seçenekler için `node server.js --help`.

### Ayarlar

Ayarlar ortam değişkenlerinden, isteğe bağlı bir JSON dosyasından veya ikisinden birden okunur; ortam değişkenleri önceliklidir. Tüm değişkenler ve varsayılanlar için [Configuration](#configuration) tablosuna bakın. En önemlileri:

- `HOST`, `PORT`: dinlenecek adres ve port (varsayılan `127.0.0.1:8787`).
- `API_KEY`: ayarlanırsa REST istekleri (`/health` dahil) `Authorization: Bearer <anahtar>` başlığı ister; WebSocket aynı başlığı veya `?token=<anahtar>` parametresini kabul eder.
- `PRICE_MULTIPLIER`: tüm alış ve satış fiyatlarına uygulanan çarpan (ör. `1.004724`, `6350`'yi `6380` yapar).
- `SYMBOL_MULTIPLIERS`: sembol bazında çarpanlar, ör. `{"CEYREK":1.008,"ATA":1.005}`. Ayarlanmış değerler (`buy`, `sell`) ile orijinal değerler (`rawBuy`, `rawSell`, `raw`) her zaman birlikte döner.
- `DB_PATH`: geçmişin tutulduğu SQLite dosyası.

### API

- `GET /prices`: tüm enstrümanların son fiyatları; `prices` nesnesi sembole göre anahtarlanır.
- `GET /prices/:sembol`: tek enstrüman (büyük/küçük harf duyarsız).
- `GET /history?symbol=&from=&to=&limit=`: kayıtlı fiyat değişimleri, eskiden yeniye. `from`/`to` için `YYYY-MM-DD` veya saat dilimli ISO-8601.
- `GET /health`: ilk fiyatlar yüklendiyse `200`, öncesinde `503`.
- `WS /stream`: bağlanır bağlanmaz ve her güncellemede `{ "type": "snapshot", ... }` mesajı gönderir; her mesaj tam listedir.

Ayrıntılı alanlar ve JavaScript örnekleri için [API reference](#api-reference) bölümüne bakın.

### Geçmiş

Toplayıcı, bir sembolün fiyatı veya kaynak zaman damgası her değiştiğinde kayıt ekler ve hiçbir kaydı otomatik silmez. Varsayılan 3 saniyelik sorgulamada hafta içi günde yaklaşık 150-200 MB yer tutar (hafta sonları çok daha az). Küçük makinelerde diski takip edin.

### Her yerde çalıştırın

Node.js 22.13+ olan her Linux makine uygundur: bulut VPS, ev sunucusu, mini PC. `deploy/` klasöründe iki systemd birimi vardır:

- **Sistem birimi (root ile):** `deploy/harem-gold-api.service`, ayrı bir `harem-api` kullanıcısıyla, `/usr/bin/node` kullanarak ve ayarları `/etc/harem-gold-api/env` dosyasından okuyarak çalışır.
- **Kullanıcı birimi (çalıştırmak için root gerekmez):** `deploy/harem-gold-api.user.service`, kendi hesabınızla `~/apps/harem-gold-api` dizininden çalışır ve ayarları `~/.config/harem-gold-api/env` dosyasından okur. `ExecStart` satırındaki node yolunu `which node` çıktısıyla değiştirin. Oturumu kapattıktan sonra da çalışması ve açılışta başlaması için bir kez `sudo loginctl enable-linger "$USER"` çalıştırın.

Adım adım komutlar [Deploy anywhere](#deploy-anywhere) bölümündedir.

**Güvenlik:** En iyisi servisi gizli tutmaktır: `HOST` değerini `127.0.0.1` ya da makinenin Tailscale veya WireGuard adresi yapın; herkese açık bir arayüzde asla `0.0.0.0` kullanmayın. İnternetten erişim gerekiyorsa servisi `127.0.0.1`'de bırakın, `API_KEY` ayarlayın ve önüne TLS sağlayan bir ters vekil sunucu (Caddy veya nginx) koyun.

### Uygulamanıza bağlayın

Fiyatları kaynaktan değil, kendi sunucunuzdan okuyun: basit kullanımlar için `GET /prices` sorgulayın, canlı ekranlar için `/stream`'e bağlanın, grafikler için `/history` ile başlayıp canlı mesajları ekleyin. `stale` true olduğunda "fiyatlar gecikmeli olabilir" uyarısı gösterin ve herkese açık web uygulamalarında API anahtarını sunucu tarafında tutun. Kodlama ajanınıza (Claude Code, Codex, Gemini) yapıştırabileceğiniz hazır komut için [Prompt for coding agents](#prompt-for-coding-agents) bölümüne bakın.
