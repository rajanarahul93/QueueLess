import websocket from '@fastify/websocket';
import type { LiveEvent } from '@queueless/shared';
import type { WebSocket } from 'ws';
import type { AppContext } from '../core/context.ts';
import type { App } from '../core/http.ts';
import { startBus } from './bus.ts';

const PING_MS = 25_000;
const MAX_BUFFERED = 256 * 1024;

interface Client {
  userId: string | null;
  alive: boolean;
}

/**
 * Sends small "this changed" messages, never patient data. Browsers then reload through the REST API,
 * so permissions are checked in one place and a missed message is fixed by the next reload.
 */
export async function liveUpdates(app: App, ctx: AppContext): Promise<void> {
  const clients = new Map<WebSocket, Client>();
  const send = (socket: WebSocket, event: LiveEvent) => {
    // A client that cannot keep up is dropped. It reconnects and resyncs.
    if (socket.bufferedAmount > MAX_BUFFERED) socket.terminate();
    else if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(event));
  };

  const bus = startBus(ctx.config.DATABASE_URL, ctx.log, ({ event, userIds }) => {
    const only = userIds && new Set(userIds);
    for (const [socket, client] of clients) {
      if (!only || (client.userId && only.has(client.userId))) send(socket, event);
    }
  });

  const heartbeat = setInterval(() => {
    for (const [socket, client] of clients) {
      if (!client.alive) {
        socket.terminate();
        continue;
      }
      client.alive = false;
      socket.ping();
      // Browsers hide protocol pings from scripts, so this lets the page notice a dead connection.
      send(socket, { type: 'ping' });
    }
  }, PING_MS);
  heartbeat.unref();

  await app.register(websocket, {
    options: { maxPayload: 1024 },
    // Replaces the plugin's own shutdown step, which would close sockets without a reason first.
    preClose: (done) => {
      clearInterval(heartbeat);
      // 1012 means "service restart", so browsers reconnect, normally to the other instance.
      for (const socket of clients.keys()) socket.close(1012);
      void bus.stop().then(() => done());
    },
  });
  await app.register(async (scope) => {
    scope.get('/api/live', { websocket: true, schema: { hide: true } }, (socket, req) => {
      clients.set(socket, { userId: req.actor.id, alive: true });
      socket.on('pong', () => {
        const client = clients.get(socket);
        if (client) client.alive = true;
      });
      socket.on('close', () => clients.delete(socket));
      socket.on('error', (error) => req.log.debug({ err: error }, 'live connection error'));
      send(socket, { type: 'hello', userId: req.actor.id });
    });
  });

  await bus.ready;
}
