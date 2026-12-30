import {
  AuditEntry,
  CreatedUser,
  CreateStaffBody,
  ResetLink,
  ROLES,
  UpdateUserBody,
  User,
  id,
} from '@queueless/shared';
import { z } from 'zod';
import type { AppContext, Op } from '../../core/context.ts';
import { readOp, requireRole, type App } from '../../core/http.ts';
import * as service from './service.ts';

export function accountRoutes(app: App, ctx: AppContext): void {
  const admin = { preHandler: requireRole('admin') };
  const params = z.object({ id });

  // Responses with one-time links are deliberately not stored for idempotent replay.
  const write = <T>(op: Op, run: (op: Op) => Promise<T>) =>
    ctx.db.transaction().execute((trx) => run({ ...op, db: trx }));

  app.get(
    '/api/users',
    {
      ...admin,
      schema: {
        tags: ['Accounts'],
        summary: 'List users',
        querystring: z.object({ role: z.enum(ROLES).optional(), q: z.string().trim().max(80).optional() }),
        response: { 200: z.array(User) },
      },
    },
    (req) => service.listUsers(readOp(ctx, req), req.query),
  );

  app.get(
    '/api/patients',
    {
      preHandler: requireRole('receptionist', 'admin'),
      schema: {
        tags: ['Accounts'],
        summary: 'Find registered patients',
        querystring: z.object({ q: z.string().trim().min(2).max(80) }),
        response: { 200: z.array(User) },
      },
    },
    (req) => service.listUsers(readOp(ctx, req), { role: 'patient', q: req.query.q }),
  );

  app.post(
    '/api/users',
    {
      ...admin,
      schema: {
        tags: ['Accounts'],
        summary: 'Create a receptionist or admin',
        body: CreateStaffBody,
        response: { 201: CreatedUser },
      },
    },
    async (req, reply) => reply.code(201).send(await write(readOp(ctx, req), (op) => service.createUser(op, req.body))),
  );

  app.put(
    '/api/users/:id',
    {
      ...admin,
      schema: {
        tags: ['Accounts'],
        summary: 'Update or deactivate a user',
        params,
        body: UpdateUserBody,
        response: { 200: User },
      },
    },
    (req) => write(readOp(ctx, req), (op) => service.updateUser(op, req.params.id, req.body)),
  );

  app.post(
    '/api/users/:id/reset-link',
    {
      ...admin,
      schema: { tags: ['Accounts'], summary: 'Issue a one-time password link', params, response: { 200: ResetLink } },
    },
    (req) => write(readOp(ctx, req), (op) => service.issueResetLink(op, req.params.id)),
  );

  app.get(
    '/api/audit',
    {
      ...admin,
      schema: {
        tags: ['Accounts'],
        summary: 'Audit log, newest first',
        querystring: z.object({
          before: z
            .string()
            .regex(/^\d{1,18}$/)
            .optional(),
        }),
        response: { 200: z.array(AuditEntry) },
      },
    },
    (req) => service.listAudit(readOp(ctx, req), req.query.before),
  );
}
