import { Analytics } from '@queueless/shared';
import { z } from 'zod';
import type { AppContext } from '../../core/context.ts';
import { readOp, requireRole, type App } from '../../core/http.ts';
import { getAnalytics } from './service.ts';

export function analyticsRoutes(app: App, ctx: AppContext): void {
  app.get(
    '/api/analytics',
    {
      preHandler: requireRole('admin'),
      schema: {
        tags: ['Analytics'],
        summary: 'Waits, no-shows and peak hours',
        querystring: z.object({ days: z.coerce.number().int().min(1).max(366).default(30) }),
        response: { 200: Analytics },
      },
    },
    (req) => getAnalytics(readOp(ctx, req), req.query.days),
  );
}
