import { isLoopback, loadConfig } from './config.ts';
import { openDb } from './db/db.ts';
import { createApp } from './http/app.ts';
import { createLog } from './lib/log.ts';
import { errorMessage } from './lib/errors.ts';
import { createOffice } from './office.ts';

const config = loadConfig();
const log = createLog(config.logLevel);

process.on('unhandledRejection', (e) => log.error({ err: errorMessage(e), stack: e instanceof Error ? e.stack : undefined }, 'unhandled rejection'));

const db = await openDb(config, log).catch((e: unknown) => {
  log.fatal({ err: errorMessage(e) }, config.databaseUrl ? 'could not open the database at DATABASE_URL' : `could not open the database in ${config.dataDir}. Is AgentVerse already running?`);
  process.exit(1);
});
const office = await createOffice(config, db, log);
await office.start();
const { http } = await createApp(office);

let stopping = false;
const stop = async (signal: string) => {
  if (stopping) process.exit(1);
  stopping = true;
  log.info({ signal }, 'closing sessions and stopping');
  setTimeout(() => process.exit(1), 15_000).unref();
  await http.close().catch(() => undefined);
  await office.stop().catch((e: unknown) => log.error({ err: errorMessage(e) }, 'could not stop cleanly'));
  process.exit(0);
};
process.on('SIGINT', () => void stop('SIGINT'));
process.on('SIGTERM', () => void stop('SIGTERM'));

try {
  await http.listen({ host: config.host, port: config.port });
} catch (e) {
  log.fatal({ err: errorMessage(e) }, `could not listen on ${config.host}:${config.port}`);
  process.exit(1);
}
const at = `http://${isLoopback(config.host) ? 'localhost' : config.host}:${config.port}`;
log.info({ database: db.kind, data: config.dataDir }, config.webDir ? `AgentVerse is running at ${at}` : `AgentVerse server is running at ${at}. Open the web app at http://localhost:5173`);
if (!isLoopback(config.host) && (await office.auth.needsSetup())) log.warn(`Setup code for creating the owner account: ${office.auth.setupCode}`);
