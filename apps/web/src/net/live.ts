import type { ClientMessage, ServerMessage } from '@agentverse/shared';
import { receive, useOffice } from '../state/office.ts';

/** One connection to the server that heals itself. */
class LiveLink {
  private ws: WebSocket | null = null;
  private tries = 0;
  private timer = 0;
  private ping = 0;
  private lastSeen = 0;
  private wanted = false;
  private readonly watchers = new Map<string, Set<string>>();
  private sent = '';

  start(): void {
    if (this.wanted) return;
    this.wanted = true;
    this.open();
    window.addEventListener('online', this.now);
    document.addEventListener('visibilitychange', this.now);
  }
  stop(): void {
    this.wanted = false;
    clearTimeout(this.timer);
    clearInterval(this.ping);
    window.removeEventListener('online', this.now);
    document.removeEventListener('visibilitychange', this.now);
    this.ws?.close();
    this.ws = null;
    useOffice.setState({ ready: false, link: 'connecting', user: null });
  }

  private readonly now = (): void => {
    if (this.wanted && document.visibilityState === 'visible' && (!this.ws || this.ws.readyState > 1)) {
      clearTimeout(this.timer);
      this.open();
    }
  };

  private open(): void {
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    this.ws = ws;
    this.sent = '';
    ws.onopen = () => {
      this.tries = 0;
      this.lastSeen = Date.now();
      this.tellWatched();
      clearInterval(this.ping);
      this.ping = window.setInterval(() => {
        // A connection that went silent is closed, so it can be opened again.
        if (Date.now() - this.lastSeen > 45_000) ws.close();
        else this.send({ t: 'ping' });
      }, 15_000);
    };
    ws.onmessage = (e) => {
      this.lastSeen = Date.now();
      const m = JSON.parse(String(e.data)) as ServerMessage;
      if (m.t === 'bye') window.dispatchEvent(new Event('agentverse:signed-out'));
      else receive(m);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      clearInterval(this.ping);
      this.ws = null;
      if (!this.wanted) return;
      useOffice.setState({ link: 'lost' });
      const wait = Math.min(10_000, 400 * 2 ** this.tries++) * (0.7 + Math.random() * 0.6);
      this.timer = window.setTimeout(() => {
        // The server may refuse because the sign-in ran out. Then asking again is pointless.
        void fetch('/api/me', { credentials: 'same-origin' })
          .then((r) => r.json())
          .then((me: { user: unknown }) => (me.user ? this.open() : window.dispatchEvent(new Event('agentverse:signed-out'))))
          .catch(() => this.open());
      }, wait);
    };
  }

  private send(m: ClientMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  /** Live text is streamed for these people. Each part of the app keeps its own list. */
  watch(who: string, ids: string[]): void {
    if (ids.length) this.watchers.set(who, new Set(ids));
    else this.watchers.delete(who);
    this.tellWatched();
  }
  private tellWatched(): void {
    const ids = [...new Set([...this.watchers.values()].flatMap((s) => [...s]))].sort();
    const key = ids.join();
    if (key === this.sent || this.ws?.readyState !== WebSocket.OPEN) return;
    this.sent = key;
    this.send({ t: 'watch', employeeIds: ids });
  }
}

export const live = new LiveLink();
