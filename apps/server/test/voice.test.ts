import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocketServer } from 'ws';
import { Voice } from '../src/voice/voice.ts';

/** Speaks the two OpenAI protocols that voices need: Realtime over a socket, and transcription over HTTP. */
async function fakeSpeech(o: { fail?: string; key?: string } = {}) {
  const asked: any[] = [], uploads: { type: string; body: string }[] = [];
  const http: Server = createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on('data', (d) => parts.push(d));
    req.on('end', () => {
      uploads.push({ type: req.headers['content-type'] ?? '', body: Buffer.concat(parts).toString('latin1') });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ text: ' Fix the login page. ' }));
    });
  });
  const wss = new WebSocketServer({ noServer: true });
  http.on('upgrade', (req, socket, head) => {
    if (req.headers.authorization !== `Bearer ${o.key ?? 'test-key'}`) return socket.end('HTTP/1.1 401 Unauthorized\r\n\r\n');
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.on('message', async (raw) => {
        const m = JSON.parse(String(raw));
        asked.push({ url: req.url, ...m });
        if (o.fail) return ws.send(JSON.stringify({ type: 'error', error: { message: o.fail } }));
        for (const b of [1, 2, 3]) {
          ws.send(JSON.stringify({ type: 'response.output_audio.delta', delta: Buffer.alloc(480, b).toString('base64') }));
          await new Promise((r) => setTimeout(r, 15));
        }
        ws.send(JSON.stringify({ type: 'response.done', response: { status: 'completed' } }));
      });
    });
  });
  await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}/v1`;
  return { url, asked, uploads, close: () => new Promise<void>((r) => (wss.close(), http.closeAllConnections(), http.close(() => r()))) };
}
const settings = (apiKey: string | null, baseUrl: string) => ({ get: async (k: string) => (k === 'apiKey' ? apiKey : k === 'baseUrl' ? baseUrl : null) }) as never;

const open: { close(): Promise<void> }[] = [];
afterEach(async () => {
  for (const f of open.splice(0)) await f.close();
});

describe('server voices', () => {
  it('streams speech while it is being made', async () => {
    const f = await fakeSpeech();
    open.push(f);
    const chunks: Buffer[] = [];
    await new Voice(settings('test-key', f.url), {}).speak('The tests pass.', 'coral', (b) => void chunks.push(b), new AbortController().signal);
    expect(chunks.map((c) => [c.length, c[0]])).toEqual([[480, 1], [480, 2], [480, 3]]);
    expect(f.asked).toHaveLength(1);
    expect(f.asked[0].url).toContain('/v1/realtime?model=gpt-realtime-2.1-mini');
    expect(f.asked[0].response.audio.output).toEqual({ voice: 'coral', format: { type: 'audio/pcm', rate: 24000 } });
    expect(JSON.stringify(f.asked[0].response.input)).toContain('The tests pass.');
  });

  it('uses a known voice when the wanted one does not exist', async () => {
    const f = await fakeSpeech();
    open.push(f);
    await new Voice(settings('test-key', f.url), {}).speak('Hello', 'Microsoft Zira', () => undefined, new AbortController().signal);
    expect(f.asked[0].response.audio.output.voice).toBe('marin');
  });

  it('stops when the listener interrupts', async () => {
    const f = await fakeSpeech();
    open.push(f);
    const stop = new AbortController();
    let n = 0;
    await new Voice(settings('test-key', f.url), {}).speak('A long story', '', () => {
      if (++n === 1) stop.abort();
    }, stop.signal);
    expect(n).toBe(1);
  });

  it('says why it failed', async () => {
    const f = await fakeSpeech({ fail: 'model not available' }), g = await fakeSpeech({ key: 'other' });
    open.push(f, g);
    const speak = (url: string, key: string | null = 'test-key') => new Voice(settings(key, url), {}).speak('Hello', '', () => undefined, new AbortController().signal);
    await expect(speak(f.url)).rejects.toThrow('model not available');
    await expect(speak(g.url)).rejects.toThrow('the OpenAI key was not accepted');
    await expect(speak(f.url, null)).rejects.toThrow('need an OpenAI key');
  });

  it('turns a recording into text', async () => {
    const f = await fakeSpeech();
    open.push(f);
    const v = new Voice(settings('test-key', f.url), {});
    expect(await v.transcribe(Buffer.from('RIFFdata'), 'audio/webm;codecs=opus')).toBe('Fix the login page.');
    expect(f.uploads[0]!.type).toContain('multipart/form-data');
    expect(f.uploads[0]!.body).toContain('gpt-transcribe');
    expect(f.uploads[0]!.body).toContain('speech.webm');
  });

  it('reports honestly whether it can speak', async () => {
    expect(await new Voice(settings(null, ''), {}).options()).toMatchObject({ speech: false, transcription: false, voices: [] });
    expect(await new Voice(settings('test-key', ''), {}).options()).toMatchObject({ speech: true, transcription: true });
  });
});
