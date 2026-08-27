/**
 * Gift Unlock Mini App — Cloudflare Worker
 * Bindings required (wrangler.toml):
 *   DB            -> D1 database (run schema.sql against it)
 *   BOT_TOKEN      -> secret, your Telegram bot token (from @BotFather)
 *   ADMIN_SECRET   -> secret, password for the admin panel
 *
 * Routes:
 *   POST /api/auth          { initData, ref? }       -> { user }
 *   GET  /api/me            (auth)                   -> { user }
 *   GET  /api/gifts?tier=   (auth)                    -> { gifts: [...] }
 *   POST /api/spin          { tier }        (auth)    -> { gift, userGiftId }
 *   GET  /api/inventory     (auth)                    -> { items: [...] }
 *   POST /api/ad-watched    { userGiftId, duration }  -> { adsWatched, required, unlocked }
 *   GET  /api/claim-info    (auth)                    -> { adminContact, botUsername }
 *
 *   Admin (header: Authorization: Bearer <ADMIN_SECRET>):
 *   GET/POST/PUT/DELETE /api/admin/gifts
 *   GET  /api/admin/claims
 *   POST /api/admin/claims/:id/mark-claimed
 *   GET/POST /api/admin/settings
 *   GET  /api/admin/users
 */

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Telegram-Init-Data",
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...CORS },
  });
}
function err(message, status = 400) {
  return json({ error: message }, status);
}

