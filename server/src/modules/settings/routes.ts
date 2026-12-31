import { ClinicInfo, Settings } from '@queueless/shared';
import type { AppContext } from '../../core/context.ts';
import { mutate, requireRole, type App } from '../../core/http.ts';
import { getSettings, updateSettings } from './service.ts';

export function settingsRoutes(app: App, ctx: AppContext): void {
  app.get(
    '/api/clinic',
    { schema: { tags: ['Clinic'], summary: 'Public clinic details and booking rules', response: { 200: ClinicInfo } } },
    async () => ({ ...(await getSettings(ctx.db)), publicDemo: ctx.config.publicDemo }),
  );
  app.put(
    '/api/clinic',
    {
      onRequest: requireRole('admin'),
      schema: { tags: ['Clinic'], summary: 'Update clinic settings', body: Settings, response: { 200: Settings } },
    },
    (req, reply) => mutate(ctx, req, reply, (op) => updateSettings(op, req.body)),
  );
}
