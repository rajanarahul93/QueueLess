import type { FastifyBaseLogger } from 'fastify';
import pg from 'pg';
import { CHANNEL, type BusMessage } from '../core/events.ts';

/**
 * One dedicated LISTEN connection per API instance. PostgreSQL delivers each committed NOTIFY to every
 * instance, which is how a change made through one instance reaches browsers connected to another.
 */
export function startBus(
  databaseUrl: string,
  log: FastifyBaseLogger,
  onMessage: (message: BusMessage) => void,
  checkMs = 15_000,
): { ready: Promise<void>; stop: () => Promise<void> } {
  let client: pg.Client | null = null;
  let stopped = false;
  let everConnected = false;
  let attempt = 0;
  let retry: NodeJS.Timeout | undefined;
  let check: NodeJS.Timeout | undefined;

  async function connect(): Promise<void> {
    const next = new pg.Client({
      connectionString: databaseUrl,
      connectionTimeoutMillis: 5000,
      query_timeout: 5000,
    });
    let lost = false;
    const onLost = (error?: Error) => {
      if (lost || stopped) return;
      lost = true;
      clearInterval(check);
      log.warn({ err: error }, 'live update listener lost, reconnecting');
      next.end().catch(() => undefined);
      retry = setTimeout(() => void connect(), Math.min(5000, 250 * 2 ** attempt++));
    };
    next.on('error', onLost);
    next.on('end', () => onLost());
    next.on('notification', (n) => {
      if (n.payload) onMessage(JSON.parse(n.payload) as BusMessage);
    });
    try {
      await next.connect();
      await next.query(`LISTEN ${CHANNEL}`);
    } catch (error) {
      onLost(error as Error);
      return;
    }
    if (stopped) return void next.end().catch(() => undefined);
    client = next;
    attempt = 0;
    // A listener only waits, so a connection cut without a goodbye would look fine for hours. Repeating
    // LISTEN changes nothing, and fails within five seconds if nobody answers.
    check = setInterval(() => next.query(`LISTEN ${CHANNEL}`).catch(onLost), checkMs);
    check.unref();
    // NOTIFY is not stored, so anything sent while disconnected is gone. Tell clients to reload.
    if (everConnected) onMessage({ event: { type: 'resync' } });
    everConnected = true;
  }

  return {
    ready: connect(),
    async stop() {
      stopped = true;
      clearTimeout(retry);
      clearInterval(check);
      await client?.end().catch(() => undefined);
    },
  };
}
