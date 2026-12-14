import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { config } from './config.js';
import { one, q } from './db.js';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
export const SESSION_COOKIE = 'gh_session';

export type SessionUser = { id: number; username: string; role: string };

declare module 'fastify' {
  interface FastifyRequest {
    user: SessionUser | null;
  }
}

export async function hashPassword(pw: string) {
  const salt = randomBytes(16);
  const hash = await scrypt(pw, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export async function verifyPassword(pw: string, stored: string) {
  const [, saltHex, hashHex] = stored.split('$');
  if (!saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = await scrypt(pw, Buffer.from(saltHex, 'hex'), expected.length);
  return timingSafeEqual(expected, actual);
}

async function startSession(reply: FastifyReply, userId: number) {
  const id = randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + config.sessionDays * 86400_000);
  await q('INSERT INTO sessions (id, user_id, expires_at) VALUES ($1, $2, $3)', [id, userId, expires]);
  reply.setCookie(SESSION_COOKIE, id, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: config.cookieSecure,
    expires,
  });
}

export function requireUser(req: FastifyRequest, reply: FastifyReply): SessionUser | null {
  if (!req.user) {
    reply.code(401).send({ error: 'Please sign in first.' });
    return null;
  }
  return req.user;
}

const registerBody = z.object({
  username: z.string().trim().min(3).max(24).regex(/^[A-Za-z0-9_-]+$/, 'Letters, numbers, _ and - only'),
  email: z.string().trim().email().max(200),
  password: z.string().min(8).max(200),
});

const loginBody = z.object({
  login: z.string().trim().min(1).max(200),
  password: z.string().min(1).max(200),
});

/** Root-level hook: attach the signed-in user (if any) to every request. */
export async function loadUser(req: FastifyRequest) {
  req.user = null;
  const sid = req.cookies[SESSION_COOKIE];
  if (!sid) return;
  const row = await one<SessionUser>(
    `SELECT u.id, u.username, u.role FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.id = $1 AND s.expires_at > now()`,
    [sid],
  );
  req.user = row ?? null;
}

export async function authRoutes(app: FastifyInstance) {

  const authLimit = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };

  app.post('/api/auth/register', authLimit, async (req, reply) => {
    const parsed = registerBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
    const { username, email, password } = parsed.data;
    const taken = await one(
      'SELECT 1 FROM users WHERE lower(username) = lower($1) OR lower(email) = lower($2)',
      [username, email],
    );
    if (taken) return reply.code(409).send({ error: 'That username or email is already in use.' });
    // The very first account becomes the admin.
    const count = await one<{ n: string }>('SELECT count(*)::text AS n FROM users');
    const role = count?.n === '0' ? 'admin' : 'member';
    const user = await one<{ id: number }>(
      'INSERT INTO users (username, email, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id',
      [username, email, await hashPassword(password), role],
    );
    await startSession(reply, user!.id);
    return { ok: true };
  });

  app.post('/api/auth/login', authLimit, async (req, reply) => {
    const parsed = loginBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Enter your username and password.' });
    const { login, password } = parsed.data;
    const user = await one<{ id: number; password_hash: string }>(
      'SELECT id, password_hash FROM users WHERE lower(username) = lower($1) OR lower(email) = lower($1)',
      [login],
    );
    if (!user || !(await verifyPassword(password, user.password_hash))) {
      return reply.code(401).send({ error: 'Wrong username or password.' });
    }
    await startSession(reply, user.id);
    return { ok: true };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const sid = req.cookies[SESSION_COOKIE];
    if (sid) await q('DELETE FROM sessions WHERE id = $1', [sid]);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/me', async (req) => {
    if (!req.user) return { user: null };
    const link = await one('SELECT battletag, region FROM bnet_links WHERE user_id = $1', [req.user.id]);
    return { user: { ...req.user, bnet: link ?? null } };
  });
}
