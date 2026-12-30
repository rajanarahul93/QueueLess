import { DisplayBoard, DisplayLink } from '@queueless/shared';
import type { AppContext } from '../../core/context.ts';
import { mutate, readOp, requireRole, type App } from '../../core/http.ts';
import * as service from './service.ts';

export function displayRoutes(app: App, ctx: AppContext): void {
  const admin = { preHandler: requireRole('admin') };
  app.get(
    '/api/display',
    { schema: { tags: ['Display'], summary: 'Waiting-room board, tokens only', response: { 200: DisplayBoard } } },
    (req) => {
      const key = req.headers['x-display-key'];
      return service.getBoard(readOp(ctx, req), typeof key === 'string' ? key : undefined);
    },
  );
  app.get(
    '/api/display/link',
    {
      ...admin,
      schema: { tags: ['Display'], summary: 'Link for the waiting-room screen', response: { 200: DisplayLink } },
    },
    (req) => service.getDisplayLink(readOp(ctx, req)),
  );
  app.post(
    '/api/display/link',
    {
      ...admin,
      schema: {
        tags: ['Display'],
        summary: 'Replace the link, so the old one stops showing check-in codes',
        response: { 200: DisplayLink },
      },
    },
    (req, reply) => mutate(ctx, req, reply, (op) => service.replaceDisplayKey(op)),
  );
}
