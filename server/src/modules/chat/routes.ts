import { ChatBody, ChatReply } from '@queueless/shared';
import type { AppContext } from '../../core/context.ts';
import { forbidden } from '../../core/errors.ts';
import { mutate, type App } from '../../core/http.ts';
import { consume } from '../../core/rate-limit.ts';
import { chat } from './service.ts';

export function chatRoutes(app: App, ctx: AppContext): void {
  app.post(
    '/api/chat',
    {
      schema: {
        tags: ['Chat'],
        summary: 'Send a message to the assistant',
        body: ChatBody,
        response: { 200: ChatReply },
      },
      preHandler: async (req) => {
        const { role, id } = req.actor;
        if (role !== 'patient' && role !== 'guest') throw forbidden('The assistant is for patients.');
        // Guests in the waiting room share one address, so their limit is higher. Visitors share the demo's patient.
        await consume(
          ctx,
          id && !ctx.config.publicDemo
            ? { bucket: `chat:${id}`, max: 80, windowMinutes: 5 }
            : { bucket: `chat:${req.ip}`, max: 300, windowMinutes: 5 },
        );
      },
    },
    (req, reply) => mutate(ctx, req, reply, (op) => chat(op, req.body)),
  );
}
