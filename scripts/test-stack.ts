/**
 * The browser and load tests use their own Compose project, ports and database, so they never touch the demo.
 * Every setting is fixed here, because a local .env file could otherwise point them somewhere else.
 */
import { execFileSync } from 'node:child_process';

const PORT = process.env.TEST_APP_PORT ?? '8089';
export const TEST_URL = `http://localhost:${PORT}`;

export const compose = (...args: string[]) =>
  execFileSync('docker', ['compose', ...args], {
    stdio: ['ignore', 'ignore', 'inherit'],
    env: {
      ...process.env,
      COMPOSE_PROJECT_NAME: 'queueless-test',
      COMPOSE_FILE: 'docker-compose.yml',
      COMPOSE_PROGRESS: 'quiet',
      APP_ENV: 'test',
      APP_PORT: PORT,
      APP_SECRET: 'local-development-secret-change-me-please',
      DB_NAME: 'queueless_test',
      DB_PASSWORD: 'queueless',
      DB_PORT: process.env.TEST_DB_PORT ?? '5435',
      PUBLIC_URL: TEST_URL,
      // The load test sends everything from one address.
      API_RATE_PER_IP: '100000',
    },
  });

/** Asks the running app itself, so a wrong address is caught before anything is changed. */
export async function assertTestDatabase(url: string): Promise<void> {
  const ready = (await (await fetch(`${url}/health/ready`)).json()) as { testDatabase?: boolean };
  if (ready.testDatabase !== true) throw new Error(`Refusing to run: ${url} does not use a test database.`);
}

/**
 * A timezone where it is now between 12:00 and 13:00. A clinic's queue belongs to one calendar day, so tests that
 * book for today need hours left in that day. In a fixed timezone they fail every evening.
 */
export function middayTimezone(now = new Date()): string {
  const hour = now.getUTCHours();
  return `Etc/GMT${hour < 12 ? '' : '+'}${hour - 12}`; // In these names, "-5" means five hours ahead of UTC.
}

export async function startTestStack(timezone = 'Asia/Kolkata'): Promise<void> {
  compose('up', '-d', '--build', '--wait');
  await assertTestDatabase(TEST_URL);
  compose('run', '--rm', 'migrate', 'node', 'server/src/db/reset-cli.ts', timezone);
}

/** Stops the containers but keeps them, so their logs can still be read. */
export const stopTestStack = () => void compose('stop');
