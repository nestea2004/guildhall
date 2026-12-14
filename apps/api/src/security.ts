import type { FastifyReply, FastifyRequest } from 'fastify';
import { config } from './config.js';
import { one, q } from './db.js';

// ---------- cross-site request forgery ----------

/**
 * Every request that changes something must carry `X-Requested-With: guildhall`.
 * Browsers only let a page send a custom header to another site after a CORS
 * check this API never approves, so a hostile page can't make a signed-in
 * visitor's browser post, change a password or unlink Battle.net.
 * The Origin header, when present, must also be this site.
 */
export async function csrfGuard(req: FastifyRequest, reply: FastifyReply) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return;
  if (req.headers['x-requested-with'] !== 'guildhall') {
    return reply.code(403).send({ error: 'Request blocked by cross-site protection.' });
  }
  const origin = req.headers.origin;
  if (origin) {
    let host = '';
    try {
      host = new URL(origin).host;
    } catch {
      /* an unparseable Origin is rejected below */
    }
    const allowed = new Set([new URL(config.webOrigin).host, String(req.headers['x-forwarded-host'] ?? '')]);
    if (!allowed.has(host)) return reply.code(403).send({ error: 'Request blocked by cross-site protection.' });
  }
}

// ---------- brute-force protection ----------

const WINDOW_MIN = 15;
const MAX_PER_ACCOUNT = 5;
const MAX_PER_IP = 20;

export async function lockedOut(userId: number | null, ip: string): Promise<boolean> {
  const row = await one<{ by_user: number; by_ip: number }>(
    `SELECT count(*) FILTER (WHERE key = $1)::int AS by_user, count(*) FILTER (WHERE key = $2)::int AS by_ip
     FROM login_failures WHERE key IN ($1, $2) AND at > now() - make_interval(mins => $3)`,
    [userId ? `user:${userId}` : '-', `ip:${ip}`, WINDOW_MIN],
  );
  return (row?.by_user ?? 0) >= MAX_PER_ACCOUNT || (row?.by_ip ?? 0) >= MAX_PER_IP;
}

export async function recordFailure(userId: number | null, ip: string) {
  await q('INSERT INTO login_failures (key) VALUES ($1)', [`ip:${ip}`]);
  if (userId) await q('INSERT INTO login_failures (key) VALUES ($1)', [`user:${userId}`]);
}

export async function clearFailures(userId: number) {
  await q('DELETE FROM login_failures WHERE key = $1', [`user:${userId}`]);
}

export const LOCKOUT_MESSAGE = `Too many sign-in attempts. Please wait ${WINDOW_MIN} minutes and try again.`;

// ---------- password rules (follows NIST 800-63B: length over complexity) ----------

const COMMON = new Set(
  `password password1 password12 password123 passw0rd 123456789 1234567890 12345678 qwertyuiop qwerty123
   iloveyou1 welcome1 letmein123 admin12345 abc123456 football1 baseball1 dragon123 monkey123 sunshine1
   princess1 trustno1 starwars1 whatever1 1q2w3e4r5t zaq12wsx azerty123 11111111 00000000 changeme123
   warcraft1 worldofwarcraft azeroth123 forthehorde forthealliance
   guildhall1 guildhall123`.split(/\s+/),
);

export function passwordProblem(password: string, username?: string, email?: string): string | null {
  if (password.length < 10) return 'Use at least 10 characters.';
  if (password.length > 200) return 'That password is too long (200 characters at most).';
  const lower = password.toLowerCase();
  if (COMMON.has(lower)) return 'That password is too common. Try a short phrase of a few unrelated words.';
  if (/^(.)\1+$/.test(password)) return 'That password is too easy to guess.';
  if (username && username.length >= 3 && lower.includes(username.toLowerCase())) return 'Your password can’t contain your username.';
  const local = email?.split('@')[0]?.toLowerCase();
  if (local && local.length >= 3 && lower.includes(local)) return 'Your password can’t contain your email address.';
  return null;
}

// ---------- audit log ----------

export type SecurityEventKind =
  | 'account_created'
  | 'login'
  | 'login_failed'
  | 'logout'
  | 'password_changed'
  | 'password_reset_requested'
  | 'password_reset'
  | '2fa_enabled'
  | '2fa_disabled'
  | 'recovery_codes_regenerated'
  | 'recovery_code_used'
  | 'session_revoked'
  | 'other_sessions_revoked'
  | 'bnet_linked'
  | 'bnet_unlinked';

export async function logEvent(userId: number | null, kind: SecurityEventKind, req?: FastifyRequest) {
  await q('INSERT INTO security_events (user_id, kind, ip, user_agent) VALUES ($1, $2, $3, $4)', [
    userId,
    kind,
    req?.ip ?? null,
    String(req?.headers['user-agent'] ?? '').slice(0, 300) || null,
  ]);
}

/** Hourly clean-up of expired security records. */
export function startSecurityHousekeeping() {
  const run = () =>
    Promise.all([
      q(`DELETE FROM sessions WHERE expires_at < now()`),
      q(`DELETE FROM mfa_tickets WHERE expires_at < now()`),
      q(`DELETE FROM password_resets WHERE expires_at < now() - interval '1 day'`),
      q(`DELETE FROM login_failures WHERE at < now() - interval '1 day'`),
      q(`DELETE FROM oauth_states WHERE created_at < now() - interval '1 hour'`),
      q(`DELETE FROM security_events WHERE created_at < now() - interval '180 days'`),
    ]).catch((e) => console.warn('security housekeeping:', e.message));
  run();
  setInterval(run, 3600_000).unref();
}
