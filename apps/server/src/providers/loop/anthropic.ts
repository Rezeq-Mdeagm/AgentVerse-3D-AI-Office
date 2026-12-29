import Anthropic from '@anthropic-ai/sdk';
import type { ModelInfo } from '@anthropic-ai/sdk/resources/models';
import type { ContentBlock, ImageBlockParam, MessageCreateParamsStreaming, MessageParam, TextBlockParam, ToolResultBlockParam, ToolUnion } from '@anthropic-ai/sdk/resources/messages/messages';
import type { ModelClient, ModelStep, StepRequest } from './session.ts';
import type { ToolCall } from './tools.ts';
import type { Said } from '../pictures.ts';

const CLEARED = '[cleared to save space]';

export class AnthropicClient implements ModelClient {
  readonly model: string;
  readonly window: number | null;
  private readonly sdk: Anthropic;
  private readonly info: ModelInfo | null;
  constructor(sdk: Anthropic, model: string, info: ModelInfo | null) {
    this.sdk = sdk;
    this.model = model;
    this.info = info;
    this.window = info?.max_input_tokens ?? null;
  }

  private params(req: StepRequest): MessageCreateParamsStreaming {
    const caps = this.info?.capabilities;
    const effort = req.effort as keyof NonNullable<typeof caps>['effort'] | null | undefined;
    const tools: ToolUnion[] = req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.schema as never, eager_input_streaming: true }));
    if (caps?.server_tools?.supported !== false) tools.push({ type: 'web_search_20250305', name: 'web_search', max_uses: 8 });
    return {
      model: this.model,
      max_tokens: Math.min(this.info?.max_tokens ?? 16_000, 32_000),
      system: req.system,
      messages: req.history as MessageParam[],
      tools,
      cache_control: { type: 'ephemeral' },
      stream: true,
      ...(req.forbidTools ? { tool_choice: { type: 'none' as const } } : {}),
      // The summary is what Anthropic makes available of the model's thinking. The raw thinking is never requested.
      // A level the model does not know would be refused, for example after a change of model.
      ...(effort && (!caps || (caps.effort[effort] as { supported?: boolean } | null)?.supported) ? { output_config: { effort: effort as 'high' } } : {}),
      ...(caps?.thinking?.types.adaptive.supported ? { thinking: { type: 'adaptive' as const, display: 'summarized' as const } } : {}),
    };
  }

  async step(req: StepRequest): Promise<ModelStep> {
    const stream = this.sdk.messages.stream(this.params(req), { signal: req.signal });
    const tools = new Map<number, { id: string; name: string }>();
    let id = '';
    for await (const ev of stream) {
      if (ev.type === 'message_start') id = ev.message.id;
      else if (ev.type === 'content_block_start') {
        const b = ev.content_block;
        if (b.type === 'tool_use') {
          tools.set(ev.index, { id: b.id, name: b.name });
          req.emit({ kind: 'tool-json', id: b.id, name: b.name, json: '' });
        }
      } else if (ev.type === 'content_block_delta') {
        const d = ev.delta;
        const partId = `${id}:${ev.index}`;
        if (d.type === 'text_delta') req.emit({ kind: 'text', id: partId, text: d.text });
        else if (d.type === 'thinking_delta') req.emit({ kind: 'reasoning', id: partId, text: d.thinking });
        else if (d.type === 'input_json_delta') {
          const t = tools.get(ev.index);
          if (t) req.emit({ kind: 'tool-json', id: t.id, name: t.name, json: d.partial_json });
        }
      } else if (ev.type === 'content_block_stop') {
        this.hosted(stream.currentMessage?.content[ev.index], req);
      }
    }
    const m = await stream.finalMessage();
    const said: ModelStep['said'] = [];
    const calls: ToolCall[] = [];
    m.content.forEach((b, i) => {
      if (b.type === 'text') said.push({ kind: 'text', id: `${m.id}:${i}`, text: b.text });
      else if (b.type === 'thinking') said.push({ kind: 'reasoning', id: `${m.id}:${i}`, text: b.thinking });
      else if (b.type === 'tool_use') calls.push({ id: b.id, name: b.name, input: (b.input ?? {}) as Record<string, unknown> });
    });
    const stop = m.stop_reason;
    return {
      said,
      calls,
      usage: {
        inputTokens: m.usage.input_tokens,
        outputTokens: m.usage.output_tokens,
        cacheReadTokens: m.usage.cache_read_input_tokens ?? 0,
        cacheWriteTokens: m.usage.cache_creation_input_tokens ?? 0,
      },
      stop: stop === 'tool_use' ? 'tools' : stop === 'pause_turn' ? 'continue' : stop === 'refusal' ? 'refusal' : stop === 'max_tokens' || stop === 'model_context_window_exceeded' ? 'length' : 'end',
      items: m.content.length ? [{ role: 'assistant', content: m.content }] : [],
    };
  }

  private hosted(b: ContentBlock | undefined, req: StepRequest): void {
    if (b?.type === 'server_tool_use') req.emit({ kind: 'hosted-start', id: b.id, name: b.name, input: (b.input ?? {}) as Record<string, unknown> });
    else if (b?.type === 'web_search_tool_result') {
      const ok = Array.isArray(b.content);
      const output = Array.isArray(b.content) ? b.content.map((r) => `${r.title}\n${r.url}`).join('\n') : `Search failed: ${(b.content as { error_code?: string }).error_code ?? 'unknown error'}`;
      req.emit({ kind: 'hosted-end', id: b.tool_use_id, ok, output });
    }
  }

  private parts(m: Said): (TextBlockParam | ImageBlockParam)[] {
    return [...m.pictures.map((p): ImageBlockParam => ({ type: 'image', source: { type: 'base64', media_type: p.mime as 'image/png', data: p.data } })), { type: 'text', text: m.text }];
  }
  user(m: Said): MessageParam {
    return { role: 'user', content: this.parts(m) };
  }

  results(results: { call: ToolCall; ok: boolean; output: string }[], extra: Said[]): MessageParam[] {
    return [
      {
        role: 'user',
        content: [
          ...results.map((r): ToolResultBlockParam => ({ type: 'tool_result', tool_use_id: r.call.id, content: r.output || '[no output]', is_error: !r.ok })),
          ...extra.flatMap((m) => this.parts(m)),
        ],
      },
    ];
  }

  openCalls(history: unknown[]): ToolCall[] {
    const last = history.at(-1) as MessageParam | undefined;
    if (last?.role !== 'assistant' || typeof last.content === 'string') return [];
    return last.content.flatMap((b) => (b.type === 'tool_use' ? [{ id: b.id, name: b.name, input: b.input as Record<string, unknown> }] : []));
  }

  shrink(history: unknown[], keepLast: number): unknown[] {
    const cut = history.length - keepLast;
    return (history as MessageParam[]).map((m, i) =>
      i >= cut || m.role !== 'user' || typeof m.content === 'string'
        ? m
        : { ...m, content: m.content.map((b) => (b.type === 'tool_result' && String(b.content).length > 200 ? { ...b, content: CLEARED } : b)) },
    );
  }
}
