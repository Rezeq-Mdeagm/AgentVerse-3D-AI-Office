import { loadConfig } from './config.ts';
import { openDb } from './db/db.ts';
import { createLog } from './lib/log.ts';
import { createOffice } from './office.ts';

/* Prints what works on this computer and what still needs setting up. */
const config = loadConfig();
const log = createLog('silent');
const line = (ok: boolean | null, name: string, text: string) => console.log(`${ok === null ? 'todo ' : ok ? 'ok   ' : 'error'}  ${name.padEnd(28)} ${text}`);

line(Number(process.versions.node.split('.')[0]) >= 22, 'Node.js', process.versions.node);
line(true, 'Data folder', config.dataDir);
line(!!config.webDir || null, 'Web app', config.webDir ? 'built' : 'not built yet: run "npm run build", or use "npm run dev"');
try {
  const db = await openDb(config, log);
  line(true, 'Database', db.kind === 'embedded' ? 'embedded Postgres in the data folder' : 'Postgres at DATABASE_URL');
  const office = await createOffice(config, db, log);
  for (const id of office.registry.ids()) {
    const p = await office.registry.check(id);
    line(p.state === 'ready' ? true : p.state === 'needs_setup' ? null : false, p.label, p.detail);
    for (const s of p.setup) console.log(`       ${''.padEnd(28)} - ${s}`);
  }
  await office.stop();
} catch (e) {
  line(false, 'Database', `${(e as Error).message} (is AgentVerse running? Stop it before running the doctor.)`);
}
process.exit(0);
