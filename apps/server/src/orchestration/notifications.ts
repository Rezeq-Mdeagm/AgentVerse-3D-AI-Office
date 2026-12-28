import type { Notification, NotificationKind } from '@agentverse/shared';
import type { Store } from '../db/store.ts';
import type { Live } from '../events/live.ts';

export class Notifications {
  private readonly store: Store;
  private readonly bus: Live;
  constructor(store: Store, bus: Live) {
    this.store = store;
    this.bus = bus;
  }

  async add(kind: NotificationKind, title: string, body: string, ref: { employeeId?: string | null; taskId?: string | null } = {}): Promise<Notification> {
    const n = await this.store.notifications.insert({ kind, title, body: body.slice(0, 600), employeeId: ref.employeeId ?? null, taskId: ref.taskId ?? null });
    this.bus.upsert('notifications', n);
    return n;
  }

  async read(ids: string[] | 'all'): Promise<void> {
    const rows =
      ids === 'all'
        ? await this.store.db.query('UPDATE notifications SET read_at = now() WHERE read_at IS NULL RETURNING *')
        : await this.store.db.query('UPDATE notifications SET read_at = now() WHERE read_at IS NULL AND id = ANY($1::uuid[]) RETURNING *', [ids]);
    if (rows.length) this.bus.upsert('notifications', ...rows.map((r) => this.store.notifications.toEntity(r)));
  }
}
