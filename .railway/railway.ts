/**
 * The public demo on Railway. Only the Railway command line reads this file. See docs/DEPLOY_RAILWAY.md.
 * One public service (web) in front of two private API copies and a private database, all in Singapore.
 */
import { defineRailway, github, postgres, project, service } from 'railway/iac';

const SINGAPORE = 'asia-southeast1-eqsg3a';
const source = github('rajanarahul93/QueueLess', { branch: 'main', checkSuites: true }); // Waits for CI.
const limits = (memoryMB: number) => ({ containers: { cpu: 1, memoryBytes: memoryMB * 1024 * 1024 } });
const apiImage = { builder: 'DOCKERFILE', dockerfilePath: 'server/Dockerfile' } as const;

export default defineRailway(() => {
  const db = postgres('Postgres', { region: SINGAPORE });

  const api = service('api', {
    source,
    build: apiImage,
    replicas: { [SINGAPORE]: 2 },
    // Runs once per deploy, before either copy starts. If it fails, the old version stays up.
    preDeploy: 'node server/src/db/setup-cli.ts',
    healthcheck: '/health/ready',
    healthcheckTimeout: 60,
    deploy: {
      restartPolicyType: 'ALWAYS',
      // nginx looks addresses up every 5 seconds, so the old copies stay until it knows the new ones.
      overlapSeconds: 15,
      drainingSeconds: 15,
      limitOverride: limits(512),
    },
    env: {
      APP_ENV: 'demo',
      PORT: '4000',
      PUBLIC_URL: 'https://${{web.RAILWAY_PUBLIC_DOMAIN}}',
      APP_SECRET: { generator: '${{secret(64)}}', isSealed: true },
      DATABASE_URL: db.env.DATABASE_URL,
    },
  });

  const web = service('web', {
    source,
    build: { builder: 'DOCKERFILE', dockerfilePath: 'web/Dockerfile' },
    replicas: { [SINGAPORE]: 1 },
    healthcheck: '/',
    healthcheckTimeout: 60,
    deploy: { restartPolicyType: 'ALWAYS', limitOverride: limits(256) },
    env: {
      PORT: '8080',
      // This one name stands for both API copies.
      API_SERVERS: 'server api.railway.internal:4000 resolve max_fails=2 fail_timeout=5s;',
      // Only Railway's edge can reach this service, and it replaces any X-Real-IP a visitor sends.
      REAL_IP_RULES: 'set_real_ip_from 0.0.0.0/0; set_real_ip_from ::/0; real_ip_header X-Real-IP;',
      NGINX_ENTRYPOINT_WORKER_PROCESSES_AUTOTUNE: '1',
    },
  });

  // Every 6 hours: 3 am, 9 am, 3 pm and 9 pm in India. The schedule is in UTC.
  const reset = service('reset', {
    source,
    build: apiImage,
    replicas: { [SINGAPORE]: 1 },
    start: 'node server/src/db/reset-cli.ts',
    deploy: { cronSchedule: '30 3,9,15,21 * * *', restartPolicyType: 'NEVER', limitOverride: limits(512) },
    env: { APP_ENV: 'demo', DATABASE_URL: db.env.DATABASE_URL },
  });

  return project('queueless', { resources: [db, api, web, reset] });
});
