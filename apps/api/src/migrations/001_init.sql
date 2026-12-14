CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  username      TEXT NOT NULL,
  email         TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'member',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower ON users (lower(username));
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower ON users (lower(email));

CREATE TABLE IF NOT EXISTS sessions (
  id         TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id);

CREATE TABLE IF NOT EXISTS categories (
  id          SERIAL PRIMARY KEY,
  slug        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  position    INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS topics (
  id           SERIAL PRIMARY KEY,
  category_id  INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title        TEXT NOT NULL,
  reply_count  INTEGER NOT NULL DEFAULT 0,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_post_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS topics_category_recent ON topics (category_id, last_post_at DESC);

CREATE TABLE IF NOT EXISTS posts (
  id         SERIAL PRIMARY KEY,
  topic_id   INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS posts_topic ON posts (topic_id, id);

CREATE TABLE IF NOT EXISTS oauth_states (
  state      TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bnet_links (
  user_id          INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  bnet_id          TEXT NOT NULL,
  battletag        TEXT NOT NULL,
  region           TEXT NOT NULL,
  access_token     TEXT NOT NULL,
  token_expires_at TIMESTAMPTZ NOT NULL,
  linked_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS characters (
  id         SERIAL PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  region     TEXT NOT NULL,
  slug       TEXT NOT NULL,
  name       TEXT NOT NULL,
  level      INTEGER,
  class_name TEXT,
  race_name  TEXT,
  guild_name TEXT,
  summary    JSONB,
  equipment  JSONB,
  media      JSONB,
  is_main    BOOLEAN NOT NULL DEFAULT false,
  fetched_at TIMESTAMPTZ,
  UNIQUE (region, slug)
);
CREATE INDEX IF NOT EXISTS characters_user ON characters (user_id);

INSERT INTO categories (slug, name, description, position) VALUES
  ('general', 'General', 'Introductions, news and anything else.', 1),
  ('wow-forever', 'WoW: Forever', 'Characters, guilds, dungeons and builds.', 2),
  ('off-topic', 'Off-topic', 'Everything that isn''t Azeroth.', 3)
ON CONFLICT (slug) DO NOTHING;
