export const ADMIN_URL =
  process.env.QUEUELESS_TEST_DATABASE_URL ?? 'postgres://queueless:queueless@localhost:5434/queueless';
export const TEMPLATE = 'qltest_template';

export function urlFor(database: string): string {
  const url = new URL(ADMIN_URL);
  url.pathname = `/${database}`;
  return url.toString();
}
