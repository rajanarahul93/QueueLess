import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import Fastify, { type FastifyError, type FastifyRequest } from 'fastify';
import {
  hasZodFastifySchemaValidationErrors,
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { randomUUID } from 'node:crypto';
import type { Config } from './config.ts';
import { GUEST, type AppContext } from './core/context.ts';
import { hashToken } from './core/crypto.ts';
import { AppError, forbidden, fromDatabase } from './core/errors.ts';
import { createDb } from './db/pool.ts';
import { accountRoutes } from './modules/accounts/routes.ts';
import { analyticsRoutes } from './modules/analytics/routes.ts';
import { appointmentRoutes } from './modules/appointments/routes.ts';
import { findSessionUser } from './modules/auth/repo.ts';
import { authRoutes, SESSION_COOKIE } from './modules/auth/routes.ts';
import { chatRoutes } from './modules/chat/routes.ts';
import { displayRoutes } from './modules/display/routes.ts';
import { doctorRoutes } from './modules/doctors/routes.ts';
import { notificationRoutes } from './modules/notifications/routes.ts';
import { queueRoutes } from './modules/queue/routes.ts';
import { settingsRoutes } from './modules/settings/routes.ts';
import { liveUpdates } from './realtime/live.ts';

/** Writes that ignore Idempotency-Key: safe to repeat, or answered with a one-time link that must not be stored. */
const NOT_IDEMPOTENT = /^\/api\/(auth\/|users(\/|$)|doctors$)/;
const documentRoute: typeof jsonSchemaTransform = (input) => {
  const { schema, url } = jsonSchemaTransform(input);
  if (input.route.method === 'GET' || NOT_IDEMPOTENT.test(url) || schema.hide) return { schema, url };
  const key = {
    type: 'string',
    minLength: 8,
    maxLength: 100,
    description:
      'A unique value for this action. Repeating the request with the same key returns the first result instead of ' +
      'changing anything again. Reusing a key for a different request gives 422. Ignored for guests.',
  };
  return { schema: { ...schema, headers: { type: 'object', properties: { 'Idempotency-Key': key } } }, url };
};

/** Keeps personal data and secrets out of the logs. */
export const logOptions = (config: Config) => ({
  level: config.LOG_LEVEL,
  base: { instance: config.INSTANCE_ID },
  // PostgreSQL puts the values of a refused row in "detail".
  redact: ['req.headers.cookie', 'req.headers.authorization', 'err.detail', 'err.where'],
  serializers: {
    // A walk-in's tracking link works like a password, and searches contain patients' names.
    req: (req: FastifyRequest) => ({
      method: req.method,
      url: req.url.replace(/(\/track\/)[^/?]+/, '$1[hidden]').replace(/([?&]q=)[^&]*/g, '$1[hidden]'),
      remoteAddress: req.ip,
    }),
  },
});

export async function buildApp(config: Config, clock: () => Date = () => new Date()) {
  const { pool, db } = createDb(config.DATABASE_URL, config.DB_POOL_MAX);
  const app = Fastify({
    logger: config.LOG_LEVEL === 'silent' ? false : logOptions(config),
    trustProxy: true, // Only nginx can reach the API, and it overwrites X-Forwarded-For.
    bodyLimit: 64 * 1024,
    genReqId: () => randomUUID(),
  }).withTypeProvider<ZodTypeProvider>();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  pool.on('error', (error) => app.log.error({ err: error }, 'idle database connection failed'));

  const ctx: AppContext = { config, db, pool, clock, log: app.log };

  await app.register(cookie);
  await app.register(helmet, {
    contentSecurityPolicy: { directives: { upgradeInsecureRequests: null } },
    strictTransportSecurity: config.PUBLIC_URL.startsWith('https://'),
  });
  await app.register(swagger, {
    openapi: {
      info: {
        title: 'QueueLess API',
        version: '1.0.0',
        description: `Live queue and appointments for clinics.

Errors look like \`{"error":{"code","message"}}\`: 400 for input that cannot be used, 409 when it conflicts with
existing visits, 429 for too many requests, and 502, 503 or 504 while the system is briefly unavailable.

Send an \`Idempotency-Key\` with every change. After no answer, or a 502, 503 or 504, repeat the request with the
same key: a change that was already saved returns its first answer.`,
      },
    },
    transform: documentRoute,
  });
  await app.register(swaggerUi, { routePrefix: '/api/docs' });

  app.decorateRequest('actor');
  app.addHook('onRequest', async (req, reply) => {
    reply.header('X-Request-Id', req.id).header('X-Instance', config.INSTANCE_ID);
    if (req.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
    req.actor = GUEST;
    // SameSite=Lax plus this same-origin check blocks cross-site writes and WebSocket hijacking.
    const { origin } = req.headers;
    const unsafe = !['GET', 'HEAD', 'OPTIONS'].includes(req.method) || req.headers.upgrade !== undefined;
    if (unsafe && origin && (!URL.canParse(origin) || new URL(origin).host !== req.headers.host)) {
      throw forbidden('This request came from another site.');
    }
    const token = req.cookies[SESSION_COOKIE];
    if (!token) return;
    const user = await findSessionUser(db, hashToken(token), clock());
    if (user) req.actor = { id: user.id, role: user.role, name: user.full_name };
  });

  app.setErrorHandler((error: FastifyError, req, reply) => {
    // Node hands over the socket on an upgrade request, so a refused one must be closed here.
    // Otherwise it stays open and blocks graceful shutdown.
    if (req.headers.upgrade) reply.raw.once('finish', () => req.raw.socket.destroySoon());
    if (hasZodFastifySchemaValidationErrors(error)) {
      const details = error.validation.map((v) => ({
        field: v.instancePath.replace(/^\//, '').replaceAll('/', '.'),
        message: v.message ?? 'Invalid value',
      }));
      const first = details[0]!;
      // "maxDaysAhead" reads as "max days ahead", "rules.0.end" as "end" and "doctorId" as "doctor".
      const label = (first.field.split('.').at(-1) ?? '')
        .replace(/(?<=.)(Id|At|Inr)$/, '')
        .replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`);
      const message = label ? `Check ${label}: ${first.message}` : first.message;
      return reply.code(400).send({ error: { code: 'invalid_input', message, details } });
    }
    const known = error instanceof AppError ? error : fromDatabase(error);
    if (known) {
      if (known.status === 503) req.log.error({ err: error }, 'database unavailable');
      if (known.status === 429)
        reply.header('Retry-After', String((known.details as { retryAfter: number }).retryAfter));
      return reply
        .code(known.status)
        .send({ error: { code: known.code, message: known.message, details: known.details } });
    }
    if (error.statusCode && error.statusCode < 500) {
      return reply.code(error.statusCode).send({ error: { code: 'bad_request', message: error.message } });
    }
    req.log.error({ err: error }, 'request failed');
    return reply
      .code(500)
      .send({ error: { code: 'internal', message: 'Something went wrong on our side. Please try again.' } });
  });
  app.setNotFoundHandler((_req, reply) =>
    reply.code(404).send({ error: { code: 'not_found', message: 'That address does not exist.' } }),
  );

  // Liveness says the process responds. Readiness also needs the database.
  app.get('/health/live', { schema: { hide: true } }, () => ({ status: 'ok' }));
  app.get('/health/ready', { schema: { hide: true } }, async (req, reply) => {
    try {
      const { rows } = await pool.query<{ name: string }>('SELECT current_database() AS name');
      // The browser and load tests refuse to run without this mark.
      return { status: 'ok', ...(rows[0]!.name.endsWith('_test') ? { testDatabase: true } : {}) };
    } catch (error) {
      req.log.error({ err: error }, 'readiness check failed');
      return reply.code(503).send({ status: 'unavailable' });
    }
  });

  authRoutes(app, ctx);
  accountRoutes(app, ctx);
  settingsRoutes(app, ctx);
  doctorRoutes(app, ctx);
  appointmentRoutes(app, ctx);
  queueRoutes(app, ctx);
  notificationRoutes(app, ctx);
  chatRoutes(app, ctx);
  analyticsRoutes(app, ctx);
  displayRoutes(app, ctx);
  await liveUpdates(app, ctx);

  app.addHook('onClose', async () => {
    await db.destroy(); // Also ends the pool.
  });
  return { app, ctx };
}
