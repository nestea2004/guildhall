import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { config } from './config.js';

let io: Server | null = null;

export async function startRealtime(server: HttpServer) {
  io = new Server(server, { cors: { origin: config.webOrigin } });

  // With Redis configured, events reach clients on every API instance.
  if (config.redisUrl) {
    const { createClient } = await import('redis');
    const { createAdapter } = await import('@socket.io/redis-adapter');
    const pub = createClient({ url: config.redisUrl });
    const sub = pub.duplicate();
    await Promise.all([pub.connect(), sub.connect()]);
    io.adapter(createAdapter(pub, sub));
  }

  io.on('connection', (socket) => {
    socket.on('topic:join', (topicId: unknown) => {
      const id = Number(topicId);
      if (Number.isInteger(id) && id > 0) socket.join(`topic:${id}`);
    });
    socket.on('topic:leave', (topicId: unknown) => {
      socket.leave(`topic:${Number(topicId)}`);
    });
  });
}

export function emitToTopic(topicId: number, event: string, payload: unknown) {
  io?.to(`topic:${topicId}`).emit(event, payload);
}
