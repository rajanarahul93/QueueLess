import {
  CheckInBody,
  DoctorQueue,
  EmergencyBody,
  id,
  MoveBody,
  Ok,
  QueueEntry,
  Tracking,
  TrackingLink,
  WalkInBody,
  WalkInResult,
} from '@queueless/shared';
import { z } from 'zod';
import type { AppContext, Op } from '../../core/context.ts';
import { invalid } from '../../core/errors.ts';
import { mutate, readOp, requireRole, type App } from '../../core/http.ts';
import { isValidCheckInCode } from '../checkin/code.ts';
import * as service from './service.ts';

export function queueRoutes(app: App, ctx: AppContext): void {
  const tags = ['Queue'];
  const params = z.object({ id });
  const reception = { onRequest: requireRole('receptionist') };
  const doctor = { onRequest: requireRole('doctor') };
  const either = { onRequest: requireRole('receptionist', 'doctor') };
  const patient = { onRequest: requireRole('patient') };

  app.get(
    '/api/queues',
    {
      ...reception,
      schema: { tags, summary: 'Today’s queue for every doctor', response: { 200: z.array(DoctorQueue) } },
    },
    (req) => service.getQueues(readOp(ctx, req)),
  );
  app.get(
    '/api/queues/own',
    { ...doctor, schema: { tags, summary: 'The logged-in doctor’s queue', response: { 200: DoctorQueue } } },
    (req) => service.getOwnQueue(readOp(ctx, req)),
  );
  app.get(
    '/api/queues/mine',
    { ...patient, schema: { tags, summary: 'My places in today’s queues', response: { 200: z.array(Tracking) } } },
    (req) => service.trackMine(readOp(ctx, req)),
  );
  app.get(
    '/api/track/:token',
    {
      schema: {
        tags,
        summary: 'A walk-in’s place, from their private link',
        params: z.object({ token: z.string().max(120) }),
        response: { 200: Tracking },
      },
    },
    (req) => service.trackByToken(readOp(ctx, req), req.params.token),
  );

  app.post(
    '/api/check-in',
    {
      ...patient,
      schema: {
        tags,
        summary: 'Check in with the waiting-room QR code',
        body: CheckInBody,
        response: { 200: QueueEntry },
      },
    },
    (req, reply) =>
      // The code is checked inside, so repeating a check-in that worked still succeeds after the code expires.
      mutate(ctx, req, reply, (op) => {
        if (!isValidCheckInCode(ctx.config.APP_SECRET, req.body.code, op.now)) {
          throw invalid(
            'code_expired',
            'This check-in code has expired. Please scan the screen in the waiting room again.',
          );
        }
        return service.checkIn(op, req.body.appointmentId);
      }),
  );
  app.post(
    '/api/appointments/:id/check-in',
    {
      ...reception,
      schema: { tags, summary: 'Check a patient in at the desk', params, response: { 200: QueueEntry } },
    },
    (req, reply) => mutate(ctx, req, reply, (op) => service.checkIn(op, req.params.id)),
  );
  app.post(
    '/api/appointments/:id/no-show',
    {
      ...reception,
      schema: { tags, summary: 'Mark a booked patient who never arrived', params, response: { 200: Ok } },
    },
    (req, reply) =>
      mutate(ctx, req, reply, async (op) => {
        await service.markAppointmentNoShow(op, req.params.id);
        return { ok: true as const };
      }),
  );
  app.post(
    '/api/queue/walk-ins',
    { ...reception, schema: { tags, summary: 'Add a walk-in', body: WalkInBody, response: { 201: WalkInResult } } },
    async (req, reply) => reply.code(201).send(await mutate(ctx, req, reply, (op) => service.addWalkIn(op, req.body))),
  );
  app.get(
    '/api/queue/:id/tracking-link',
    {
      ...reception,
      schema: {
        tags,
        summary: 'Show a walk-in’s tracking link again',
        params,
        response: { 200: TrackingLink },
      },
    },
    (req) => service.trackingLink(readOp(ctx, req), req.params.id),
  );
  app.post(
    '/api/queue/call-next',
    { ...doctor, schema: { tags, summary: 'Call the next patient', response: { 200: QueueEntry } } },
    (req, reply) => mutate(ctx, req, reply, (op) => service.callNext(op, op.actor.id!)),
  );
  app.post(
    '/api/queue/:id/move',
    {
      ...reception,
      schema: { tags, summary: 'Reorder a waiting patient', params, body: MoveBody, response: { 200: QueueEntry } },
    },
    (req, reply) =>
      mutate(ctx, req, reply, (op) => service.move(op, req.params.id, req.body.beforeId, req.body.reason)),
  );
  app.post(
    '/api/queue/:id/emergency',
    {
      ...reception,
      schema: {
        tags,
        summary: 'Raise or clear an emergency',
        params,
        body: EmergencyBody,
        response: { 200: QueueEntry },
      },
    },
    (req, reply) =>
      mutate(ctx, req, reply, (op) => service.setEmergency(op, req.params.id, req.body.isEmergency, req.body.reason)),
  );

  const actions: [
    path: string,
    summary: string,
    access: typeof either,
    run: (op: Op, id: string) => Promise<QueueEntry>,
  ][] = [
    ['start', 'Start the consultation', doctor, service.startConsultation],
    ['finish', 'Finish the consultation', doctor, service.finishConsultation],
    ['return', 'Put a called patient back in the queue', either, service.returnToQueue],
    ['no-show', 'Mark a queued patient as a no-show', either, service.markNoShow],
    ['leave', 'Record that a patient left', reception, service.markLeft],
    ['restore', 'Bring a no-show back', reception, service.restore],
  ];
  for (const [path, summary, access, run] of actions) {
    app.post(
      `/api/queue/:id/${path}`,
      { ...access, schema: { tags, summary, params, response: { 200: QueueEntry } } },
      (req, reply) => mutate(ctx, req, reply, (op) => run(op, req.params.id)),
    );
  }
}
