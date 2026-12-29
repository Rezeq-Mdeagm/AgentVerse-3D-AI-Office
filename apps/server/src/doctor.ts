import { isLoopback, loadConfig } from './config.ts';
import { openDb } from './db/db.ts';
import { claimFolder, portFree } from './lib/claim.ts';
import { createLog } from './lib/log.ts';
import { createOffice } from './office.ts';

/* Prints what works on this computer and what still needs setting up. Changes nothing. */
const config = loadConfig();
const log = createLog('silent');
const line = (ok: boolean | null, name: string, text: string) => console.log(`${ok === null ? 'todo ' : ok ? 'ok   ' : 'error'}  ${name.padEnd(24)} ${text}`);
const more = (text: string) => console.log(`       ${''.padEnd(24)} - ${text}`);

const [major = 0, minor = 0] = process.versions.node.split('.').map(Number);
const nodeOk = major > 22 || (major === 22 && minor >= 12);
line(nodeOk, 'Node.js', nodeOk ? process.versions.node : `${process.versions.node}, but 22.12 or newer is needed. Get it from https://nodejs.org`);
line(true, 'Data folder', config.dataDir);
line(!!config.webDir || null, 'Web app', config.webDir ? 'built' : 'not built yet. "npm start" does that by itself');

const claim = config.databaseUrl ? null : await claimFolder(config.dataDir, 'the doctor');
if (claim && 'by' in claim) {
  line(true, 'Server', `running${claim.by ? ` at ${claim.by}` : ''}`);
  more('Its settings show which agents are connected. To check them here, stop the server first.');
  process.exit(0);
}
const free = await portFree(config.host, config.port);
line(free || (config.databaseUrl ? null : false), 'Port', free ? `${config.port} is free` : `${config.port} is in use, by AgentVerse or another program. PORT in the .env file changes it`);
if (!isLoopback(config.host)) line(null, 'Reachable from', 'other computers. Use HTTPS in front of it, see docs/SECURITY.md');
try {
  const db = await openDb(config, log);
  line(true, 'Database', db.kind === 'embedded' ? 'built in, inside the data folder' : 'Postgres at DATABASE_URL');
  const office = await createOffice(config, db, log);
  for (const id of office.registry.ids()) {
    const p = await office.registry.check(id);
    line(p.state === 'ready' ? true : p.state === 'needs_setup' ? null : false, p.label, p.detail);
    p.setup.forEach(more);
  }
  await office.stop();
} catch (e) {
  line(false, 'Database', (e as Error).message);
}
process.exit(0);
