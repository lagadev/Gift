# PaidGift — Telegram Mini App (single Cloudflare Worker deploy)

One Worker serves everything: the `/api/*` backend AND the static Mini App
(`public/index.html`, `public/gift/*.gif`) via Cloudflare's built-in static
assets binding. One `wrangler deploy`, one domain, no separate Pages project.

```
gift-app/
├── wrangler.toml      <- ties it all together
├── worker.js          <- API (/api/*) + falls through to static assets
├── schema.sql         <- D1 schema + gift catalog
└── public/
    ├── index.html     <- the Mini App itself
    └── gift/
        ├── jolly-chimp.gif
        ├── jack-in-the-box.gif
        ├── pool-float.gif
        ├── mood-pack.gif
        ├── trojan-horse.gif
        ├── timeless-book.gif
        ├── surge-board.gif
        ├── khabibs-papakha.gif
        ├── artisan-brick.gif
        └── durovs-glasses.gif   (drop your actual .gif files in here — filenames must match `slug` in schema.sql)
```

## 1. Bot setup
1. In @BotFather, confirm your bot — **@PaidGiftBot**.
2. Add the bot as **admin** of `@paidgiftnews` (or your channel) — the force-join check calls `getChatMember`, which fails if the bot isn't in the channel with admin rights.
3. Once deployed (step 3 below), set the Mini App URL in BotFather to your Worker's URL — nothing else to configure, since the Worker serves the page itself.

## 2. Create the D1 database
```bash
npm install -g wrangler
wrangler login

wrangler d1 create gift-app-db
# copy the printed database_id into wrangler.toml (database_id = "...")

wrangler d1 execute gift-app-db --file=./schema.sql --remote
```

## 3. Set secrets and deploy
```bash
wrangler secret put BOT_TOKEN       # from @BotFather
wrangler secret put ADMIN_SECRET    # your own long random password, for admin API calls

wrangler deploy
```
That's it — one command. You'll get a single URL like
`https://paidgift-worker.YOURNAME.workers.dev` that serves:
- `/` → the Mini App (`public/index.html`)
- `/gift/<slug>.gif` → gift images
- `/api/...` → the backend

No `API` URL to configure in `index.html` — it already calls `fetch("/api/...")` on the same origin.

## 4. Gift catalog (seeded in `schema.sql`)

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

Odds and ad requirements scale with each gift's star value. Edit any row directly with SQL, or via the admin API below.

## 5. Ad network
Already wired to **libtl.com**, zone `11664645` in `public/index.html`:
```html
<script src='//libtl.com/sdk.js' data-zone='11664645' data-sdk='show_11664645'></script>
```
The Worker re-checks the reported watch duration against `min_ad_seconds` (10s default) before counting it — the client can't fake a faster unlock.

## 6. Managing things without a UI
All admin actions are plain HTTP calls against your one Worker URL:

```bash
BASE="https://paidgift-worker.YOURNAME.workers.dev"

# List gifts
curl -H "Authorization: Bearer $ADMIN_SECRET" $BASE/api/admin/gifts

# Edit a gift's odds / ads-required
curl -X PUT -H "Authorization: Bearer $ADMIN_SECRET" -H "Content-Type: application/json" \
  -d '{"name":"Jolly Chimp","slug":"jolly-chimp","tier":"1x","weight":40,"ads_required":6,"active":1,"sort_order":1}' \
  $BASE/api/admin/gifts/1

# See unlocked-but-unclaimed gifts
curl -H "Authorization: Bearer $ADMIN_SECRET" $BASE/api/admin/claims

# Mark a gift claimed after you've actually sent it
curl -X POST -H "Authorization: Bearer $ADMIN_SECRET" $BASE/api/admin/claims/7/mark-claimed

# Update settings (channel, ad seconds, admin contact, bot username)
curl -X POST -H "Authorization: Bearer $ADMIN_SECRET" -H "Content-Type: application/json" \
  -d '{"admin_contact":"@your_real_admin_handle"}' \
  $BASE/api/admin/settings
```

## 7. Before you launch
- `admin_contact` defaults to a placeholder — set it to a Telegram handle you actually monitor; the claim flow ends there.
- Keep odds sustainable at your expected traffic — don't advertise Durov's Glasses at odds you can't fulfill.
- Rotate `ADMIN_SECRET` / `BOT_TOKEN` immediately if either is ever pasted somewhere outside a secrets manager.
