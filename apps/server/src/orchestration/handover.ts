import type { Employee, Sender, SessionRecord, switchSchema } from '@agentverse/shared';
import type { z } from 'zod';
import type { Store } from '../db/store.ts';
import type { Live } from '../events/live.ts';
import { AppError, conflict } from '../lib/errors.ts';
import type { ProviderRegistry } from '../providers/registry.ts';
import type { SessionManager } from '../sessions/manager.ts';
import type { Library } from './library.ts';
import type { People } from './people.ts';

interface Parts {
  store: Store;
  bus: Live;
  registry: ProviderRegistry;
  people: People;
  sessions: SessionManager;
  library: Library;
}

/**
 * Another AI in the middle of a conversation. No tool can read the sessions of another one, so
 * what was said goes along as a text, in front of your next message. People you hired keep their
 * desk and change what they run on. A lead stands for one tool, so there the lead of the other
 * tool takes over, and a session gets a new one in the same folder.
 */
export class Handover {
  private readonly p: Parts;
  constructor(p: Parts) {
    this.p = p;
  }

  /** Says who answers from now on. */
  async switch(employeeId: string, b: z.output<typeof switchSchema>, from: Sender): Promise<Employee> {
    const { people, registry, sessions, store } = this.p;
    const e = await people.employee(employeeId), to = registry.get(b.provider);
    if (b.provider === e.provider) return people.edit(e.id, { model: b.model, effort: b.effort });
    if (!registry.isReady(b.provider)) throw conflict(`${to.label} is not connected yet.`, 'Connect it under Settings, Your AIs.');
    this.free(e);
    const old = e.sessionId ? await store.sessions.get(e.sessionId) : null;
    const goesOn = b.bring && old && (await this.said(old.id)) ? old : null;
    const become = { provider: b.provider, model: b.model, effort: b.effort };

    if (e.role === 'staff') {
      const record = await sessions.goOnWith(e.id, become, goesOn?.id ?? null);
      void this.p.bus.record({ type: 'employee.changed', what: `${e.name} now runs on ${to.label}` }, { employeeId: e.id });
      this.tell(e.id, record, goesOn ? `From here on ${to.label} answers, and knows what was said before.` : `From here on ${to.label} answers.`);
      return people.employee(e.id);
    }
    if (e.role === 'session') {
      const next = await this.p.library.begin({ ...become, projectId: e.projectId, path: old?.cwd ?? '', autonomy: e.autonomy, text: '', attachments: [] }, from, goesOn);
      if (goesOn) await this.linked(next, e);
      return next;
    }
    await people.addLead(b.provider);
    const lead = (await people.employees()).find((x) => x.role === 'lead' && x.provider === b.provider);
    if (!lead) throw conflict(`Nobody stands at the front desk for ${to.label} yet.`, 'Wait a moment and try again.');
    if (b.model || b.effort) await people.edit(lead.id, { model: b.model, effort: b.effort });
    if (goesOn) {
      this.free(lead);
      await sessions.launch(lead.id, undefined, goesOn);
      await this.linked(lead, e);
    }
    return people.employee(lead.id);
  }

  private free(e: Employee): void {
    if (this.p.sessions.isBusy(e.id) && !this.p.sessions.isObserved(e.id)) throw new AppError(409, `${e.name} is working right now.`, { code: 'busy', hint: 'Wait until this is done, or stop the work first.' });
  }
  private async said(sessionId: string): Promise<boolean> {
    return (await this.p.store.db.query(`SELECT 1 FROM events WHERE session_id = $1 AND type IN ('message.sent','message.reply') LIMIT 1`, [sessionId])).length > 0;
  }
  /** A line in both conversations, so that each says where the other part is. */
  private async linked(next: Employee, before: Employee): Promise<void> {
    const { registry, store } = this.p, label = (e: Employee) => `${e.name} (${registry.get(e.provider).label})`;
    const now = await this.p.people.employee(next.id);
    const [a, b] = await Promise.all([now.sessionId, before.sessionId].map((id) => (id ? store.sessions.get(id) : null)));
    if (a) this.tell(now.id, a, `This goes on from your conversation with ${label(before)}. What was said there is known here.`);
    if (b) this.tell(before.id, b, `This conversation goes on with ${label(now)}.`);
  }
  private tell(employeeId: string, s: SessionRecord, text: string): void {
    void this.p.bus.record({ type: 'notice', level: 'info', text }, { employeeId, sessionId: s.id });
  }
}
