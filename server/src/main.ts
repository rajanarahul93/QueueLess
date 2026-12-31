import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { startMaintenance } from './jobs/maintenance.ts';

const config = loadConfig();
const { app, ctx } = await buildApp(config);
// Runs after the last request is answered and before the database closes.
app.addHook('onClose', startMaintenance(ctx));

let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  app.log.info({ signal }, 'shutting down');
  // Force exit if a connection refuses to drain.
  setTimeout(() => process.exit(1), 10_000).unref();
  await app.close();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ host: config.HOST, port: config.PORT });
