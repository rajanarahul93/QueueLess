import { Appointment, BookBody, id, localDate, RescheduleBody, StaffBookBody } from '@queueless/shared';
import { z } from 'zod';
import type { AppContext } from '../../core/context.ts';
import { mutate, requireRole, type App } from '../../core/http.ts';
import * as repo from './repo.ts';
import * as service from './service.ts';

export function appointmentRoutes(app: App, ctx: AppContext): void {
  const tags = ['Appointments'];
  const params = z.object({ id });
  const patient = { preHandler: requireRole('patient') };
  const staff = { preHandler: requireRole('receptionist', 'admin') };
  const canChange = { preHandler: requireRole('patient', 'receptionist', 'admin') };

  app.get(
    '/api/appointments/mine',
    { ...patient, schema: { tags, summary: 'My visits, latest first', response: { 200: z.array(Appointment) } } },
    (req) => repo.listAppointments(ctx.db, { patientId: req.actor.id! }),
  );
  app.get(
    '/api/appointments',
    {
      ...staff,
      schema: {
        tags,
        summary: 'Appointments on a day',
        querystring: z.object({ date: localDate, doctorId: id.optional() }),
        response: { 200: z.array(Appointment) },
      },
    },
    (req) =>
      repo.listAppointments(ctx.db, {
        date: req.query.date,
        ...(req.query.doctorId ? { doctorId: req.query.doctorId } : {}),
      }),
  );
  app.get(
    '/api/appointments/needs-reschedule',
    {
      ...staff,
      schema: { tags, summary: 'Bookings affected by a schedule change', response: { 200: z.array(Appointment) } },
    },
    () => repo.listAppointments(ctx.db, { needsRescheduleAfter: ctx.clock() }),
  );
  app.post(
    '/api/appointments',
    { ...patient, schema: { tags, summary: 'Book a visit', body: BookBody, response: { 201: Appointment } } },
    async (req, reply) =>
      reply.code(201).send(await mutate(ctx, req, reply, (op) => service.book(op, req.body, op.actor.id!))),
  );
  app.post(
    '/api/appointments/for-patient',
    {
      ...staff,
      schema: { tags, summary: 'Book for a registered patient', body: StaffBookBody, response: { 201: Appointment } },
    },
    async (req, reply) =>
      reply.code(201).send(await mutate(ctx, req, reply, (op) => service.book(op, req.body, req.body.patientId))),
  );
  app.post(
    '/api/appointments/:id/reschedule',
    {
      ...canChange,
      schema: { tags, summary: 'Move a visit', params, body: RescheduleBody, response: { 200: Appointment } },
    },
    (req, reply) => mutate(ctx, req, reply, (op) => service.reschedule(op, req.params.id, req.body.startAt)),
  );
  app.post(
    '/api/appointments/:id/cancel',
    { ...canChange, schema: { tags, summary: 'Cancel a visit', params, response: { 200: Appointment } } },
    (req, reply) => mutate(ctx, req, reply, (op) => service.cancel(op, req.params.id)),
  );
}
