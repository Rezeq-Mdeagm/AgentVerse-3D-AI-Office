import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { VERSION } from '@agentverse/shared';
import { jsonSchema } from '../loop/tools.ts';
import { errorMessage } from '../../lib/errors.ts';
import type { OfficeTool } from '../types.ts';
import type { Params } from './rpc.ts';

/* Gives an outside agent the office's own tools (ask a colleague, hand work over, and so on) as a
 * small MCP server. It listens on this computer only, and every session gets an address of its own
 * that nobody can guess. https://modelcontextprotocol.io/specification/2025-06-18/basic/transports */

export interface Lent {
  /** How the agent is told about the server, in `session/new`. */
  server: { type: 'http'; name: string; url: string; headers: [] };
  takeBack(): void;
}

export class OfficeToolsServer {
  private readonly lent = new Map<string, OfficeTool[]>();
  private http: Server | null = null;
  private port: Promise<number> | null = null;

  async lend(tools: OfficeTool[]): Promise<Lent> {
    const port = await this.listen();
    const token = randomBytes(24).toString('base64url');
    this.lent.set(token, tools.filter((t) => t.name !== 'update_plan'));
    return { server: { type: 'http', name: 'office', url: `http://127.0.0.1:${port}/mcp/${token}`, headers: [] }, takeBack: () => void this.lent.delete(token) };
  }

  private listen(): Promise<number> {
    return (this.port ??= new Promise((resolve, reject) => {
      const http = createServer((req, res) => void this.handle(req, res).catch(() => res.destroy()));
      http.once('error', reject);
      http.listen(0, '127.0.0.1', () => resolve((http.address() as AddressInfo).port));
      http.unref();
      this.http = http;
    }));
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const tools = this.lent.get(/^\/mcp\/([\w-]+)$/.exec(req.url ?? '')?.[1] ?? '');
    // A web page always sends where it comes from. Agents on this computer do not.
    if (!tools || req.headers.origin) return void res.writeHead(404).end();
    if (req.method !== 'POST') return void res.writeHead(405, { allow: 'POST' }).end();
    let raw = '';
    for await (const chunk of req) {
      raw += String(chunk);
      if (raw.length > 2_000_000) return void res.writeHead(413).end();
    }
    let m: { id?: number | string; method?: string; params?: Params };
    try {
      m = JSON.parse(raw) as typeof m;
    } catch {
      return void res.writeHead(400).end();
    }
    // Notifications need no answer.
    if (m.id === undefined) return void res.writeHead(202).end();
    const abort = new AbortController();
    res.on('close', () => !res.writableFinished && abort.abort());
    const reply = (body: object) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: m.id, ...body }));
    switch (m.method) {
      case 'initialize':
        return void reply({ result: { protocolVersion: String(m.params?.protocolVersion ?? '2025-06-18'), capabilities: { tools: {} }, serverInfo: { name: 'agentverse-office', version: VERSION } } });
      case 'ping':
        return void reply({ result: {} });
      case 'tools/list':
        return void reply({ result: { tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: jsonSchema(t.schema) })) } });
      case 'tools/call': {
        const tool = tools.find((t) => t.name === m.params?.name);
        const parsed = tool?.schema.safeParse(m.params?.arguments ?? {});
        let r: { ok: boolean; text: string };
        try {
          r = !tool ? { ok: false, text: 'There is no office tool of that name.' } : !parsed!.success ? { ok: false, text: parsed!.error.message } : await tool.run(parsed!.data, abort.signal);
        } catch (e) {
          r = { ok: false, text: errorMessage(e) };
        }
        return void reply({ result: { content: [{ type: 'text', text: r.text }], isError: !r.ok } });
      }
      default:
        return void reply({ error: { code: -32601, message: `Unknown method ${String(m.method)}` } });
    }
  }

  close(): void {
    this.lent.clear();
    this.http?.closeAllConnections();
    this.http?.close();
    this.http = null;
    this.port = null;
  }
}
