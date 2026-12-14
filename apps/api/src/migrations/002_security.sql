-- Sessions are now stored by the SHA-256 of their id, so a database leak can't
-- be used to sign in. Existing sessions (stored the old way) are cleared.
DELETE FROM sessions;
ALTER TABLE sessions
  ADD COLUMN ref          SERIAL,
  ADD COLUMN created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN ip           TEXT,
  ADD COLUMN user_agent   TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS sessions_ref ON sessions (ref);

ALTER TABLE users
  ADD COLUMN totp_secret         TEXT,
  ADD COLUMN totp_pending_secret TEXT,
  ADD COLUMN totp_enabled        BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN totp_last_step      BIGINT,
  ADD COLUMN password_changed_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE TABLE recovery_codes (
  id        SERIAL PRIMARY KEY,
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  used_at   TIMESTAMPTZ
);
CREATE INDEX recovery_codes_user ON recovery_codes (user_id);

-- Short-lived "password was right, now enter your code" step of a 2FA sign-in.
CREATE TABLE mfa_tickets (
  id_hash    TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  attempts   INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE password_resets (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at    TIMESTAMPTZ
);

-- Failed sign-ins, keyed by 'user:<id>' and 'ip:<address>', for lockouts.
CREATE TABLE login_failures (
  id  BIGSERIAL PRIMARY KEY,
  key TEXT NOT NULL,
  at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX login_failures_key ON login_failures (key, at);

CREATE TABLE security_events (
  id         BIGSERIAL PRIMARY KEY,
  user_id    INTEGER REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,
  ip         TEXT,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX security_events_user ON security_events (user_id, created_at DESC);
