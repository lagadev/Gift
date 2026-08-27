-- ============================================================
-- Gift Unlock Mini App — Cloudflare D1 Schema
-- ============================================================

DROP TABLE IF EXISTS users;
DROP TABLE IF EXISTS gifts;
DROP TABLE IF EXISTS user_gifts;
DROP TABLE IF EXISTS ads_log;
DROP TABLE IF EXISTS referrals;
DROP TABLE IF EXISTS settings;

CREATE TABLE users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  tg_id         TEXT UNIQUE NOT NULL,
  username      TEXT,
  first_name    TEXT,
  stars         INTEGER DEFAULT 0,
  spins_1x      INTEGER DEFAULT 1,
  spins_10x     INTEGER DEFAULT 0,
  spins_100x    INTEGER DEFAULT 0,
  ref_code      TEXT UNIQUE,
  referred_by   TEXT,
  joined_channel INTEGER DEFAULT 0,
  created_at    TEXT DEFAULT (datetime('now')),
  last_seen_at  TEXT DEFAULT (datetime('now'))
);

CREATE TABLE gifts (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  slug          TEXT UNIQUE NOT NULL,   -- image served from /gift/<slug>.gif
  tier          TEXT NOT NULL,          -- '1x' | '10x' | '100x'
  star_value    INTEGER DEFAULT 0,      -- reference Telegram Stars value (display only)
  weight        INTEGER DEFAULT 10,     -- relative odds within its tier
  ads_required  INTEGER DEFAULT 10,     -- ads to watch to unlock
  active        INTEGER DEFAULT 1,
  sort_order    INTEGER DEFAULT 0,
  created_at    TEXT DEFAULT (datetime('now'))
);

CREATE TABLE user_gifts (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users(id),
  gift_id       INTEGER NOT NULL REFERENCES gifts(id),
  ads_watched   INTEGER DEFAULT 0,
  unlocked      INTEGER DEFAULT 0,
  claimed       INTEGER DEFAULT 0,
  won_at        TEXT DEFAULT (datetime('now')),
  unlocked_at   TEXT,
  claimed_at    TEXT
);

CREATE TABLE ads_log (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_gift_id  INTEGER NOT NULL REFERENCES user_gifts(id),
  duration      INTEGER NOT NULL,
  counted       INTEGER NOT NULL,
  watched_at    TEXT DEFAULT (datetime('now'))
);

CREATE TABLE referrals (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  referrer_id   INTEGER NOT NULL REFERENCES users(id),
  referred_id   INTEGER NOT NULL REFERENCES users(id),
  rewarded      INTEGER DEFAULT 0,
  created_at    TEXT DEFAULT (datetime('now'))
);

CREATE TABLE settings (
  key           TEXT PRIMARY KEY,
  value         TEXT
);

-- ---------------- default settings ----------------
INSERT INTO settings (key, value) VALUES
  ('force_join_channel', '@paidgiftnews'),
  ('min_ad_seconds', '10'),
  ('referral_reward_spins', '1'),
  ('referral_reward_tier', '1x'),
  ('admin_contact', '@your_admin_username'),
  ('bot_username', 'PaidGiftBot');

-- ---------------- gift catalog ----------------
-- odds (weight) scale down as star_value goes up; ads_required scales up.
-- image path convention: /gift/<slug>.gif
INSERT INTO gifts (name, slug, tier, star_value, weight, ads_required, sort_order) VALUES
  -- 1x tier — common, cheap, low ad requirement
  ('Jolly Chimp',       'jolly-chimp',      '1x', 200,  50, 5,  1),
  ('Jack-in-the-Box',   'jack-in-the-box',  '1x', 300,  35, 6,  2),
  ('Pool Float',        'pool-float',       '1x', 300,  35, 6,  3),
  ('Mood Pack',         'mood-pack',        '1x', 500,  20, 8,  4),
  ('Trojan Horse',      'trojan-horse',     '1x', 500,  20, 8,  5),

  -- 10x tier — mid value
  ('Timeless Book',     'timeless-book',    '10x', 1000, 15, 12, 1),
  ('Surge Board',       'surge-board',      '10x', 2500, 6,  20, 2),
  ('Khabib''s Papakha', 'khabibs-papakha',  '10x', 2900, 5,  22, 3),

  -- 100x tier — rare / high value
  ('Artisan Brick',     'artisan-brick',    '100x', 5000,  3, 30, 1),
  ('Durov''s Glasses',  'durovs-glasses',   '100x', 30000, 1, 50, 2);