// ---------- Telegram initData verification ----------
async function hmacSha256(keyBytes, msg) {
  const key = await crypto.subtle.importKey(
    "raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(msg));
  return new Uint8Array(sig);
}
function toHex(bytes) {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function verifyInitData(initData, botToken) {
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) return null;
  params.delete("hash");

  const pairs = [];
  for (const [k, v] of params.entries()) pairs.push(`${k}=${v}`);
  pairs.sort();
  const dataCheckString = pairs.join("\n");

  // secret_key = HMAC_SHA256("WebAppData", bot_token)
  const secretKey = await hmacSha256(new TextEncoder().encode("WebAppData"), botToken);
  const computed = await hmacSha256(secretKey, dataCheckString);
  const computedHex = toHex(computed);

  if (computedHex !== hash) return null;

  // optional: reject stale auth (older than 24h)
  const authDate = parseInt(params.get("auth_date") || "0", 10);
  if (authDate && Date.now() / 1000 - authDate > 60 * 60 * 24) {
    // still allow, but you could return null here to force re-auth
  }

  const userStr = params.get("user");
  if (!userStr) return null;
  return JSON.parse(userStr);
}

async function getUserFromRequest(request, env) {
  const initData = request.headers.get("X-Telegram-Init-Data");
  if (!initData) return null;
  const tgUser = await verifyInitData(initData, env.BOT_TOKEN);
  if (!tgUser) return null;
  const row = await env.DB.prepare("SELECT * FROM users WHERE tg_id = ?")
    .bind(String(tgUser.id))
    .first();
  return row || null;
}

function genRefCode(tgId) {
  return "R" + tgId + Math.random().toString(36).slice(2, 6).toUpperCase();
}

async function getSetting(env, key, fallback = null) {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first();
  return row ? row.value : fallback;
}

// ---------- Telegram API helpers ----------
async function checkChannelMembership(env, channel, userId) {
  const url = `https://api.telegram.org/bot${env.BOT_TOKEN}/getChatMember?chat_id=${encodeURIComponent(
    channel
  )}&user_id=${userId}`;
  const res = await fetch(url);
  const data = await res.json();
  if (!data.ok) return false;
  const status = data.result?.status;
  return ["creator", "administrator", "member"].includes(status);
}

// ---------- Admin auth ----------
function isAdmin(request, env) {
  const auth = request.headers.get("Authorization") || "";
  const token = auth.replace("Bearer ", "").trim();
  return token && env.ADMIN_SECRET && token === env.ADMIN_SECRET;
}

// ============================================================
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === "OPTIONS") return new Response(null, { headers: CORS });

    // Everything that isn't an /api/ route is served as a static asset
    // (index.html, /gift/*.gif, etc.) from the `public/` folder — same
    // Worker, same deploy, same domain. See wrangler.toml [assets].
    if (!path.startsWith("/api/")) {
      return env.ASSETS.fetch(request);
    }

    try {
      // ---------------- PUBLIC / USER ROUTES ----------------
      if (path === "/api/auth" && request.method === "POST") {
        const body = await request.json();
        const tgUser = await verifyInitData(body.initData || "", env.BOT_TOKEN);
        if (!tgUser) return err("Invalid Telegram auth", 401);

        let user = await env.DB.prepare("SELECT * FROM users WHERE tg_id = ?")
          .bind(String(tgUser.id))
          .first();

        if (!user) {
          const refCode = genRefCode(tgUser.id);
          let referredBy = null;
          if (body.ref) {
            const refUser = await env.DB.prepare("SELECT * FROM users WHERE ref_code = ?")
              .bind(body.ref)
              .first();
            if (refUser && String(refUser.tg_id) !== String(tgUser.id)) referredBy = refUser.ref_code;
          }
          await env.DB.prepare(
            `INSERT INTO users (tg_id, username, first_name, ref_code, referred_by) VALUES (?,?,?,?,?)`
          )
            .bind(String(tgUser.id), tgUser.username || "", tgUser.first_name || "", refCode, referredBy)
            .run();

          user = await env.DB.prepare("SELECT * FROM users WHERE tg_id = ?").bind(String(tgUser.id)).first();

          if (referredBy) {
            const referrer = await env.DB.prepare("SELECT * FROM users WHERE ref_code = ?")
              .bind(referredBy)
              .first();
            if (referrer) {
              const rewardSpins = parseInt(await getSetting(env, "referral_reward_spins", "1"), 10);
              const rewardTier = await getSetting(env, "referral_reward_tier", "1x");
              const col = rewardTier === "10x" ? "spins_10x" : rewardTier === "100x" ? "spins_100x" : "spins_1x";
              await env.DB.prepare(
                `UPDATE users SET ${col} = ${col} + ? WHERE id = ?`
              )
                .bind(rewardSpins, referrer.id)
                .run();
              await env.DB.prepare(
                `INSERT INTO referrals (referrer_id, referred_id, rewarded) VALUES (?,?,1)`
              )
                .bind(referrer.id, user.id)
                .run();
            }
          }
        } else {
          await env.DB.prepare("UPDATE users SET last_seen_at = datetime('now'), username=?, first_name=? WHERE id = ?")
            .bind(tgUser.username || "", tgUser.first_name || "", user.id)
            .run();
        }

        const botUsername = await getSetting(env, "bot_username", "PaidGiftBot");
        return json({ user, refLink: `https://t.me/${botUsername}?start=${user.ref_code}` });
      }

      // Everything below requires a verified Telegram user
      const user = await getUserFromRequest(request, env);
      if (!user && path.startsWith("/api/") && !path.startsWith("/api/admin")) {
        return err("Unauthorized. Send X-Telegram-Init-Data header.", 401);
      }

      if (path === "/api/me" && request.method === "GET") {
        return json({ user });
      }

      if (path === "/api/gifts" && request.method === "GET") {
        const tier = url.searchParams.get("tier") || "1x";
        const { results } = await env.DB.prepare(
          "SELECT id, name, slug, tier, star_value, ads_required FROM gifts WHERE tier = ? AND active = 1 ORDER BY sort_order ASC"
        )
          .bind(tier)
          .all();
        const gifts = results.map((g) => ({ ...g, image: `/gift/${g.slug}.gif` }));
        return json({ gifts });
      }

      if (path === "/api/spin" && request.method === "POST") {
        const body = await request.json();
        const tier = body.tier || "1x";
        if (!["1x", "10x", "100x"].includes(tier)) return err("Invalid tier");

        // Force-join check
        const channel = await getSetting(env, "force_join_channel", "@paidgiftnews");
        const isMember = await checkChannelMembership(env, channel, user.tg_id);
        if (!isMember) {
          return json({ error: "not_subscribed", channel }, 403);
        }
        if (user.joined_channel !== 1) {
          await env.DB.prepare("UPDATE users SET joined_channel = 1 WHERE id = ?").bind(user.id).run();
        }

        const spinCol = tier === "10x" ? "spins_10x" : tier === "100x" ? "spins_100x" : "spins_1x";
        if ((user[spinCol] || 0) <= 0) {
          return err("no_spins_left", 400);
        }

        const { results: gifts } = await env.DB.prepare(
          "SELECT id, name, slug, tier, star_value, weight, ads_required FROM gifts WHERE tier = ? AND active = 1"
        )
          .bind(tier)
          .all();
        if (!gifts.length) return err("No gifts configured for this tier", 500);

        const totalWeight = gifts.reduce((s, g) => s + g.weight, 0);
        let roll = Math.random() * totalWeight;
        let won = gifts[gifts.length - 1];
        for (const g of gifts) {
          if (roll < g.weight) {
            won = g;
            break;
          }
          roll -= g.weight;
        }

        await env.DB.prepare(`UPDATE users SET ${spinCol} = ${spinCol} - 1 WHERE id = ?`).bind(user.id).run();
        const insert = await env.DB.prepare(
          "INSERT INTO user_gifts (user_id, gift_id) VALUES (?, ?)"
        )
          .bind(user.id, won.id)
          .run();

        return json({
          gift: { ...won, image: `/gift/${won.slug}.gif` },
          userGiftId: insert.meta.last_row_id,
        });
      }

      if (path === "/api/inventory" && request.method === "GET") {
        const { results } = await env.DB.prepare(
          `SELECT ug.id as user_gift_id, ug.ads_watched, ug.unlocked, ug.claimed, ug.won_at,
                  g.name, g.slug, g.ads_required, g.star_value
           FROM user_gifts ug JOIN gifts g ON g.id = ug.gift_id
           WHERE ug.user_id = ? ORDER BY ug.won_at DESC`
        )
          .bind(user.id)
          .all();
        const items = results.map((r) => ({ ...r, image: `/gift/${r.slug}.gif` }));
        return json({ items });
      }

      if (path === "/api/ad-watched" && request.method === "POST") {
        const body = await request.json();
        const { userGiftId, duration } = body;
        const minSeconds = parseInt(await getSetting(env, "min_ad_seconds", "10"), 10);

        const ug = await env.DB.prepare(
          `SELECT ug.*, g.ads_required FROM user_gifts ug JOIN gifts g ON g.id = ug.gift_id
           WHERE ug.id = ? AND ug.user_id = ?`
        )
          .bind(userGiftId, user.id)
          .first();
        if (!ug) return err("Gift not found", 404);

        const counted = duration >= minSeconds ? 1 : 0;
        await env.DB.prepare("INSERT INTO ads_log (user_gift_id, duration, counted) VALUES (?,?,?)")
          .bind(userGiftId, duration || 0, counted)
          .run();

        if (counted && ug.ads_watched < ug.ads_required) {
          const newCount = Math.min(ug.ads_watched + 1, ug.ads_required);
          const unlocked = newCount >= ug.ads_required ? 1 : 0;
          await env.DB.prepare(
            `UPDATE user_gifts SET ads_watched = ?, unlocked = ?, unlocked_at = CASE WHEN ? = 1 THEN datetime('now') ELSE unlocked_at END WHERE id = ?`
          )
            .bind(newCount, unlocked, unlocked, userGiftId)
            .run();
          return json({ adsWatched: newCount, required: ug.ads_required, unlocked: !!unlocked, counted: true });
        }

        return json({
          adsWatched: ug.ads_watched,
          required: ug.ads_required,
          unlocked: !!ug.unlocked,
          counted: false,
          reason: counted ? "already_unlocked" : "ad_too_short",
        });
      }

      if (path === "/api/claim-info" && request.method === "GET") {
        const adminContact = await getSetting(env, "admin_contact", "@your_admin_username");
        return json({ adminContact });
      }

      // ---------------- ADMIN ROUTES ----------------
      if (path.startsWith("/api/admin/")) {
        if (!isAdmin(request, env)) return err("Unauthorized", 401);

        if (path === "/api/admin/gifts" && request.method === "GET") {
          const { results } = await env.DB.prepare("SELECT * FROM gifts ORDER BY tier, sort_order").all();
          return json({ gifts: results });
        }
        if (path === "/api/admin/gifts" && request.method === "POST") {
          const b = await request.json();
          await env.DB.prepare(
            `INSERT INTO gifts (name, slug, tier, weight, ads_required, active, sort_order) VALUES (?,?,?,?,?,?,?)`
          )
            .bind(b.name, b.slug, b.tier, b.weight ?? 10, b.ads_required ?? 10, b.active ?? 1, b.sort_order ?? 0)
            .run();
          return json({ ok: true });
        }
        const giftMatch = path.match(/^\/api\/admin\/gifts\/(\d+)$/);
        if (giftMatch && request.method === "PUT") {
          const id = giftMatch[1];
          const b = await request.json();
          await env.DB.prepare(
            `UPDATE gifts SET name=?, slug=?, tier=?, weight=?, ads_required=?, active=?, sort_order=? WHERE id=?`
          )
            .bind(b.name, b.slug, b.tier, b.weight, b.ads_required, b.active, b.sort_order, id)
            .run();
          return json({ ok: true });
        }
        if (giftMatch && request.method === "DELETE") {
          await env.DB.prepare("DELETE FROM gifts WHERE id = ?").bind(giftMatch[1]).run();
          return json({ ok: true });
        }

        if (path === "/api/admin/claims" && request.method === "GET") {
          const { results } = await env.DB.prepare(
            `SELECT ug.id, ug.unlocked, ug.claimed, ug.won_at, ug.unlocked_at,
                    u.tg_id, u.username, u.first_name,
                    g.name as gift_name, g.slug
             FROM user_gifts ug
             JOIN users u ON u.id = ug.user_id
             JOIN gifts g ON g.id = ug.gift_id
             WHERE ug.unlocked = 1
             ORDER BY ug.claimed ASC, ug.unlocked_at DESC`
          ).all();
          return json({ claims: results });
        }
        const claimMatch = path.match(/^\/api\/admin\/claims\/(\d+)\/mark-claimed$/);
        if (claimMatch && request.method === "POST") {
          await env.DB.prepare(
            "UPDATE user_gifts SET claimed = 1, claimed_at = datetime('now') WHERE id = ?"
          )
            .bind(claimMatch[1])
            .run();
          return json({ ok: true });
        }

        if (path === "/api/admin/settings" && request.method === "GET") {
          const { results } = await env.DB.prepare("SELECT * FROM settings").all();
          return json({ settings: results });
        }
        if (path === "/api/admin/settings" && request.method === "POST") {
          const b = await request.json();
          for (const [k, v] of Object.entries(b)) {
            await env.DB.prepare(
              "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
            )
              .bind(k, String(v))
              .run();
          }
          return json({ ok: true });
        }

        if (path === "/api/admin/users" && request.method === "GET") {
          const { results } = await env.DB.prepare(
            "SELECT id, tg_id, username, first_name, stars, spins_1x, spins_10x, spins_100x, joined_channel, created_at FROM users ORDER BY created_at DESC LIMIT 500"
          ).all();
          return json({ users: results });
        }

        if (path === "/api/admin/grant-spin" && request.method === "POST") {
          const b = await request.json();
          const col = b.tier === "10x" ? "spins_10x" : b.tier === "100x" ? "spins_100x" : "spins_1x";
          await env.DB.prepare(`UPDATE users SET ${col} = ${col} + ? WHERE tg_id = ?`)
            .bind(b.amount ?? 1, b.tg_id)
            .run();
          return json({ ok: true });
        }

        return err("Admin route not found", 404);
      }

      return err("Not found", 404);
    } catch (e) {
      return err("Server error: " + e.message, 500);
    }
  },
};
