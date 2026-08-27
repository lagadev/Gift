# PaidGift — Telegram Mini App

Stack: Cloudflare Workers (API) + D1 (database) + a single static Mini App (`index.html`). No admin UI — admin actions go through the Worker's `/api/admin/*` routes, protected by an `ADMIN_SECRET`.

## 1. Bot setup
1. In @BotFather: create/confirm your bot — **@PaidGiftBot**.
2. Set the Mini App URL (Bot Settings → Menu Button, or `/newapp`) to wherever you host `index.html`.
3. Add the bot as an **admin** of `@paidgiftnews` (or whatever channel you force-join) — `getChatMember` fails otherwise.

## 2. Cloudflare setup
```bash
npm install -g wrangler
wrangler login

wrangler d1 create gift-app-db
# copy the printed database_id into wrangler.toml

wrangler d1 execute gift-app-db --file=./schema.sql --remote
```

`wrangler.toml`:
```toml
name = "gift-app-worker"
main = "worker.js"
compatibility_date = "2024-01-01"

[[d1_databases]]
binding = "DB"
database_name = "gift-app-db"
database_id = "PASTE_YOUR_ID_HERE"
```

Secrets:
```bash
wrangler secret put BOT_TOKEN       # from @BotFather
wrangler secret put ADMIN_SECRET    # long random string — your own admin password
```

Deploy:
```bash
wrangler deploy
```
You'll get `https://gift-app-worker.YOURNAME.workers.dev`. Put that URL into `index.html`:
```js
const API = "https://gift-app-worker.YOURNAME.workers.dev";
```

## 3. Host the static file
Cloudflare Pages, Workers assets, or any static host works. You need:
```
index.html
gift/
  jolly-chimp.gif
  jack-in-the-box.gif
  pool-float.gif
  mood-pack.gif
  trojan-horse.gif
  timeless-book.gif
  surge-board.gif
  khabibs-papakha.gif
  artisan-brick.gif
  durovs-glasses.gif
```
Each filename must exactly match the `slug` column in `gifts` (see `schema.sql`).

## 4. Ad network
Already wired to **libtl.com**, zone `11664645`:
```html
<script src='//libtl.com/sdk.js' data-zone='11664645' data-sdk='show_11664645'></script>
```
`index.html` calls `show_11664645()` and reports the real elapsed watch time to `/api/ad-watched`. The **server** re-checks that duration ≥ `min_ad_seconds` (10s default) before counting it — the client can't fake a faster unlock.

## 5. Gift catalog (already seeded in `schema.sql`)

| Tier | Gift | ★ Value | Odds weight | Ads to unlock |
|---|---|---|---|---|
| 1× | Jolly Chimp | 200 | 50 | 5 |
| 1× | Jack-in-the-Box | 300 | 35 | 6 |
| 1× | Pool Float | 300 | 35 | 6 |
| 1× | Mood Pack | 500 | 20 | 8 |
| 1× | Trojan Horse | 500 | 20 | 8 |
| 10× | Timeless Book | 1,000 | 15 | 12 |
| 10× | Surge Board | 2,500 | 6 | 20 |
| 10× | Khabib's Papakha | 2,900 | 5 | 22 |
| 100× | Artisan Brick | 5,000 | 3 | 30 |
| 100× | Durov's Glasses | 30,000 | 1 | 50 |

Odds and ad requirements scale roughly with each gift's star value — cheaper items are common and unlock fast, Durov's Glasses is rare and takes the most ad views. Edit any of these directly with SQL or the admin API below.

## 6. Managing things without a UI
Every admin action is a plain HTTP call — use `curl`, Postman, or a shortcut app:

```bash
# List gifts
curl -H "Authorization: Bearer $ADMIN_SECRET" \
  https://gift-app-worker.YOURNAME.workers.dev/api/admin/gifts

# Edit a gift's odds/ads-required
curl -X PUT -H "Authorization: Bearer $ADMIN_SECRET" -H "Content-Type: application/json" \
  -d '{"name":"Jolly Chimp","slug":"jolly-chimp","tier":"1x","weight":40,"ads_required":6,"active":1,"sort_order":1}' \
  https://gift-app-worker.YOURNAME.workers.dev/api/admin/gifts/1

# See unlocked-but-unclaimed gifts
curl -H "Authorization: Bearer $ADMIN_SECRET" \
  https://gift-app-worker.YOURNAME.workers.dev/api/admin/claims

# Mark a gift as claimed after you've actually sent it
curl -X POST -H "Authorization: Bearer $ADMIN_SECRET" \
  https://gift-app-worker.YOURNAME.workers.dev/api/admin/claims/7/mark-claimed

# Update global settings (channel, ad seconds, admin contact, etc.)
curl -X POST -H "Authorization: Bearer $ADMIN_SECRET" -H "Content-Type: application/json" \
  -d '{"admin_contact":"@your_real_admin_handle"}' \
  https://gift-app-worker.YOURNAME.workers.dev/api/admin/settings
```

## 7. Before you launch
- `admin_contact` is a placeholder (`@your_admin_username`) — set it to a Telegram handle you actually monitor; the whole claim flow ends there.
- Odds are yours to set, but keep them sustainable at your expected traffic — don't promise Durov's Glasses at odds you can't fulfill.
- Rotate `ADMIN_SECRET` and `BOT_TOKEN` if either is ever pasted somewhere outside a secrets manager (chat, screenshots, public repos).
