import { isLoopback, loadConfig } from './config.ts';
import { openDb } from './db/db.ts';
import { createApp } from './http/app.ts';
import { claimDatabase, claimFolder, portFree, type Claim } from './lib/claim.ts';
import { createLog } from './lib/log.ts';
import { errorMessage } from './lib/errors.ts';
import { createOffice } from './office.ts';

const config = loadConfig();
const log = createLog(config.logLevel);
const quit = (text: string, more: object = {}): never => {
  log.fatal(more, text);
  process.exit(1);
};

process.on('unhandledRejection', (e) => log.error({ err: errorMessage(e), stack: e instanceof Error ? e.stack : undefined }, 'unhandled rejection'));

/* ---------- is anything in the way? Checked before the database is touched ---------- */

const address = `http://${isLoopback(config.host) || config.host === '0.0.0.0' || config.host === '::' ? 'localhost' : config.host}:${config.port}`;
let claim: Claim | null = null;
if (!config.databaseUrl) {
  const c = await claimFolder(config.dataDir, address);
  if ('by' in c) quit(`AgentVerse is already running${c.by ? ` at ${c.by}` : ''} with this data folder. Use that one, or stop it first.`);
  else claim = c;
}
if (!(await portFree(config.host, config.port))) quit(`Another program already uses port ${config.port}. Put PORT=${config.port + 1} in the .env file, or stop the other program.`);

const db = await openDb(config, log).catch((e: unknown) => quit(config.databaseUrl ? 'Could not open the database at DATABASE_URL.' : `Could not open the database in ${config.dataDir}.`, { err: errorMessage(e) }));

const lost = () => quit('Another server runs the agents of this office now. This one stops, so nothing happens twice.');
if (config.databaseUrl) {
  const c = await claimDatabase(db, address, lost);
  if (!('by' in c)) claim = c;
  else if (!config.redisUrl) quit(`Another AgentVerse server${c.by ? ` (${c.by})` : ''} already uses this database. Stop it first, or set REDIS_URL on both to run them together.`);
}

/* ---------- start ---------- */

const office = await createOffice(config, db, log);
if (claim) await office.start();
const app = await createApp(office);
if (claim) await app.lead();

/** This server only shows the office, until the one that runs the agents is gone. */
const standBy = claim ? null : setInterval(() => {
  if (claim) return;
  void (async () => {
    const c = await claimDatabase(db, address, lost, { wait: false });
    if ('by' in c) return;
    claim = c;
    clearInterval(standBy!);
    log.info('the other server is gone, so this one runs the agents now');
    await office.start();
    await app.lead();
    app.hub.refresh();
  })().catch((e: unknown) => log.warn({ err: errorMessage(e) }, 'could not check on the other server'));
}, 5000);

let stopping = false;
const stop = async (signal: string) => {
  if (stopping) process.exit(1);
  stopping = true;
  log.info({ signal }, 'closing sessions and stopping');
  setTimeout(() => process.exit(1), 15_000).unref();
  if (standBy) clearInterval(standBy);
  await app.http.close().catch(() => undefined);
  await office.stop(claim).catch((e: unknown) => log.error({ err: errorMessage(e) }, 'could not stop cleanly'));
  process.exit(0);
};
process.on('SIGINT', () => void stop('SIGINT'));
process.on('SIGTERM', () => void stop('SIGTERM'));

try {
  await app.http.listen({ host: config.host, port: config.port });
} catch (e) {
  quit(`Could not listen on ${config.host}:${config.port}.`, { err: errorMessage(e) });
}
log.info({ database: db.kind, data: config.dataDir, ...(claim ? {} : { role: 'shows the office, another server runs the agents' }) }, config.webDir ? `AgentVerse is running at ${address}` : `AgentVerse server is running at ${address}. Open the web app at http://localhost:5173`);
if (!isLoopback(config.host) && (await office.auth.needsSetup())) log.warn(`Setup code for creating the owner account: ${office.auth.setupCode}`);
