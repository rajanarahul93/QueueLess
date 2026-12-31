import { ChangePasswordBody, LoginBody, Ok, ResetBody, SignupBody, User } from '@queueless/shared';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../../core/context.ts';
import { requireLogin, type App } from '../../core/http.ts';
import { offInDemo } from '../../core/errors.ts';
import { consume } from '../../core/rate-limit.ts';
import * as repo from './repo.ts';
import * as service from './service.ts';

export const SESSION_COOKIE = 'ql_session';

export function authRoutes(app: App, ctx: AppContext): void {
  const cookie = {
    path: '/',
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: ctx.config.PUBLIC_URL.startsWith('https://'),
  };
  const setSession = (reply: FastifyReply, session: service.NewSession) =>
    reply.setCookie(SESSION_COOKIE, session.token, { ...cookie, expires: session.expiresAt });

  app.post(
    '/api/auth/signup',
    { schema: { tags: ['Auth'], summary: 'Create a patient account', body: SignupBody, response: { 201: User } } },
    async (req, reply) => {
      const session = await service.signup(ctx, req.ip, req.body);
      setSession(reply, session);
      return reply.code(201).send(session.user);
    },
  );

  app.post(
    '/api/auth/login',
    { schema: { tags: ['Auth'], summary: 'Log in', body: LoginBody, response: { 200: User } } },
    async (req, reply) => {
      const session = await service.login(ctx, req.ip, req.body.email, req.body.password);
      setSession(reply, session);
      return session.user;
    },
  );

  app.post(
    '/api/auth/logout',
    { schema: { tags: ['Auth'], summary: 'Log out and revoke the session', response: { 200: Ok } } },
    async (req, reply) => {
      const token = req.cookies[SESSION_COOKIE];
      if (token) await service.logout(ctx.db, token);
      reply.clearCookie(SESSION_COOKIE, cookie);
      return { ok: true as const };
    },
  );

  app.get(
    '/api/auth/me',
    {
      schema: {
        tags: ['Auth'],
        summary: 'Current user, or null for a guest',
        response: { 200: z.object({ user: User.nullable() }) },
      },
    },
    async (req) => {
      const row = req.actor.id ? await repo.findById(ctx.db, req.actor.id) : undefined;
      return { user: row ? repo.toUser(row) : null };
    },
  );

  app.post(
    '/api/auth/reset',
    {
      schema: {
        tags: ['Auth'],
        summary: 'Set a password with a one-time link',
        body: ResetBody,
        response: { 200: Ok },
      },
    },
    async (req) => {
      await service.resetPassword(ctx, req.ip, req.body.token, req.body.password);
      return { ok: true as const };
    },
  );

  app.post(
    '/api/auth/password',
    {
      onRequest: requireLogin,
      schema: {
        tags: ['Auth'],
        summary: 'Change password and end all sessions',
        body: ChangePasswordBody,
        response: { 200: Ok },
      },
    },
    async (req) => {
      if (ctx.config.publicDemo) throw offInDemo('Changing passwords');
      // Someone at an unlocked computer must not be able to keep guessing.
      await consume(ctx, { bucket: `password:${req.actor.id}`, max: 10, windowMinutes: 15 });
      await ctx.db
        .transaction()
        .execute((trx) =>
          service.changePassword(
            { db: trx, now: ctx.clock(), actor: req.actor, config: ctx.config },
            req.body.currentPassword,
            req.body.newPassword,
          ),
        );
      return { ok: true as const };
    },
  );
}
