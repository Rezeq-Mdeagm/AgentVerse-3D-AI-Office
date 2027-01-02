import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { VERSION, type AgentEvent, type ClientMessage, type EntityName, type LiveDelta, type ServerMessage, type Snapshot, type User } from '@agentverse/shared';
import type { Office } from '../office.ts';
import { errorMessage } from '../lib/errors.ts';

interface Client {
  ws: WebSocket;
  user: User;
  token: string;
  watching: Set<string>;
  alive: boolean;
  ready: boolean;
}

const FLUSH_MS = 40;
/** Above this much unsent data a client only gets finished messages, not streaming text. */
const SLOW_BYTES = 1_000_000;

export interface HubAuth {
  allowed(req: IncomingMessage): boolean;
  token(req: IncomingMessage): string | undefined;
  snapshot(token: string): Promise<Snapshot>;
}

/** Streams the office to browsers. Changes within one tick are merged into one message. */
export class Hub {
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  private readonly clients = new Set<Client>();
  private upserts = new Map<EntityName, Map<string, unknown>>();
  private removes = new Map<EntityName, Set<string>>();
  private events: AgentEvent[] = [];
  private deltas = new Map<string, Map<string, LiveDelta>>();
  private other: ServerMessage[] = [];
  private timer: NodeJS.Timeout | null = null;
  private readonly beat: NodeJS.Timeout;
  private readonly off: () => void;
  private readonly office: Office;
  private readonly auth: HubAuth;

  constructor(server: Server, office: Office, auth: HubAuth) {
    this.office = office;
    this.auth = auth;
    server.on('upgrade', (req, socket, head) => void this.upgrade(req, socket, head));
    this.off = office.live.subscribe((m) => this.take(m));
    this.beat = setInterval(() => void this.heartbeat(), 25_000);
  }

  /** How many browsers show the office from here. */
  get size(): number {
    return this.clients.size;
  }

  private async upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    const refuse = (status: string) => {
      socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
    };
    socket.on('error', () => undefined);
    if (new URL(req.url ?? '/', 'http://x').pathname !== '/ws') return refuse('404 Not Found');
    if (!this.auth.allowed(req)) return refuse('403 Forbidden');
    const token = this.auth.token(req);
    const user = await this.office.auth.userFor(token).catch(() => null);
    if (!user || !token) return refuse('401 Unauthorized');
    this.wss.handleUpgrade(req, socket, head, (ws) => this.join(ws, user, token));
  }

  private join(ws: WebSocket, user: User, token: string): void {
    const c: Client = { ws, user, token, watching: new Set(), alive: true, ready: false };
    this.clients.add(c);
    ws.on('pong', () => (c.alive = true));
    ws.on('close', () => this.clients.delete(c));
    ws.on('error', () => ws.terminate());
    ws.on('message', (raw) => {
      let m: ClientMessage;
      try {
        m = JSON.parse(String(raw)) as ClientMessage;
      } catch {
        return;
      }
      if (m.t === 'ping') this.sendTo(c, { t: 'pong' });
      else if (m.t === 'watch' && Array.isArray(m.employeeIds)) c.watching = new Set(m.employeeIds.slice(0, 200).map(String));
    });
    this.sendTo(c, { t: 'hello', user, version: VERSION, serverTime: new Date().toISOString() });
    this.load(c);
  }

  /** Sends the whole office to everyone again, for example after this server took over from another one. */
  refresh(): void {
    for (const c of this.clients) this.load(c);
  }
  private load(c: Client): void {
    void this.auth
      .snapshot(c.token)
      .then((snapshot) => {
        // Marked ready first: anything that changed meanwhile is sent again and is never older.
        c.ready = true;
        this.sendTo(c, { t: 'snapshot', snapshot });
      })
      .catch((e) => {
        this.office.log.error({ err: errorMessage(e) }, 'snapshot failed');
        c.ws.close(1011, 'snapshot failed');
      });
  }

  private sendTo(c: Client, m: ServerMessage): void {
    if (c.ws.readyState === WebSocket.OPEN) c.ws.send(JSON.stringify(m));
  }

  private take(m: ServerMessage): void {
    if (!this.clients.size) return;
    switch (m.t) {
      case 'upsert': {
        let map = this.upserts.get(m.entity);
        if (!map) this.upserts.set(m.entity, (map = new Map()));
        for (const i of m.items as { id: string }[]) {
          map.set(i.id, i);
          this.removes.get(m.entity)?.delete(i.id);
        }
        break;
      }
      case 'remove': {
        let set = this.removes.get(m.entity);
        if (!set) this.removes.set(m.entity, (set = new Set()));
        for (const id of m.ids) {
          set.add(id);
          this.upserts.get(m.entity)?.delete(id);
        }
        break;
      }
      case 'events':
        this.events.push(...m.items);
        break;
      case 'delta':
        for (const d of m.items) {
          let map = this.deltas.get(d.employeeId);
          if (!map) this.deltas.set(d.employeeId, (map = new Map()));
          const key = `${d.kind}|${d.id}`;
          const old = map.get(key);
          map.set(key, old && 'text' in old && 'text' in d ? { ...d, text: old.text + d.text } : d);
        }
        break;
      default:
        this.other.push(m);
    }
    this.timer ??= setTimeout(() => this.flush(), FLUSH_MS);
  }

  private flush(): void {
    this.timer = null;
    const out: ServerMessage[] = [...this.other];
    for (const [entity, map] of this.upserts) if (map.size) out.push({ t: 'upsert', entity, items: [...map.values()] as never });
    for (const [entity, ids] of this.removes) if (ids.size) out.push({ t: 'remove', entity, ids: [...ids] });
    if (this.events.length) out.push({ t: 'events', items: this.events });
    const shared = out.map((m) => JSON.stringify(m));
    const live = new Map([...this.deltas].map(([id, map]) => [id, JSON.stringify({ t: 'delta', items: [...map.values()] })]));
    this.upserts = new Map();
    this.removes = new Map();
    this.events = [];
    this.deltas = new Map();
    this.other = [];
    for (const c of this.clients) {
      if (!c.ready || c.ws.readyState !== WebSocket.OPEN) continue;
      for (const s of shared) c.ws.send(s);
      if (c.ws.bufferedAmount > SLOW_BYTES) continue;
      for (const [id, s] of live) if (c.watching.has(id)) c.ws.send(s);
    }
  }

  private async heartbeat(): Promise<void> {
    for (const c of this.clients) {
      if (!c.alive) {
        c.ws.terminate();
        continue;
      }
      c.alive = false;
      c.ws.ping();
      const user = await this.office.auth.userFor(c.token).catch(() => c.user);
      if (!user) {
        this.sendTo(c, { t: 'bye', reason: 'You were signed out.' });
        c.ws.close(4001, 'signed out');
      } else c.user = user;
    }
  }

  close(): void {
    clearInterval(this.beat);
    if (this.timer) clearTimeout(this.timer);
    this.off();
    for (const c of this.clients) c.ws.close(1001, 'The server is stopping');
    this.wss.close();
  }
}
