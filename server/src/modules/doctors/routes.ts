import {
  CreateDoctorBody,
  CreateExceptionBody,
  DaySlots,
  Doctor,
  DoctorCard,
  DoctorSchedule,
  id,
  localDate,
  ResetLink,
  UpdateDoctorBody,
  WeeklyRulesBody,
} from '@queueless/shared';
import { z } from 'zod';
import type { AppContext } from '../../core/context.ts';
import { mutate, readOp, requireRole, type App } from '../../core/http.ts';
import { listDoctors } from './repo.ts';
import * as service from './service.ts';

export function doctorRoutes(app: App, ctx: AppContext): void {
  const params = z.object({ id });
  const admin = { preHandler: requireRole('admin') };
  const scheduler = { preHandler: requireRole('doctor', 'admin') };
  const tags = ['Doctors'];

  app.get(
    '/api/doctors',
    { schema: { tags, summary: 'Active doctors and their next free slot', response: { 200: z.array(DoctorCard) } } },
    (req) => service.listDoctorCards(readOp(ctx, req)),
  );
  app.get(
    '/api/doctors/all',
    {
      preHandler: requireRole('receptionist', 'admin'),
      schema: { tags, summary: 'All doctors, including inactive', response: { 200: z.array(Doctor) } },
    },
    () => listDoctors(ctx.db, { activeOnly: false }),
  );
  app.get(
    '/api/doctors/:id/slots',
    {
      schema: {
        tags,
        summary: 'Slots by clinic-local day',
        params,
        querystring: z.object({ from: localDate.optional(), days: z.coerce.number().int().min(1).max(31).default(7) }),
        response: { 200: z.array(DaySlots) },
      },
    },
    (req) => service.listSlots(readOp(ctx, req), req.params.id, req.query.from, req.query.days),
  );
  app.post(
    '/api/doctors',
    {
      ...admin,
      schema: {
        tags,
        summary: 'Add a doctor',
        body: CreateDoctorBody,
        response: { 201: z.object({ doctor: Doctor, resetLink: ResetLink }) },
      },
    },
    async (req, reply) =>
      reply
        .code(201)
        .send(
          await ctx.db.transaction().execute((trx) => service.createDoctor({ ...readOp(ctx, req), db: trx }, req.body)),
        ),
  );
  app.put(
    '/api/doctors/:id',
    {
      ...admin,
      schema: { tags, summary: 'Update a doctor', params, body: UpdateDoctorBody, response: { 200: Doctor } },
    },
    (req, reply) => mutate(ctx, req, reply, (op) => service.updateDoctor(op, req.params.id, req.body)),
  );

  app.get(
    '/api/doctors/:id/schedule',
    {
      ...scheduler,
      schema: { tags, summary: 'Weekly hours and one-off changes', params, response: { 200: DoctorSchedule } },
    },
    (req) => service.getSchedule(readOp(ctx, req), req.params.id),
  );
  app.put(
    '/api/doctors/:id/schedule',
    {
      ...scheduler,
      schema: {
        tags,
        summary: 'Replace weekly hours',
        params,
        body: WeeklyRulesBody,
        response: { 200: DoctorSchedule },
      },
    },
    (req, reply) =>
      mutate(ctx, req, reply, (op) => service.setWeeklyRules(op, req.params.id, req.body.rules, req.body.confirm)),
  );
  app.post(
    '/api/doctors/:id/exceptions',
    {
      ...scheduler,
      schema: {
        tags,
        summary: 'Add a break, leave or extra hours',
        params,
        body: CreateExceptionBody,
        response: { 200: DoctorSchedule },
      },
    },
    (req, reply) => mutate(ctx, req, reply, (op) => service.addException(op, req.params.id, req.body)),
  );
  app.delete(
    '/api/doctors/:id/exceptions/:exceptionId',
    {
      ...scheduler,
      schema: {
        tags,
        summary: 'Remove a one-off change',
        params: z.object({ id, exceptionId: id }),
        querystring: z.object({ confirm: z.stringbool().default(false) }),
        response: { 200: DoctorSchedule },
      },
    },
    (req, reply) =>
      mutate(ctx, req, reply, (op) =>
        service.removeException(op, req.params.id, req.params.exceptionId, req.query.confirm),
      ),
  );
}
