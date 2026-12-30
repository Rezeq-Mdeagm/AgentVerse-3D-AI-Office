/* A stand-in for an agent that speaks the Agent Client Protocol, started the way Gemini CLI is.
 * What it asks of the office is real: permission, file writes and the office tools over MCP. */
import path from 'node:path';
import readline from 'node:readline';

const send = (m) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
const waiting = new Map();
let lastId = 0;
const ask = (method, params) =>
  new Promise((resolve, reject) => {
    const id = ++lastId;
    waiting.set(id, { resolve, reject });
    send({ id, method, params });
  });

const sessions = new Map();
let cancel = null;

const update = (sessionId, u) => send({ method: 'session/update', params: { sessionId, update: u } });
const say = (sessionId, text) => {
  for (const piece of text.match(/[\s\S]{1,7}/g) ?? []) update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: piece } });
};

async function office(url, method, params) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  return (await r.json()).result;
}

async function prompt(id, { sessionId, prompt: blocks }) {
  const s = sessions.get(sessionId);
  const text = blocks.map((b) => b.text ?? '').join('\n');
  s.heard.push(text);
  if (text.includes('wait here')) {
    await new Promise((r) => (cancel = r));
    return send({ id, result: { stopReason: 'cancelled' } });
  }
  if (text.includes('write the file')) {
    update(sessionId, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Thinking about it.' } });
    say(sessionId, 'I will write it.');
    const file = path.join(s.cwd, 'hello.txt');
    const diff = { type: 'diff', path: file, oldText: null, newText: 'hi\n' };
    const call = { toolCallId: `t${++lastId}`, title: 'Write hello.txt', kind: 'edit', status: 'pending', locations: [{ path: file }], content: [diff] };
    update(sessionId, { sessionUpdate: 'tool_call', ...call });
    const answer = await ask('session/request_permission', { sessionId, toolCall: call, options: [{ optionId: 'once', name: 'Allow', kind: 'allow_once' }, { optionId: 'no', name: 'Reject', kind: 'reject_once' }] });
    const allowed = answer.outcome.optionId === 'once';
    if (allowed) await ask('fs/write_text_file', { sessionId, path: file, content: 'hi\n' });
    update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: call.toolCallId, status: allowed ? 'completed' : 'failed' });
    update(sessionId, { sessionUpdate: 'plan', entries: [{ content: 'Write the file', priority: 'high', status: allowed ? 'completed' : 'pending' }] });
    say(sessionId, allowed ? 'Done.' : 'Then not.');
  } else if (text.includes('who is here')) {
    const tools = await office(s.office, 'tools/list', {});
    const r = await office(s.office, 'tools/call', { name: 'list_colleagues', arguments: {} });
    say(sessionId, `${tools.tools.map((t) => t.name).join(',')}\n${r.content[0].text}`);
  } else if (text.includes('read outside')) {
    const r = await ask('fs/read_text_file', { sessionId, path: path.resolve(s.cwd, '../../outside.txt') }).catch((e) => `refused: ${e.message}`);
    say(sessionId, typeof r === 'string' ? r : 'read it');
  } else say(sessionId, `Turn ${s.heard.length}. ${text.includes('[Office note') ? 'I know the office.' : 'No office note.'}`);
  send({ id, result: { stopReason: 'end_turn', _meta: { quota: { token_count: { input_tokens: 100, output_tokens: 20 } } } } });
}

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (!m.method) {
    const w = waiting.get(m.id);
    waiting.delete(m.id);
    if (m.error) w?.reject(new Error(m.error.message));
    else w?.resolve(m.result);
    return;
  }
  const { id, method, params } = m;
  if (method === 'initialize') send({ id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, promptCapabilities: {}, mcpCapabilities: { http: true } }, agentInfo: { name: 'fake-agent', version: '1.0.0' }, authMethods: [] } });
  else if (method === 'session/new') {
    const sessionId = `fake-${process.pid}-${++lastId}`;
    sessions.set(sessionId, { cwd: params.cwd, office: params.mcpServers[0]?.url, heard: [] });
    send({ id, result: { sessionId, models: { currentModelId: 'fake-model' } } });
  } else if (method === 'session/load') {
    sessions.set(params.sessionId, { cwd: params.cwd, office: params.mcpServers[0]?.url, heard: ['earlier'] });
    say(params.sessionId, 'This is history and must not be shown again.');
    send({ id, result: null });
  } else if (method === 'session/prompt') void prompt(id, params).catch((e) => send({ id, error: { code: -32603, message: e.message } }));
  else if (method === 'session/cancel') cancel?.();
  else if (id !== undefined) send({ id, error: { code: -32601, message: 'unknown' } });
});
