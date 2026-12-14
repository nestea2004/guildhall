import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireUser } from './auth.js';
import { one, pool, q } from './db.js';
import { emitToTopic } from './realtime.js';

// Fields shown on a post card for the author's main character.
const MAIN_CHAR = `
  (SELECT json_build_object('name', c.name, 'level', c.level, 'class_name', c.class_name,
                            'race_name', c.race_name, 'guild_name', c.guild_name,
                            'avatar', c.media->>'avatar')
   FROM characters c WHERE c.user_id = u.id AND c.is_main LIMIT 1) AS main_character`;

const newTopicBody = z.object({
  categorySlug: z.string().min(1),
  title: z.string().trim().min(3).max(150),
  body: z.string().trim().min(1).max(20000),
});
const newPostBody = z.object({ body: z.string().trim().min(1).max(20000) });

async function loadPost(postId: number) {
  return one(
    `SELECT p.id, p.body, p.created_at, u.username, ${MAIN_CHAR}
     FROM posts p JOIN users u ON u.id = p.user_id WHERE p.id = $1`,
    [postId],
  );
}

export async function forumRoutes(app: FastifyInstance) {
  app.get('/api/categories', async () => {
    const categories = await q(
      `SELECT c.slug, c.name, c.description,
              count(t.id)::int AS topic_count,
              max(t.last_post_at) AS last_post_at
       FROM categories c LEFT JOIN topics t ON t.category_id = c.id
       GROUP BY c.id ORDER BY c.position, c.id`,
    );
    const latest = await q(
      `SELECT t.id, t.title, t.reply_count, t.last_post_at, c.slug AS category_slug, c.name AS category_name,
              u.username
       FROM topics t JOIN categories c ON c.id = t.category_id JOIN users u ON u.id = t.user_id
       ORDER BY t.last_post_at DESC LIMIT 15`,
    );
    return { categories, latest };
  });

  app.get<{ Params: { slug: string }; Querystring: { page?: string } }>(
    '/api/categories/:slug',
    async (req, reply) => {
      const category = await one('SELECT id, slug, name, description FROM categories WHERE slug = $1', [req.params.slug]);
      if (!category) return reply.code(404).send({ error: 'Category not found' });
      const page = Math.max(1, Number(req.query.page) || 1);
      const topics = await q(
        `SELECT t.id, t.title, t.reply_count, t.created_at, t.last_post_at, u.username
         FROM topics t JOIN users u ON u.id = t.user_id
         WHERE t.category_id = $1 ORDER BY t.last_post_at DESC LIMIT 30 OFFSET $2`,
        [category.id, (page - 1) * 30],
      );
      return { category: { slug: category.slug, name: category.name, description: category.description }, topics, page };
    },
  );

  app.post('/api/topics', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return;
    const parsed = newTopicBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
    const { categorySlug, title, body } = parsed.data;
    const category = await one<{ id: number }>('SELECT id FROM categories WHERE slug = $1', [categorySlug]);
    if (!category) return reply.code(400).send({ error: 'Unknown category' });

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const t = await client.query('INSERT INTO topics (category_id, user_id, title) VALUES ($1, $2, $3) RETURNING id', [
        category.id,
        user.id,
        title,
      ]);
      const topicId = t.rows[0].id as number;
      await client.query('INSERT INTO posts (topic_id, user_id, body) VALUES ($1, $2, $3)', [topicId, user.id, body]);
      await client.query('COMMIT');
      return { id: topicId };
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  });

  app.get<{ Params: { id: string } }>('/api/topics/:id', async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return reply.code(404).send({ error: 'Topic not found' });
    const topic = await one(
      `SELECT t.id, t.title, t.created_at, t.reply_count, c.slug AS category_slug, c.name AS category_name
       FROM topics t JOIN categories c ON c.id = t.category_id WHERE t.id = $1`,
      [id],
    );
    if (!topic) return reply.code(404).send({ error: 'Topic not found' });
    const posts = await q(
      `SELECT p.id, p.body, p.created_at, u.username, ${MAIN_CHAR}
       FROM posts p JOIN users u ON u.id = p.user_id WHERE p.topic_id = $1 ORDER BY p.id LIMIT 500`,
      [id],
    );
    return { topic, posts };
  });

  app.post<{ Params: { id: string } }>(
    '/api/topics/:id/posts',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return;
    const id = Number(req.params.id);
    const parsed = newPostBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Write something first.' });
    const topic = await one('SELECT id FROM topics WHERE id = $1', [id]);
    if (!topic) return reply.code(404).send({ error: 'Topic not found' });
    const row = await one<{ id: number }>('INSERT INTO posts (topic_id, user_id, body) VALUES ($1, $2, $3) RETURNING id', [
      id,
      user.id,
      parsed.data.body,
    ]);
    await q('UPDATE topics SET reply_count = reply_count + 1, last_post_at = now() WHERE id = $1', [id]);
    const post = await loadPost(row!.id);
    emitToTopic(id, 'post:new', post);
    return { post };
  },
  );

  app.get<{ Params: { username: string } }>('/api/users/:username', async (req, reply) => {
    const user = await one<{ id: number; username: string; role: string; created_at: string }>(
      'SELECT id, username, role, created_at FROM users WHERE lower(username) = lower($1)',
      [req.params.username],
    );
    if (!user) return reply.code(404).send({ error: 'User not found' });
    const characters = await q(
      `SELECT id, name, level, class_name, race_name, guild_name, is_main, fetched_at, region, slug,
              media, equipment, summary->'faction'->>'name' AS faction,
              (summary->>'achievement_points')::int AS achievement_points
       FROM characters WHERE user_id = $1 ORDER BY is_main DESC, level DESC NULLS LAST, name`,
      [user.id],
    );
    const stats = await one(
      `SELECT (SELECT count(*)::int FROM topics WHERE user_id = $1) AS topics,
              (SELECT count(*)::int FROM posts WHERE user_id = $1) AS posts`,
      [user.id],
    );
    const link = await one('SELECT battletag FROM bnet_links WHERE user_id = $1', [user.id]);
    return {
      user: { username: user.username, role: user.role, created_at: user.created_at, battletag: link?.battletag ?? null },
      stats,
      characters,
    };
  });
}
