import { hostname } from 'node:os';
import { z } from 'zod';

const DEV_SECRET = 'local-development-secret-change-me-please';

const Env = z.object({
  APP_ENV: z.enum(['development', 'test', 'demo', 'production']).default('development'),
  DATABASE_URL: z.string().default('postgres://queueless:queueless@localhost:5434/queueless'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().default(4000),
  PUBLIC_URL: z
    .url()
    .regex(/^https?:\/\//)
    .default('http://localhost:8088'),
  APP_SECRET: z.string().min(32).default(DEV_SECRET),
  DB_POOL_MAX: z.coerce.number().int().min(2).default(10),
  LOG_LEVEL: z.enum(['silent', 'error', 'warn', 'info', 'debug']).default('info'),
  INSTANCE_ID: z.string().default(hostname()),
});

export type Config = z.infer<typeof Env> & {
  /** Demo data on an https address: strangers share the demo accounts, so nobody may shut the others out. */
  publicDemo: boolean;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const config = Env.parse(env);
  const https = config.PUBLIC_URL.startsWith('https://');
  if (config.APP_ENV === 'production' && !https) throw new Error('PUBLIC_URL must use https in production');
  if (https && config.APP_SECRET === DEV_SECRET) throw new Error('Set a unique APP_SECRET when PUBLIC_URL uses https');
  return { ...config, publicDemo: config.APP_ENV === 'demo' && https };
}
