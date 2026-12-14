import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import Fastify from 'fastify';
import { authRoutes, loadUser } from './auth.js';
import { bnetRoutes, startRefresher } from './bnet.js';
import { config } from './config.js';
import { forumRoutes } from './forums.js';
import { migrate } from './migrate.js';
import { startRealtime } from './realtime.js';

const app = Fastify({ logger: { level: process.env.LOG_LEVEL || 'info' }, trustProxy: true });

await app.register(cookie);
await app.register(rateLimit, { global: false });
app.decorateRequest('user', null);
app.addHook('preHandler', loadUser);
await app.register(authRoutes);
await app.register(forumRoutes);
await app.register(bnetRoutes);

app.get('/api/health', async () => ({ ok: true }));

await migrate();
await app.ready();
await startRealtime(app.server);
await app.listen({ port: config.port, host: '0.0.0.0' });
startRefresher();
