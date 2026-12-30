import type { Role } from '@queueless/shared';
import type { FastifyBaseLogger } from 'fastify';
import type { Pool } from 'pg';
import type { Config } from '../config.ts';
import type { Db } from '../db/types.ts';

export interface Actor {
  id: string | null;
  role: Role | 'guest' | 'system';
  name: string;
}
export const GUEST: Actor = { id: null, role: 'guest', name: 'Guest' };
export const SYSTEM: Actor = { id: null, role: 'system', name: 'System' };

/** Long-lived dependencies of one API instance. */
export interface AppContext {
  config: Config;
  db: Db;
  pool: Pool;
  clock: () => Date;
  log: FastifyBaseLogger;
}

/** Everything a service needs for one operation. For writes, `db` is the open transaction. */
export interface Op {
  db: Db;
  now: Date;
  actor: Actor;
  config: Config;
}
