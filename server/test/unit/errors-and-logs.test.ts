import Fastify from 'fastify';
import { Writable } from 'node:stream';
import { expect, it } from 'vitest';
import { logOptions } from '../../src/app.ts';
import { loadConfig } from '../../src/config.ts';
import { fromDatabase } from '../../src/core/errors.ts';

it('keeps tracking links, patient searches and refused rows out of the logs', async () => {
  let log = '';
  const stream = new Writable({ write: (chunk, _encoding, done) => ((log += String(chunk)), done()) });
  const app = Fastify({ logger: { ...logOptions(loadConfig({ LOG_LEVEL: 'info' })), stream } });
  app.get('/*', (req) => {
    req.log.error({ err: Object.assign(new Error('refused'), { detail: 'Failing row contains (SECRET)' }) });
    return 'ok';
  });
  await app.inject('/api/track/SECRET.token');
  await app.inject('/api/patients?q=SECRET%20name&role=patient');
  expect(log).toContain('/api/patients?q=[hidden]&role=patient');
  expect(log).toContain('refused');
  expect(log).not.toContain('SECRET');
});

it.each([
  [{ code: 'ECONNREFUSED' }, 503],
  [{ code: '57P01' }, 503],
  [{ message: 'Connection terminated unexpectedly' }, 503],
  [{ code: '22021' }, 400],
  [{ code: '23P01', constraint: 'appointments_doctor_no_overlap' }, 409],
  [{ code: '42601' }, undefined],
])('answers the database error %j with %s', (error, status) => {
  expect(fromDatabase(Object.assign(new Error(), error))?.status).toBe(status);
});
