import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { config } from './config.js';
import { decrypt, encrypt, randomToken, sha256 } from './crypto.js';
import { one, pool, q } from './db.js';
import { sendMail } from './mail.js';
import {
  LOCKOUT_MESSAGE,
  clearFailures,
  lockedOut,
  logEvent,
  passwordProblem,
  recordFailure,
} from './security.js';
import { base32Encode, newTotpSecret, otpauthUri, verifyTotp } from './totp.js';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number, opts: object) => Promise<Buffer>;
// scrypt cost: N=2^15 takes ~50-100 ms per check, which slows down offline guessing.
const SCRYPT_OPTS = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

/** On HTTPS the __Host- prefix makes browsers refuse the cookie unless it is Secure, host-only and path=/. */
export const SESSION_COOKIE = config.cookieSecure ? '__Host-gh_session' : 'gh_session';
const MFA_COOKIE = config.cookieSecure ? '__Host-gh_mfa' : 'gh_mfa';

export type SessionUser = { id: number; username: string; role: string; session_hash: string };

declare module 'fastify' {
  interface FastifyRequest {
    user: SessionUser | null;
  }
}

// ---------- passwords ----------

export async function hashPassword(pw: string) {
  const salt = randomBytes(16);
  const hash = await scrypt(pw, salt, 64, SCRYPT_OPTS);
  return `scrypt2$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export async function verifyPassword(pw: string, stored: string) {
  const [kind, saltHex, hashHex] = stored.split('$');
  if (!saltHex || !hashHex) return false;
  const opts = kind === 'scrypt2' ? SCRYPT_OPTS : {}; // 'scrypt' = alpha hashes with Node's default cost
  const expected = Buffer.from(hashHex, 'hex');
  const actual = await scrypt(pw, Buffer.from(saltHex, 'hex'), expected.length, opts);
  return timingSafeEqual(expected, actual);
}

// A real hash to check against when the account doesn't exist, so a wrong
// username takes as long as a wrong password and doesn't reveal who's registered.
const dummyHash = hashPassword(randomToken());

// ---------- sessions ----------

const cookieOpts = (expires?: Date) => ({
  path: '/',
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: config.cookieSecure,
  ...(expires ? { expires } : {}),
});

async function startSession(req: FastifyRequest, reply: FastifyReply, userId: number) {
  const id = randomToken(32);
  const expires = new Date(Date.now() + config.sessionDays * 86400_000);
  await q('INSERT INTO sessions (id, user_id, expires_at, ip, user_agent) VALUES ($1, $2, $3, $4, $5)', [
    sha256(id),
    userId,
    expires,
    req.ip,
    String(req.headers['user-agent'] ?? '').slice(0, 300),
  ]);
  reply.setCookie(SESSION_COOKIE, id, cookieOpts(expires));
}

/** Root-level hook: attach the signed-in user (if any) to every request. */
export async function loadUser(req: FastifyRequest) {
  req.user = null;
  const sid = req.cookies[SESSION_COOKIE];
  if (!sid) return;
  const hash = sha256(sid);
  const row = await one<SessionUser & { stale: boolean }>(
    `SELECT u.id, u.username, u.role, s.id AS session_hash, s.last_seen_at < now() - interval '5 minutes' AS stale
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.id = $1 AND s.expires_at > now()`,
    [hash],
  );
  if (!row) return;
  if (row.stale) await q('UPDATE sessions SET last_seen_at = now(), ip = $2 WHERE id = $1', [hash, req.ip]);
  req.user = { id: row.id, username: row.username, role: row.role, session_hash: row.session_hash };
}

export function requireUser(req: FastifyRequest, reply: FastifyReply): SessionUser | null {
  if (!req.user) {
    reply.code(401).send({ error: 'Please sign in first.' });
    return null;
  }
  return req.user;
}

// ---------- two-factor helpers ----------

function newRecoveryCodes(): string[] {
  return Array.from({ length: 10 }, () => {
    const s = base32Encode(randomBytes(7)).slice(0, 10);
    return `${s.slice(0, 5)}-${s.slice(5)}`;
  });
}
const normalizeRecovery = (code: string) => code.toUpperCase().replace(/[^A-Z2-7]/g, '');

async function saveRecoveryCodes(userId: number, codes: string[]) {
  await q('DELETE FROM recovery_codes WHERE user_id = $1', [userId]);
  for (const c of codes) {
    await q('INSERT INTO recovery_codes (user_id, code_hash) VALUES ($1, $2)', [userId, sha256(normalizeRecovery(c))]);
  }
}

type SecondFactor = 'totp' | 'recovery' | null;

/** Checks a 6-digit app code or a recovery code. Marks either as used. */
async function checkSecondFactor(userId: number, code: string): Promise<SecondFactor> {
  const u = await one<{ totp_secret: string | null; totp_last_step: string | null }>(
    'SELECT totp_secret, totp_last_step FROM users WHERE id = $1',
    [userId],
  );
  if (!u?.totp_secret) return null;
  const step = verifyTotp(decrypt(u.totp_secret), code, u.totp_last_step === null ? null : Number(u.totp_last_step));
  if (step !== null) {
    // Recording the step stops the same code from being used twice.
    await q('UPDATE users SET totp_last_step = $2 WHERE id = $1', [userId, step]);
    return 'totp';
  }
  const norm = normalizeRecovery(code);
  if (norm.length !== 10) return null;
  const used = await one(
    `UPDATE recovery_codes SET used_at = now()
     WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL RETURNING id`,
    [userId, sha256(norm)],
  );
  return used ? 'recovery' : null;
}

async function notify(userId: number, subject: string, text: string) {
  const u = await one<{ email: string; username: string }>('SELECT email, username FROM users WHERE id = $1', [userId]);
  if (!u) return;
  await sendMail(
    u.email,
    `${config.siteName}: ${subject}`,
    `Hi ${u.username},\n\n${text}\n\nIf this wasn't you, reset your password straight away at ${config.webOrigin}/forgot and check your account's recent activity in Settings.\n\n— ${config.siteName}`,
  );
}

// ---------- request bodies ----------

const registerBody = z.object({
  username: z.string().trim().min(3).max(24).regex(/^[A-Za-z0-9_-]+$/, 'Usernames can use letters, numbers, _ and - only.'),
  email: z.string().trim().email('Enter a valid email address.').max(200),
  password: z.string().max(200),
});
const loginBody = z.object({ login: z.string().trim().min(1).max(200), password: z.string().min(1).max(200) });
const codeBody = z.object({ code: z.string().trim().min(6).max(20) });
const passwordChangeBody = z.object({ current: z.string().min(1).max(200), next: z.string().max(200) });
const confirmBody = z.object({ password: z.string().min(1).max(200), code: z.string().trim().min(6).max(20).optional() });

const firstIssue = (e: z.ZodError) => e.issues[0]?.message ?? 'Invalid input';

export async function authRoutes(app: FastifyInstance) {
  const strict = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };
  const veryStrict = { config: { rateLimit: { max: 5, timeWindow: '15 minutes' } } };

  // ----- register -----
  app.post('/api/auth/register', strict, async (req, reply) => {
    const parsed = registerBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: firstIssue(parsed.error) });
    const { username, email, password } = parsed.data;
    const problem = passwordProblem(password, username, email);
    if (problem) return reply.code(400).send({ error: problem });
    const taken = await one(
      'SELECT 1 FROM users WHERE lower(username) = lower($1) OR lower(email) = lower($2)',
      [username, email],
    );
    if (taken) return reply.code(409).send({ error: 'That username or email is already in use.' });
    const client = await pool.connect();
    let userId: number;
    try {
      // Serialised so two simultaneous sign-ups can't both become the first admin.
      await client.query('BEGIN');
      await client.query('LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE');
      const count = await client.query('SELECT count(*)::int AS n FROM users');
      const role = count.rows[0].n === 0 ? 'admin' : 'member';
      const res = await client.query(
        'INSERT INTO users (username, email, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id',
        [username, email, await hashPassword(password), role],
      );
      await client.query('COMMIT');
      userId = res.rows[0].id;
    } catch (e: any) {
      await client.query('ROLLBACK');
      if (e?.code === '23505') return reply.code(409).send({ error: 'That username or email is already in use.' });
      throw e;
    } finally {
      client.release();
    }
    await logEvent(userId, 'account_created', req);
    await startSession(req, reply, userId);
    return { ok: true };
  });

  // ----- sign in, step 1: password -----
  app.post('/api/auth/login', strict, async (req, reply) => {
    const parsed = loginBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Enter your username and password.' });
    const { login, password } = parsed.data;
    const user = await one<{ id: number; password_hash: string; totp_enabled: boolean }>(
      'SELECT id, password_hash, totp_enabled FROM users WHERE lower(username) = lower($1) OR lower(email) = lower($1)',
      [login],
    );
    if (await lockedOut(user?.id ?? null, req.ip)) return reply.code(429).send({ error: LOCKOUT_MESSAGE });
    const ok = await verifyPassword(password, user?.password_hash ?? (await dummyHash));
    if (!user || !ok) {
      await recordFailure(user?.id ?? null, req.ip);
      if (user) await logEvent(user.id, 'login_failed', req);
      return reply.code(401).send({ error: 'Wrong username or password.' });
    }
    if (!user.password_hash.startsWith('scrypt2$')) {
      // Upgrade hashes from the alpha to the stronger settings.
      await q('UPDATE users SET password_hash = $2 WHERE id = $1', [user.id, await hashPassword(password)]);
    }
    if (user.totp_enabled) {
      const ticket = randomToken(32);
      await q(`INSERT INTO mfa_tickets (id_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '5 minutes')`, [
        sha256(ticket),
        user.id,
      ]);
      reply.setCookie(MFA_COOKIE, ticket, cookieOpts(new Date(Date.now() + 5 * 60_000)));
      return { mfa: true };
    }
    await clearFailures(user.id);
    await logEvent(user.id, 'login', req);
    await startSession(req, reply, user.id);
    return { ok: true };
  });

  // ----- sign in, step 2: authenticator or recovery code -----
  app.post('/api/auth/login/2fa', strict, async (req, reply) => {
    const parsed = codeBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Enter the 6-digit code from your authenticator app.' });
    const ticket = req.cookies[MFA_COOKIE];
    const row = ticket
      ? await one<{ user_id: number; attempts: number }>(
          'SELECT user_id, attempts FROM mfa_tickets WHERE id_hash = $1 AND expires_at > now()',
          [sha256(ticket)],
        )
      : undefined;
    if (!row || row.attempts >= 5) {
      if (ticket) await q('DELETE FROM mfa_tickets WHERE id_hash = $1', [sha256(ticket)]);
      reply.clearCookie(MFA_COOKIE, { path: '/' });
      return reply.code(401).send({ error: 'That sign-in has expired. Please enter your password again.', restart: true });
    }
    if (await lockedOut(row.user_id, req.ip)) return reply.code(429).send({ error: LOCKOUT_MESSAGE });
    const factor = await checkSecondFactor(row.user_id, parsed.data.code);
    if (!factor) {
      await q('UPDATE mfa_tickets SET attempts = attempts + 1 WHERE id_hash = $1', [sha256(ticket!)]);
      await recordFailure(row.user_id, req.ip);
      await logEvent(row.user_id, 'login_failed', req);
      return reply.code(401).send({ error: 'That code didn’t work. Check your app and try again.' });
    }
    await q('DELETE FROM mfa_tickets WHERE id_hash = $1', [sha256(ticket!)]);
    reply.clearCookie(MFA_COOKIE, { path: '/' });
    await clearFailures(row.user_id);
    if (factor === 'recovery') {
      await logEvent(row.user_id, 'recovery_code_used', req);
      await notify(row.user_id, 'a recovery code was used', 'Someone signed in to your account using one of your recovery codes.');
    }
    await logEvent(row.user_id, 'login', req);
    await startSession(req, reply, row.user_id);
    const left = await one<{ n: number }>(
      'SELECT count(*)::int AS n FROM recovery_codes WHERE user_id = $1 AND used_at IS NULL',
      [row.user_id],
    );
    return { ok: true, recoveryCodesLeft: left?.n ?? 0 };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const sid = req.cookies[SESSION_COOKIE];
    if (sid) await q('DELETE FROM sessions WHERE id = $1', [sha256(sid)]);
    if (req.user) await logEvent(req.user.id, 'logout', req);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/me', async (req) => {
    if (!req.user) return { user: null };
    const u = await one('SELECT email, totp_enabled FROM users WHERE id = $1', [req.user.id]);
    const link = await one('SELECT battletag, region FROM bnet_links WHERE user_id = $1', [req.user.id]);
    const codes = await one<{ n: number }>(
      'SELECT count(*)::int AS n FROM recovery_codes WHERE user_id = $1 AND used_at IS NULL',
      [req.user.id],
    );
    return {
      user: {
        id: req.user.id,
        username: req.user.username,
        role: req.user.role,
        email: u?.email,
        totp_enabled: !!u?.totp_enabled,
        recovery_codes_left: codes?.n ?? 0,
        bnet: link ?? null,
      },
    };
  });

  // ----- password reset by email -----
  app.post('/api/auth/reset/request', veryStrict, async (req, reply) => {
    const parsed = z.object({ email: z.string().trim().email().max(200) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Enter a valid email address.' });
    const user = await one<{ id: number; username: string; email: string }>(
      'SELECT id, username, email FROM users WHERE lower(email) = lower($1)',
      [parsed.data.email],
    );
    if (user) {
      const token = randomToken(32);
      await q('DELETE FROM password_resets WHERE user_id = $1', [user.id]);
      await q(`INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '1 hour')`, [
        sha256(token),
        user.id,
      ]);
      await logEvent(user.id, 'password_reset_requested', req);
      await sendMail(
        user.email,
        `${config.siteName}: reset your password`,
        `Hi ${user.username},\n\nUse this link within the next hour to choose a new password:\n\n${config.webOrigin}/reset?token=${token}\n\nIf you didn't ask for this, you can ignore this email; your password hasn't changed.\n\n— ${config.siteName}`,
      );
    }
    // The same answer either way, so this can't be used to find out who has an account.
    return { ok: true };
  });

  app.post('/api/auth/reset/confirm', strict, async (req, reply) => {
    const parsed = z.object({ token: z.string().min(20).max(200), password: z.string().max(200) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'That reset link isn’t valid.' });
    const row = await one<{ user_id: number; username: string; email: string }>(
      `SELECT r.user_id, u.username, u.email FROM password_resets r JOIN users u ON u.id = r.user_id
       WHERE r.token_hash = $1 AND r.used_at IS NULL AND r.expires_at > now()`,
      [sha256(parsed.data.token)],
    );
    if (!row) return reply.code(400).send({ error: 'That reset link has expired or was already used. Ask for a new one.' });
    const problem = passwordProblem(parsed.data.password, row.username, row.email);
    if (problem) return reply.code(400).send({ error: problem });
    await q('UPDATE users SET password_hash = $2, password_changed_at = now() WHERE id = $1', [
      row.user_id,
      await hashPassword(parsed.data.password),
    ]);
    await q('UPDATE password_resets SET used_at = now() WHERE user_id = $1 AND used_at IS NULL', [row.user_id]);
    await q('DELETE FROM sessions WHERE user_id = $1', [row.user_id]); // sign out everywhere
    await clearFailures(row.user_id);
    await logEvent(row.user_id, 'password_reset', req);
    await notify(row.user_id, 'your password was reset', 'Your password was just reset, and every device was signed out.');
    return { ok: true };
  });

  // ----- change password (signed in) -----
  app.post('/api/account/password', strict, async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return;
    const parsed = passwordChangeBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Fill in both passwords.' });
    const u = await one<{ password_hash: string; email: string }>('SELECT password_hash, email FROM users WHERE id = $1', [user.id]);
    if (!u || !(await verifyPassword(parsed.data.current, u.password_hash))) {
      return reply.code(400).send({ error: 'Your current password isn’t right.' });
    }
    const problem = passwordProblem(parsed.data.next, user.username, u.email);
    if (problem) return reply.code(400).send({ error: problem });
    await q('UPDATE users SET password_hash = $2, password_changed_at = now() WHERE id = $1', [
      user.id,
      await hashPassword(parsed.data.next),
    ]);
    // Keep this device signed in; sign out all the others.
    await q('DELETE FROM sessions WHERE user_id = $1 AND id <> $2', [user.id, user.session_hash]);
    await logEvent(user.id, 'password_changed', req);
    await notify(user.id, 'your password was changed', 'Your password was just changed, and your other devices were signed out.');
    return { ok: true };
  });

  // ----- sessions -----
  app.get('/api/account/sessions', async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return;
    const rows = await q(
      `SELECT ref, created_at, last_seen_at, ip, user_agent, id = $2 AS current
       FROM sessions WHERE user_id = $1 AND expires_at > now() ORDER BY last_seen_at DESC`,
      [user.id, user.session_hash],
    );
    return { sessions: rows };
  });

  app.post<{ Params: { ref: string } }>('/api/account/sessions/:ref/revoke', async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return;
    await q('DELETE FROM sessions WHERE user_id = $1 AND ref = $2', [user.id, Number(req.params.ref) || 0]);
    await logEvent(user.id, 'session_revoked', req);
    return { ok: true };
  });

  app.post('/api/account/sessions/revoke-others', async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return;
    await q('DELETE FROM sessions WHERE user_id = $1 AND id <> $2', [user.id, user.session_hash]);
    await logEvent(user.id, 'other_sessions_revoked', req);
    return { ok: true };
  });

  // ----- activity log -----
  app.get('/api/account/events', async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return;
    return {
      events: await q(
        'SELECT kind, ip, user_agent, created_at FROM security_events WHERE user_id = $1 ORDER BY created_at DESC LIMIT 30',
        [user.id],
      ),
    };
  });

  // ----- two-factor authentication -----
  app.post('/api/account/2fa/setup', strict, async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return;
    const u = await one<{ totp_enabled: boolean }>('SELECT totp_enabled FROM users WHERE id = $1', [user.id]);
    if (u?.totp_enabled) return reply.code(400).send({ error: 'Two-factor sign-in is already on.' });
    const secret = newTotpSecret();
    await q('UPDATE users SET totp_pending_secret = $2 WHERE id = $1', [user.id, encrypt(secret)]);
    return { secret, uri: otpauthUri(secret, user.username, config.siteName) };
  });

  app.post('/api/account/2fa/enable', strict, async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return;
    const parsed = codeBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Enter the 6-digit code from your app.' });
    const u = await one<{ totp_pending_secret: string | null }>('SELECT totp_pending_secret FROM users WHERE id = $1', [user.id]);
    if (!u?.totp_pending_secret) return reply.code(400).send({ error: 'Start the setup again.' });
    const secret = decrypt(u.totp_pending_secret);
    const step = verifyTotp(secret, parsed.data.code, null);
    if (step === null) return reply.code(400).send({ error: 'That code didn’t match. Check the time on your phone is set automatically, then try the newest code.' });
    const codes = newRecoveryCodes();
    await q(
      `UPDATE users SET totp_secret = $2, totp_pending_secret = NULL, totp_enabled = true, totp_last_step = $3 WHERE id = $1`,
      [user.id, encrypt(secret), step],
    );
    await saveRecoveryCodes(user.id, codes);
    await logEvent(user.id, '2fa_enabled', req);
    await notify(user.id, 'two-factor sign-in is on', 'Two-factor sign-in was just turned on for your account.');
    return { ok: true, recoveryCodes: codes };
  });

  /** Turning 2FA off or making new recovery codes needs the password and a current code. */
  async function confirmIdentity(req: FastifyRequest, reply: FastifyReply, user: SessionUser) {
    const parsed = confirmBody.safeParse(req.body);
    if (!parsed.success) {
      reply.code(400).send({ error: 'Enter your password and a code from your app.' });
      return false;
    }
    if (await lockedOut(user.id, req.ip)) {
      reply.code(429).send({ error: LOCKOUT_MESSAGE });
      return false;
    }
    const u = await one<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [user.id]);
    const passwordOk = !!u && (await verifyPassword(parsed.data.password, u.password_hash));
    const codeOk = passwordOk && !!parsed.data.code && (await checkSecondFactor(user.id, parsed.data.code)) !== null;
    if (!passwordOk || !codeOk) {
      await recordFailure(user.id, req.ip);
      reply.code(400).send({ error: passwordOk ? 'That code didn’t work.' : 'Your password isn’t right.' });
      return false;
    }
    return true;
  }

  app.post('/api/account/2fa/disable', strict, async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return;
    if (!(await confirmIdentity(req, reply, user))) return;
    await q(
      `UPDATE users SET totp_secret = NULL, totp_pending_secret = NULL, totp_enabled = false, totp_last_step = NULL WHERE id = $1`,
      [user.id],
    );
    await q('DELETE FROM recovery_codes WHERE user_id = $1', [user.id]);
    await logEvent(user.id, '2fa_disabled', req);
    await notify(user.id, 'two-factor sign-in was turned off', 'Two-factor sign-in was just turned off for your account.');
    return { ok: true };
  });

  app.post('/api/account/2fa/recovery-codes', strict, async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return;
    if (!(await confirmIdentity(req, reply, user))) return;
    const codes = newRecoveryCodes();
    await saveRecoveryCodes(user.id, codes);
    await logEvent(user.id, 'recovery_codes_regenerated', req);
    return { ok: true, recoveryCodes: codes };
  });
}
