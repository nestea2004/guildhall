import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { requireUser } from './auth.js';
import { decrypt, encrypt } from './crypto.js';
import { logEvent } from './security.js';
import { config } from './config.js';
import { one, q } from './db.js';

/*
 * Battle.net link and WoW: Forever armory sync.
 *
 * Forever is realmless: characters are addressed as {name}-{surname} in the
 * profile-forever-{region} namespace. Blizzard hasn't documented this namespace
 * officially yet, so every call here is best-effort: a failure keeps the cached
 * data and never breaks the page.
 */

const region = config.bnet.region;
const API = `https://${region}.api.blizzard.com`;
const OAUTH = 'https://oauth.battle.net';
const NS = `profile-forever-${region}`;

export type NormalizedEquipment = {
  slot: string;
  name: string;
  quality: string;
  item_level: number | null;
  enchants: string[];
};

// ---------- tokens ----------

let appToken: { token: string; expires: number } | null = null;

async function getAppToken(): Promise<string> {
  if (appToken && appToken.expires > Date.now() + 60_000) return appToken.token;
  const res = await fetch(`${OAUTH}/token`, {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${config.bnet.clientId}:${config.bnet.clientSecret}`).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ grant_type: 'client_credentials' }),
  });
  if (!res.ok) throw new Error(`Battle.net token request failed: ${res.status}`);
  const data = (await res.json()) as { access_token: string; expires_in: number };
  appToken = { token: data.access_token, expires: Date.now() + data.expires_in * 1000 };
  return appToken.token;
}

async function apiGet(path: string, token: string): Promise<any | null> {
  const sep = path.includes('?') ? '&' : '?';
  const res = await fetch(`${API}${path}${sep}namespace=${NS}&locale=en_US`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Battle.net ${path} -> ${res.status}`);
  return res.json();
}

// ---------- normalising Blizzard's responses ----------

function slugFromHref(href: string | undefined): string | null {
  if (!href) return null;
  const m = href.match(/\/profile\/wow\/character\/([^?]+)/);
  return m ? decodeURIComponent(m[1]).toLowerCase() : null;
}

function titleCase(s: string) {
  return s.replace(/(^|[\s-])(\p{L})/gu, (_, a, b) => (a === '-' ? ' ' : a) + b.toUpperCase());
}

export function displayName(summary: any, slug: string): string {
  if (summary?.name && summary?.surname) return `${summary.name} ${summary.surname}`;
  if (summary?.name && !slug.includes('-')) return summary.name;
  return titleCase(slug);
}

export function normalizeEquipment(raw: any): NormalizedEquipment[] {
  const items = raw?.equipped_items;
  if (!Array.isArray(items)) return [];
  return items.map((it: any) => ({
    slot: it.slot?.name ?? it.slot?.type ?? '',
    name: it.name ?? 'Unknown item',
    quality: it.quality?.type ?? 'COMMON',
    item_level: it.level?.value ?? null,
    enchants: Array.isArray(it.enchantments) ? it.enchantments.map((e: any) => e.display_string).filter(Boolean) : [],
  }));
}

export function normalizeMedia(raw: any): Record<string, string> {
  const out: Record<string, string> = {};
  for (const a of raw?.assets ?? []) if (a?.key && a?.value) out[a.key] = a.value;
  return out;
}

async function saveCharacter(userId: number, slug: string, summary: any, equipment: any, media: any, isMock = false) {
  const name = displayName(summary, slug);
  const cls = summary?.character_class?.name ?? summary?.playable_class?.name ?? null;
  const race = summary?.race?.name ?? summary?.playable_race?.name ?? null;
  await q(
    `INSERT INTO characters (user_id, region, slug, name, level, class_name, race_name, guild_name,
                             summary, equipment, media, fetched_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, now())
     ON CONFLICT (region, slug) DO UPDATE SET
       user_id = EXCLUDED.user_id, name = EXCLUDED.name, level = EXCLUDED.level,
       class_name = EXCLUDED.class_name, race_name = EXCLUDED.race_name, guild_name = EXCLUDED.guild_name,
       summary = EXCLUDED.summary, equipment = EXCLUDED.equipment, media = EXCLUDED.media, fetched_at = now()`,
    [
      userId,
      isMock ? 'mock' : region,
      slug,
      name,
      summary?.level ?? null,
      cls,
      race,
      summary?.guild?.name ?? null,
      JSON.stringify(summary ?? {}),
      JSON.stringify(normalizeEquipment(equipment)),
      JSON.stringify(normalizeMedia(media)),
    ],
  );
}

async function fetchAndSaveCharacter(userId: number, slug: string, token: string) {
  const path = `/profile/wow/character/${encodeURIComponent(slug)}`;
  const summary = await apiGet(path, token);
  if (!summary) return false;
  const [equipment, media] = await Promise.all([
    apiGet(`${path}/equipment`, token).catch(() => null),
    apiGet(`${path}/character-media`, token).catch(() => null),
  ]);
  await saveCharacter(userId, slug, summary, equipment, media);
  return true;
}

async function ensureMain(userId: number) {
  await q(
    `UPDATE characters SET is_main = true WHERE id = (
       SELECT id FROM characters WHERE user_id = $1 ORDER BY level DESC NULLS LAST, id LIMIT 1)
     AND NOT EXISTS (SELECT 1 FROM characters WHERE user_id = $1 AND is_main)`,
    [userId],
  );
}

/** Refresh the list of a user's Forever characters and each one's armory data. */
export async function syncUser(userId: number): Promise<{ synced: number; note?: string }> {
  const link = await one<{ access_token: string; token_expires_at: Date }>(
    'SELECT access_token, token_expires_at FROM bnet_links WHERE user_id = $1',
    [userId],
  );
  if (!link) return { synced: 0, note: 'Battle.net is not linked.' };
  if (config.bnet.mock) {
    await saveMockCharacters(userId);
    return { synced: 2 };
  }

  let slugs: string[] = [];
  if (new Date(link.token_expires_at) > new Date()) {
    const account = await apiGet('/profile/user/wow', decrypt(link.access_token));
    for (const acct of account?.wow_accounts ?? []) {
      for (const c of acct.characters ?? []) {
        const slug = slugFromHref(c.character?.href ?? c.href ?? c.key?.href);
        if (slug) slugs.push(slug);
      }
    }
  } else {
    // The user token has expired: refresh the characters we already know about.
    slugs = (await q<{ slug: string }>('SELECT slug FROM characters WHERE user_id = $1', [userId])).map((r) => r.slug);
  }

  const token = await getAppToken();
  let synced = 0;
  for (const slug of [...new Set(slugs)]) {
    try {
      if (await fetchAndSaveCharacter(userId, slug, token)) synced++;
    } catch (e) {
      console.warn(`armory sync failed for ${slug}:`, (e as Error).message);
    }
  }
  await ensureMain(userId);
  const note = new Date(link.token_expires_at) > new Date() ? undefined : 'Battle.net sign-in expired; relink to pick up new characters.';
  return { synced, note };
}

/** Background job: refresh characters whose cached data is older than BNET_REFRESH_HOURS. */
export function startRefresher() {
  if (config.bnet.mock || !config.bnet.clientId) return;
  const tick = async () => {
    const stale = await q<{ user_id: number; slug: string }>(
      `SELECT user_id, slug FROM characters WHERE region = $1
       AND (fetched_at IS NULL OR fetched_at < now() - make_interval(hours => $2)) LIMIT 50`,
      [region, config.bnet.refreshHours],
    );
    if (!stale.length) return;
    const token = await getAppToken();
    for (const c of stale) {
      await fetchAndSaveCharacter(c.user_id, c.slug, token).catch((e) =>
        console.warn(`refresh failed for ${c.slug}:`, e.message),
      );
    }
  };
  setInterval(() => tick().catch((e) => console.warn('refresher:', e.message)), 15 * 60_000);
}

// ---------- mock data (BNET_MOCK=true) ----------

async function saveMockCharacters(userId: number) {
  const gear = (items: [string, string, string, number, string?][]) => ({
    equipped_items: items.map(([slot, name, quality, ilvl, enchant]) => ({
      slot: { name: slot },
      name,
      quality: { type: quality },
      level: { value: ilvl },
      enchantments: enchant ? [{ display_string: enchant }] : [],
    })),
  });
  await saveCharacter(
    userId,
    'aldric-emberfall',
    {
      name: 'Aldric',
      surname: 'Emberfall',
      level: 52,
      character_class: { name: 'Paladin' },
      race: { name: 'Dwarf' },
      faction: { name: 'Alliance' },
      guild: { name: 'Lanterns of Ironforge' },
      achievement_points: 1840,
    },
    gear([
      ['Head', 'Helm of the Stonewarden', 'RARE', 51],
      ['Chest', 'Emberforged Breastplate', 'EPIC', 54, '+5 All Stats'],
      ['Hands', 'Gauntlets of Quiet Resolve', 'RARE', 49],
      ['Main Hand', 'Lightbound Warhammer', 'EPIC', 55, 'Crusader'],
      ['Off Hand', 'Bulwark of the Low Road', 'UNCOMMON', 47],
      ['Feet', 'Mountainstride Sabatons', 'RARE', 50, 'Minor Speed'],
    ]),
    null,
    true,
  );
  await saveCharacter(
    userId,
    'wren-thistledown',
    {
      name: 'Wren',
      surname: 'Thistledown',
      level: 27,
      character_class: { name: 'Hunter' },
      race: { name: 'Night Elf' },
      faction: { name: 'Alliance' },
      achievement_points: 410,
    },
    gear([
      ['Chest', 'Mossweave Jerkin', 'UNCOMMON', 26],
      ['Ranged', 'Ashenvale Longbow', 'RARE', 28],
    ]),
    null,
    true,
  );
  await ensureMain(userId);
}

// ---------- routes ----------

export async function bnetRoutes(app: FastifyInstance) {
  app.get('/api/bnet/connect', async (req, reply) => {
    if (!req.user) return reply.redirect('/login?next=/settings');
    if (config.bnet.mock) {
      await q(
        `INSERT INTO bnet_links (user_id, bnet_id, battletag, region, access_token, token_expires_at)
         VALUES ($1, 'mock', 'MockHero#1234', 'mock', 'mock', now() + interval '1 day')
         ON CONFLICT (user_id) DO UPDATE SET token_expires_at = EXCLUDED.token_expires_at`,
        [req.user.id],
      );
      await logEvent(req.user.id, 'bnet_linked', req);
      await syncUser(req.user.id);
      return reply.redirect('/settings?linked=1');
    }
    if (!config.bnet.clientId) return reply.redirect('/settings?error=not_configured');
    const state = randomBytes(24).toString('hex');
    await q('INSERT INTO oauth_states (state, user_id) VALUES ($1, $2)', [state, req.user.id]);
    const url = new URL(`${OAUTH}/authorize`);
    url.search = new URLSearchParams({
      client_id: config.bnet.clientId,
      redirect_uri: config.bnet.redirectUri,
      response_type: 'code',
      scope: 'wow.profile',
      state,
    }).toString();
    return reply.redirect(url.toString());
  });

  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>(
    '/api/bnet/callback',
    async (req, reply) => {
      const { code, state, error } = req.query;
      if (error || !code || !state) return reply.redirect('/settings?error=denied');
      const row = await one<{ user_id: number }>(
        `DELETE FROM oauth_states WHERE state = $1 AND created_at > now() - interval '10 minutes' RETURNING user_id`,
        [state],
      );
      if (!row) return reply.redirect('/settings?error=expired');
      // The account that started the link must be the one finishing it.
      if (!req.user || req.user.id !== row.user_id) return reply.redirect('/settings?error=expired');

      try {
        const tokenRes = await fetch(`${OAUTH}/token`, {
          method: 'POST',
          headers: {
            Authorization:
              'Basic ' + Buffer.from(`${config.bnet.clientId}:${config.bnet.clientSecret}`).toString('base64'),
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: config.bnet.redirectUri }),
        });
        if (!tokenRes.ok) throw new Error(`token exchange ${tokenRes.status}`);
        const tok = (await tokenRes.json()) as { access_token: string; expires_in: number };
        const infoRes = await fetch(`${OAUTH}/userinfo`, { headers: { Authorization: `Bearer ${tok.access_token}` } });
        const info = (await infoRes.json()) as { id: number | string; battletag: string };
        await q(
          `INSERT INTO bnet_links (user_id, bnet_id, battletag, region, access_token, token_expires_at)
           VALUES ($1, $2, $3, $4, $5, now() + make_interval(secs => $6))
           ON CONFLICT (user_id) DO UPDATE SET bnet_id = EXCLUDED.bnet_id, battletag = EXCLUDED.battletag,
             region = EXCLUDED.region, access_token = EXCLUDED.access_token,
             token_expires_at = EXCLUDED.token_expires_at`,
          [row.user_id, String(info.id), info.battletag, region, encrypt(tok.access_token), tok.expires_in],
        );
        await logEvent(row.user_id, 'bnet_linked', req);
        await syncUser(row.user_id);
        return reply.redirect('/settings?linked=1');
      } catch (e) {
        req.log.warn(e, 'battle.net link failed');
        return reply.redirect('/settings?error=link_failed');
      }
    },
  );

  app.post('/api/bnet/sync', async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return;
    try {
      return await syncUser(user.id);
    } catch (e) {
      return reply.code(502).send({ error: 'Battle.net is not responding. Your saved characters are unchanged.' });
    }
  });

  app.post('/api/bnet/unlink', async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return;
    await q('DELETE FROM bnet_links WHERE user_id = $1', [user.id]);
    await q('DELETE FROM characters WHERE user_id = $1', [user.id]);
    await logEvent(user.id, 'bnet_unlinked', req);
    return { ok: true };
  });

  app.get('/api/me/characters', async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return;
    return {
      characters: await q(
        `SELECT id, name, level, class_name, race_name, guild_name, is_main, fetched_at, media
         FROM characters WHERE user_id = $1 ORDER BY is_main DESC, level DESC NULLS LAST, name`,
        [user.id],
      ),
    };
  });

  app.post<{ Params: { id: string } }>('/api/characters/:id/main', async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return;
    const id = Number(req.params.id);
    const owned = await one('SELECT 1 FROM characters WHERE id = $1 AND user_id = $2', [id, user.id]);
    if (!owned) return reply.code(404).send({ error: 'Character not found' });
    await q('UPDATE characters SET is_main = (id = $1) WHERE user_id = $2', [id, user.id]);
    return { ok: true };
  });
}
