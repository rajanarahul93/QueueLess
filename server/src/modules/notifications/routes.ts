import { Notification, Ok } from '@queueless/shared';
import { z } from 'zod';
import type { AppContext } from '../../core/context.ts';
import { mutate, readOp, requireRole, type App } from '../../core/http.ts';
import * as service from './service.ts';

export function notificationRoutes(app: App, ctx: AppContext): void {
  const patient = { preHandler: requireRole('patient') };
  app.get(
    '/api/notifications',
    {
      ...patient,
      schema: { tags: ['Notifications'], summary: 'My latest notifications', response: { 200: z.array(Notification) } },
    },
    (req) => service.listNotifications(readOp(ctx, req)),
  );
  app.post(
    '/api/notifications/read',
    { ...patient, schema: { tags: ['Notifications'], summary: 'Mark all as read', response: { 200: Ok } } },
    (req, reply) =>
      mutate(ctx, req, reply, async (op) => {
        await service.markAllRead(op);
        return { ok: true as const };
      }),
  );
}
