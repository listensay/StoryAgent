import { type AIConfig, type Provider, validateAI } from './domain';
import { http, runCli } from './platform';
import { buildCliInvocation, isPermanentCliFailure } from './cliProvider';
import { PermanentAIError, withAIIdleTimeout, withAIRetry } from './aiRetry';
import { READY_TO_WRITE, ToolConversation, readToolTurn, type ModelRequest, type ToolTurn, type WritingTools } from './toolGeneration';

export function apiBase(provider: Provider) {
  let url: URL;
  try { url = new URL(provider.baseUrl.trim()); } catch { throw new Error('请填写有效的 API 地址'); }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('请填写有效的 API 地址');
  const path = url.pathname.replace(/\/+$/, '').replace(/\/(chat\/completions|responses|messages|models(?:\/[^/]+:(?:streamGenerateContent|generateContent))?)$/, '');
  return url.origin + (path || (provider.protocol === 'gemini' ? '/v1beta' : '/v1'));
}
function auth(provider: Provider) {
  return provider.protocol === 'anthropic' ? { keyHeader: 'x-api-key', keyPrefix: '' } : provider.protocol === 'gemini' ? { keyHeader: 'x-goog-api-key', keyPrefix: '' } : { keyHeader: 'Authorization', keyPrefix: 'Bearer ' };
}
export async function getModels(provider: Provider, signal?: AbortSignal, apiKey?: string): Promise<string[]> {
  const base = apiBase(provider), authentication = auth(provider);
  const headers: Record<string, string> = provider.protocol === 'anthropic' ? { 'anthropic-version': '2023-06-01' } : {};
  if (apiKey?.trim()) headers[authentication.keyHeader] = authentication.keyPrefix + apiKey.trim();
  const models = new Set<string>(), cursors = new Set<string>(); let cursor = '';
  for (let page = 0; page < 20; page++) {
    signal?.throwIfAborted();
    const query = cursor ? provider.protocol === 'gemini' ? `?pageToken=${encodeURIComponent(cursor)}` : `?after_id=${encodeURIComponent(cursor)}` : '';
    const response = await withAIRetry(provider, signal, () => http({ url: base + '/models' + query, providerId: apiKey === undefined ? provider.id : undefined, ...authentication, headers, signal }));
    signal?.throwIfAborted();
    let data;
    try { data = JSON.parse(response.text); } catch { throw new Error('接口未返回有效的模型列表'); }
    if (data?.error) throw new Error(data.error.message ?? '模型列表获取失败');
    const list = provider.protocol === 'gemini' ? data?.models : data?.data;
    if (!Array.isArray(list)) throw new Error('接口未返回模型列表');
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      if (provider.protocol === 'gemini' && Array.isArray(item.supportedGenerationMethods) && !item.supportedGenerationMethods.includes('generateContent')) continue;
      const id = item.id ?? (typeof item.name === 'string' ? item.name.replace(/^models\//, '') : ''); if (typeof id === 'string' && id.trim()) models.add(id.trim());
    }
    if (provider.protocol !== 'gemini' && data.has_more && !data.last_id) throw new Error('模型列表分页异常，请重试');
    cursor = provider.protocol === 'gemini' ? data.nextPageToken ?? '' : data.has_more ? data.last_id ?? '' : '';
    if (!cursor) break;
    if (typeof cursor !== 'string' || cursors.has(cursor) || page === 19) throw new Error('模型列表分页异常，请重试');
    cursors.add(cursor);
  }
  if (!models.size) throw new Error('未获取到可用模型');
  return [...models].sort();
}
export function requestBody(provider: Provider, config: AIConfig, system: string, user: string, includeReasoning = false): { url: string; body: Record<string, unknown>; headers: Record<string, string> } {
  validateAI(config, provider);
  const base = apiBase(provider), extra = JSON.parse(config.extra);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (provider.protocol === 'chat') {
    const body: Record<string, unknown> = { model: config.model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }], stream: true, ...extra };
    if (config.effort !== 'default') { body.reasoning_effort = config.effort; body.max_completion_tokens = config.maxTokens; }
    else { body.max_tokens = config.maxTokens; if (config.sampling) body.temperature = config.temperature; }
    return { url: base + '/chat/completions', body, headers };
  }
  if (provider.protocol === 'responses') {
    const body: Record<string, unknown> = { model: config.model, instructions: system, input: user, max_output_tokens: config.maxTokens, stream: true, ...extra };
    if (config.effort !== 'default') body.reasoning = { effort: config.effort, ...(includeReasoning ? { summary: 'auto' } : {}) };
    else if (config.sampling) body.temperature = config.temperature;
    return { url: base + '/responses', body, headers };
  }
  if (provider.protocol === 'anthropic') {
    headers['anthropic-version'] = '2023-06-01';
    const body: Record<string, unknown> = { model: config.model, system, messages: [{ role: 'user', content: user }], max_tokens: config.maxTokens, stream: true, ...extra };
    if (config.effort !== 'default') {
      body.thinking = { type: 'adaptive' };
      body.output_config = { ...extra.output_config, effort: config.effort };
    } else if (config.sampling) body.temperature = Math.min(config.temperature, 1);
    return { url: base + '/messages', body, headers };
  }
  const generationConfig: Record<string, unknown> = { maxOutputTokens: config.maxTokens, ...(extra.generationConfig ?? {}) };
  if (config.sampling) generationConfig.temperature = config.temperature;
  if (config.effort !== 'default') generationConfig.thinkingConfig = { thinkingLevel: config.effort.toUpperCase(), ...(includeReasoning ? { includeThoughts: true } : {}) };
  return { url: base + '/models/' + encodeURIComponent(config.model.replace(/^models\//, '')) + ':streamGenerateContent?alt=sse', body: { ...extra, systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: user }] }], generationConfig }, headers };
}
type Json = Record<string, any>; // Provider event payloads have independent, evolving schemas.
function responseError(data: Json, fallback: string): Error {
  const message = data.message ?? fallback;
  const permanent = [data.code, data.type, data.status].some(code => ['invalid_api_key', 'authentication_error', 'permission_error', 'invalid_request_error', 'not_found_error', 'insufficient_quota', 'context_length_exceeded', 'content_policy_violation', 'INVALID_ARGUMENT', 'UNAUTHENTICATED', 'PERMISSION_DENIED', 'NOT_FOUND'].includes(code));
  return permanent ? new PermanentAIError(message) : new Error(message);
}
export function outputText(data: Json): string {
  if (data.error) throw responseError(data.error, '模型返回错误');
  if (data.type === 'error') throw responseError(data, '模型返回错误');
  if (data.type === 'response.failed') throw responseError(data.response?.error ?? {}, '生成失败');
  if (data.candidates?.some((c: Json) => ['SAFETY', 'RECITATION', 'PROHIBITED_CONTENT'].includes(c.finishReason)) || data.promptFeedback?.blockReason || data.choices?.some((c: Json) => c.finish_reason === 'content_filter' || c.delta?.refusal || c.message?.refusal) || data.type === 'response.refusal.delta' || data.output?.some((o: Json) => o.content?.some((c: Json) => c.type === 'refusal'))) throw new PermanentAIError('模型拒绝生成，请调整指令');
  if (data.type === 'response.output_text.delta') return data.delta ?? '';
  if (data.type === 'content_block_delta') return data.delta?.type === 'text_delta' ? data.delta.text ?? '' : '';
  if (data.type === 'content_block_start') return data.content_block?.type === 'text' ? data.content_block.text ?? '' : '';
  if (data.choices) return data.choices.map((c: Json) => c.delta?.content ?? c.message?.content ?? '').filter((s: unknown) => typeof s === 'string').join('');
  if (data.candidates) return data.candidates.flatMap((c: Json) => c.content?.parts ?? []).filter((p: Json) => !p.thought).map((p: Json) => p.text ?? '').join('');
  if (data.output_text) return data.output_text;
  if (Array.isArray(data.output)) return data.output.flatMap((o: Json) => o.content ?? []).filter((c: Json) => c.type === 'output_text').map((c: Json) => c.text ?? '').join('');
  if (Array.isArray(data.content)) return data.content.filter((c: Json) => c.type === 'text').map((c: Json) => c.text ?? '').join('');
  return '';
}
export function reasoningText(data: Json): string {
  if (data.type === 'response.reasoning_summary_text.delta') return data.delta ?? '';
  if (data.type === 'content_block_delta' && data.delta?.type === 'thinking_delta') return data.delta.thinking ?? '';
  if (data.type === 'content_block_start' && data.content_block?.type === 'thinking') return data.content_block.thinking ?? '';
  if (data.choices) return data.choices.map((c: Json) => c.delta?.reasoning_content ?? c.delta?.reasoning ?? c.message?.reasoning_content ?? c.message?.reasoning ?? '').filter((s: unknown) => typeof s === 'string').join('');
  if (data.candidates) return data.candidates.flatMap((c: Json) => c.content?.parts ?? []).filter((p: Json) => p.thought).map((p: Json) => p.text ?? '').join('');
  if (Array.isArray(data.output)) return data.output.flatMap((o: Json) => o.type === 'reasoning' ? o.summary ?? [] : []).map((part: Json) => part.text ?? '').join('\n');
  if (Array.isArray(data.content)) return data.content.filter((c: Json) => c.type === 'thinking').map((c: Json) => c.thinking ?? '').join('\n');
  return '';
}
function truncatedResponse(data: Json): boolean {
  return data.status === 'incomplete' || data.stop_reason === 'max_tokens' || !!data.choices?.some((c: Json) => c.finish_reason === 'length') || !!data.candidates?.some((c: Json) => c.finishReason === 'MAX_TOKENS');
}
function isSsePayload(raw: string) {
  const trimmed = raw.trimStart();
  return !trimmed.startsWith('{') && (trimmed.startsWith('data:') || raw.includes('\ndata:'));
}
function sseEventData(raw: string) {
  return raw.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n').trim();
}
function isStreamTruncated(parsed: Json) {
  return !!(parsed.choices?.some((c: Json) => c.finish_reason === 'length') || parsed.delta?.stop_reason === 'max_tokens' || parsed.candidates?.some((c: Json) => c.finishReason === 'MAX_TOKENS') || parsed.type === 'response.incomplete');
}
function isStreamCompleted(parsed: Json) {
  return !!(parsed.choices?.some((c: Json) => c.finish_reason) || parsed.type === 'response.completed' || parsed.type === 'response.incomplete' || parsed.type === 'message_stop' || parsed.candidates?.some((c: Json) => c.finishReason));
}
class SseReader {
  private buffer = '';
  error: Error | undefined;
  completed = false;
  truncated = false;
  constructor(private onData: (parsed: Json) => void) {}
  private event(raw: string) {
    const data = sseEventData(raw);
    if (data === '[DONE]') { this.completed = true; return; }
    if (!data) return;
    let parsed: Json;
    try { parsed = JSON.parse(data); } catch { this.error = new Error('模型返回了无效的流式数据'); return; }
    try {
      this.onData(parsed);
      if (isStreamTruncated(parsed)) this.truncated = true;
      if (isStreamCompleted(parsed)) this.completed = true;
    } catch (error) { this.error = error instanceof Error ? error : new Error(String(error)); }
  }
  feed(chunk: string) {
    this.buffer = (this.buffer + chunk).replace(/\r\n/g, '\n');
    let index: number;
    while ((index = this.buffer.indexOf('\n\n')) >= 0) { this.event(this.buffer.slice(0, index)); this.buffer = this.buffer.slice(index + 2); }
  }
  flush() {
    if (isSsePayload(this.buffer)) this.event(this.buffer);
    this.buffer = '';
  }
}
function mergeChatFields(target: Json, source: Json): boolean {
  let progressed = false;
  if (typeof source.role === 'string' && source.role) target.role = source.role;
  for (const field of ['content', 'refusal', 'reasoning_content', 'reasoning'] as const) {
    if (typeof source[field] === 'string' && source[field]) {
      target[field] = (target[field] ?? '') + source[field];
      progressed = true;
    }
  }
  if (Array.isArray(source.reasoning_details) && source.reasoning_details.length) {
    const details: Json[] = target.reasoning_details ??= [];
    for (const item of source.reasoning_details) {
      if (!item || typeof item !== 'object') continue;
      const existing = typeof item.index === 'number' ? details.find(entry => entry.index === item.index && entry.type === item.type) : undefined;
      if (existing && typeof item.text === 'string') existing.text = (existing.text ?? '') + item.text;
      else details.push(structuredClone(item));
    }
    progressed = true;
  }
  return progressed;
}
class DecisionStreamParser {
  private sse: SseReader;
  private invalidToolJson = false;
  private chatMessage: Json = { role: 'assistant', content: '' };
  private chatCalls: Json[] = [];
  private chatFinishReason: string | null = null;
  private responsesItems: Json[] = [];
  private responsesFinal: Json | undefined;
  private anthropicBlocks: Json[] = [];
  private anthropicInputs: string[] = [];
  private anthropicStopReason: string | undefined;
  private geminiParts: Json[] = [];
  private geminiFinishReason: string | undefined;

  constructor(private protocol: Exclude<Provider['protocol'], 'cli'>, private onProgress?: () => void) {
    this.sse = new SseReader(parsed => this.handle(parsed));
  }
  private handle(parsed: Json) {
    outputText(parsed); // Includes provider error and refusal checks.
    let progressed = false;
    switch (this.protocol) {
      case 'chat': {
        const choice = parsed.choices?.[0];
        if (!choice) break;
        if (choice.finish_reason) this.chatFinishReason = choice.finish_reason;
        const delta = choice.delta ?? choice.message;
        if (delta && mergeChatFields(this.chatMessage, delta)) progressed = true;
        if (Array.isArray(delta?.tool_calls)) {
          for (const tc of delta.tool_calls) {
            const index = typeof tc.index === 'number' ? tc.index : tc.id ? this.chatCalls.length : Math.max(0, this.chatCalls.length - 1);
            const entry = this.chatCalls[index] ??= { id: '', type: 'function', function: { name: '', arguments: '' } };
            if (typeof tc.id === 'string' && tc.id) { entry.id = tc.id; progressed = true; }
            if (typeof tc.type === 'string' && tc.type) entry.type = tc.type;
            if (typeof tc.function?.name === 'string' && tc.function.name) { entry.function.name += tc.function.name; progressed = true; }
            if (typeof tc.function?.arguments === 'string' && tc.function.arguments) { entry.function.arguments += tc.function.arguments; progressed = true; }
          }
        }
        break;
      }
      case 'responses': {
        switch (parsed.type) {
          case 'response.output_item.added': {
            const idx = typeof parsed.output_index === 'number' ? parsed.output_index : this.responsesItems.length;
            if (parsed.item) this.responsesItems[idx] = structuredClone(parsed.item);
            if (parsed.item?.type === 'function_call' && (parsed.item.name || parsed.item.call_id)) progressed = true;
            break;
          }
          case 'response.output_text.delta':
            if (typeof parsed.delta === 'string' && parsed.delta) {
              progressed = true;
              const idx = typeof parsed.output_index === 'number' ? parsed.output_index : Math.max(0, this.responsesItems.length - 1);
              const item = this.responsesItems[idx] ??= { type: 'message', role: 'assistant', content: [] };
              const content: Json[] = item.content ??= [];
              const cIdx = typeof parsed.content_index === 'number' ? parsed.content_index : 0;
              const part = content[cIdx] ??= { type: 'output_text', text: '' };
              part.text = (part.text ?? '') + parsed.delta;
            }
            break;
          case 'response.reasoning_summary_text.delta':
            if (typeof parsed.delta === 'string' && parsed.delta) progressed = true;
            break;
          case 'response.function_call_arguments.delta':
            if (typeof parsed.delta === 'string' && parsed.delta) {
              progressed = true;
              const item = typeof parsed.output_index === 'number' ? this.responsesItems[parsed.output_index] : [...this.responsesItems].reverse().find(x => x?.type === 'function_call');
              if (item) item.arguments = (item.arguments ?? '') + parsed.delta;
            }
            break;
          case 'response.output_item.done': {
            const idx = typeof parsed.output_index === 'number' ? parsed.output_index : this.responsesItems.length;
            if (parsed.item) this.responsesItems[idx] = structuredClone(parsed.item);
            break;
          }
          case 'response.completed':
          case 'response.incomplete':
            this.responsesFinal = parsed.response;
            if (parsed.response && (outputText(parsed.response) || reasoningText(parsed.response) || parsed.response.output?.some((o: Json) => o.type === 'function_call'))) progressed = true;
            break;
        }
        break;
      }
      case 'anthropic': {
        switch (parsed.type) {
          case 'message_start':
            if (parsed.message?.stop_reason) this.anthropicStopReason = parsed.message.stop_reason;
            break;
          case 'content_block_start': {
            const idx = typeof parsed.index === 'number' ? parsed.index : this.anthropicBlocks.length;
            this.anthropicBlocks[idx] = structuredClone(parsed.content_block);
            this.anthropicInputs[idx] = '';
            if (parsed.content_block?.text || parsed.content_block?.thinking || parsed.content_block?.type === 'tool_use') progressed = true;
            break;
          }
          case 'content_block_delta': {
            const d = parsed.delta;
            if (!d) break;
            const idx = typeof parsed.index === 'number' ? parsed.index : Math.max(0, this.anthropicBlocks.length - 1);
            const block = this.anthropicBlocks[idx] ??= {
              type: d.type === 'thinking_delta' || d.type === 'signature_delta' ? 'thinking' : d.type === 'input_json_delta' ? 'tool_use' : 'text',
            };
            if (d.type === 'text_delta' && typeof d.text === 'string' && d.text) { block.text = (block.text ?? '') + d.text; progressed = true; }
            else if (d.type === 'thinking_delta' && typeof d.thinking === 'string' && d.thinking) { block.thinking = (block.thinking ?? '') + d.thinking; progressed = true; }
            else if (d.type === 'signature_delta' && typeof d.signature === 'string' && d.signature) { block.signature = (block.signature ?? '') + d.signature; progressed = true; }
            else if (d.type === 'input_json_delta' && typeof d.partial_json === 'string' && d.partial_json) { this.anthropicInputs[idx] = (this.anthropicInputs[idx] ?? '') + d.partial_json; progressed = true; }
            break;
          }
          case 'content_block_stop': {
            const idx = typeof parsed.index === 'number' ? parsed.index : this.anthropicBlocks.length - 1;
            const block = this.anthropicBlocks[idx];
            if (block?.type === 'tool_use' && this.anthropicInputs[idx]) {
              try { block.input = JSON.parse(this.anthropicInputs[idx]); } catch { this.invalidToolJson = true; }
            }
            break;
          }
          case 'message_delta':
            if (parsed.delta?.stop_reason) this.anthropicStopReason = parsed.delta.stop_reason;
            break;
        }
        break;
      }
      case 'gemini': {
        const candidate = parsed.candidates?.[0];
        if (candidate?.finishReason) this.geminiFinishReason = candidate.finishReason;
        for (const part of candidate?.content?.parts ?? []) {
          if (part.text || part.functionCall) progressed = true;
          const last = this.geminiParts[this.geminiParts.length - 1];
          if (!part.functionCall && !part.thoughtSignature && typeof part.text === 'string' && last && !last.functionCall && !last.thoughtSignature && typeof last.text === 'string' && Boolean(last.thought) === Boolean(part.thought)) {
            last.text += part.text;
          } else {
            this.geminiParts.push(structuredClone(part));
          }
        }
        break;
      }
    }
    if (progressed) this.onProgress?.();
  }
  private payload(): Json {
    switch (this.protocol) {
      case 'chat': {
        const message: Json = { ...this.chatMessage };
        if (this.chatCalls.length) {
          message.tool_calls = this.chatCalls.filter(Boolean);
          if (!message.content) message.content = null;
        }
        return { choices: [{ message, finish_reason: this.chatFinishReason }] };
      }
      case 'responses':
        if (this.responsesFinal && Array.isArray(this.responsesFinal.output) && (this.responsesFinal.output.length || !this.responsesItems.length)) return this.responsesFinal;
        return { status: this.sse.truncated ? 'incomplete' : (this.responsesFinal?.status ?? 'completed'), output: this.responsesItems.filter(Boolean) };
      case 'anthropic': {
        const content = this.anthropicBlocks.map((block, idx) => {
          if (!block) return undefined;
          if (block.type === 'tool_use' && this.anthropicInputs[idx] && (!block.input || !Object.keys(block.input).length)) {
            try { return { ...block, input: JSON.parse(this.anthropicInputs[idx]) }; } catch { this.invalidToolJson = true; }
          }
          return block;
        }).filter((block): block is Json => Boolean(block));
        return { type: 'message', role: 'assistant', stop_reason: this.anthropicStopReason, content };
      }
      case 'gemini':
        return { candidates: [{ content: { role: 'model', parts: this.geminiParts }, ...(this.geminiFinishReason ? { finishReason: this.geminiFinishReason } : {}) }] };
    }
  }
  feed(chunk: string) { this.sse.feed(chunk); }
  finish(raw: string): Json {
    if (isSsePayload(raw)) {
      const complete = new DecisionStreamParser(this.protocol);
      complete.feed(raw);
      return complete.finish('');
    }
    if (raw.trimStart().startsWith('{')) return JSON.parse(raw);
    this.sse.flush();
    if (this.sse.error) throw this.sse.error;
    if (!this.sse.truncated && this.invalidToolJson) throw new Error('模型返回了无效的流式数据');
    if (!this.sse.completed) throw new Error('生成连接中断，可继续生成');
    return this.payload();
  }
}
export class StreamParser {
  private sse: SseReader;
  text = '';
  reasoning = '';
  truncated = false;
  error: Error | undefined;
  completed = false;
  constructor(private onText: (text: string) => void, private onReasoning?: (text: string) => void) {
    this.sse = new SseReader(parsed => {
      let part = outputText(parsed);
      const completedPayload = parsed.type === 'response.completed' || parsed.type === 'response.incomplete';
      if (completedPayload && !this.text) part = outputText(parsed.response ?? {});
      if (part) { this.text += part; this.onText(this.text); }
      const reasoning = reasoningText(parsed) || (completedPayload && !this.reasoning ? reasoningText(parsed.response ?? {}) : '');
      if (reasoning) { this.reasoning += reasoning; this.onReasoning?.(this.reasoning); }
    });
  }
  feed(chunk: string) { this.sse.feed(chunk); }
  finish(raw: string) {
    // The final response is authoritative: WebView chunk events can arrive
    // after the invoke result, leaving the live preview short of the final SSE.
    if (isSsePayload(raw)) {
      const complete = new StreamParser(() => {});
      complete.feed(raw);
      let failure: unknown;
      try { complete.finish(''); } catch (error) { failure = error; }
      const changed = this.text !== complete.text;
      const reasoningChanged = this.reasoning !== complete.reasoning;
      this.text = complete.text; this.error = complete.error;
      this.reasoning = complete.reasoning;
      this.completed = complete.completed; this.truncated = complete.truncated;
      if (changed && this.text) this.onText(this.text);
      if (reasoningChanged) this.onReasoning?.(this.reasoning);
      if (failure) throw failure;
    }
    this.sse.flush();
    this.error ??= this.sse.error;
    this.completed ||= this.sse.completed;
    this.truncated ||= this.sse.truncated;
    if (!this.text && raw.trimStart().startsWith('{')) {
      try { const data = JSON.parse(raw); this.text = outputText(data); this.reasoning = reasoningText(data); this.completed = true; this.truncated = truncatedResponse(data); if (this.text) this.onText(this.text); if (this.reasoning) this.onReasoning?.(this.reasoning); } catch (e) { this.error = e instanceof Error ? e : new Error(String(e)); }
    }
    if (this.error) throw this.error;
    if (!this.text.trim() && this.truncated) throw new PermanentAIError('已达到输出上限，可继续生成');
    if (!this.text.trim()) throw new Error('模型未返回正文');
    if (!this.completed) throw new Error('生成连接中断，可继续生成');
    return this.text;
  }
}
export async function generate(provider: Provider, config: AIConfig, system: string, user: string, signal: AbortSignal, onText: (text: string) => void, onReasoning?: (text: string) => void, idleTimeoutMs?: number, tools?: WritingTools): Promise<string> {
  if (provider.protocol === 'cli') {
    validateAI(config, provider);
    const run = async (activeSignal: AbortSignal, progress?: () => void) => withAIRetry(provider, activeSignal, async () => {
      const invocation = buildCliInvocation(provider, config, system, user);
      let streamed = '';
      let active = true;
      try {
        const result = await runCli({
          ...invocation,
          signal: activeSignal,
          onChunk: chunk => {
            if (!active || activeSignal.aborted || !chunk) return;
            progress?.();
            streamed += chunk;
            onText(streamed);
          },
        });
        activeSignal.throwIfAborted();
        if (result.status !== 0) {
          const detail = result.stderr.trim().replace(/\s+/g, ' ').slice(0, 300);
          const message = `CLI 执行失败（退出码 ${result.status}）${detail ? `：${detail}` : ''}`;
          throw isPermanentCliFailure(message) ? new PermanentAIError(message) : new Error(message);
        }
        const text = result.stdout;
        if (!text.trim()) {
          const detail = result.stderr.trim().replace(/\s+/g, ' ').slice(0, 300);
          const message = detail ? `CLI 未返回正文：${detail}` : 'CLI 未返回正文';
          throw isPermanentCliFailure(message) ? new PermanentAIError(message) : new Error(message);
        }
        if (text !== streamed) onText(text);
        return text;
      } finally { active = false; }
    });
    return idleTimeoutMs === undefined ? run(signal) : withAIIdleTimeout(signal, idleTimeoutMs, run);
  }
  const apiProtocol = provider.protocol;
  const base = requestBody(provider, config, system, user, !!onReasoning);
  const run = async (signal: AbortSignal, progress?: () => void) => {
    const send = (request: ModelRequest, onChunk?: (chunk: string) => void) => http({ url: request.url, method: 'POST', headers: request.headers, body: JSON.stringify(request.body), providerId: provider.id, ...auth(provider), signal, onChunk });
    const newParser = () => {
      // Keep the last preview until a retry actually produces replacement text.
      let reasoningPublished = false;
      return new StreamParser(text => {
        progress?.();
        if (!reasoningPublished) { reasoningPublished = true; onReasoning?.(''); }
        onText(text);
      }, text => { progress?.(); reasoningPublished = true; onReasoning?.(text); });
    };
    const finish = (parser: StreamParser, raw: string) => {
      const text = parser.finish(raw);
      if (parser.truncated) throw new PermanentAIError('已达到输出上限，可继续生成');
      return text;
    };
    let finalRequest = base;
    if (tools) {
      if (system.length + user.length > config.contextChars) throw new PermanentAIError('任务材料超过上下文上限，请调整 AI 上下文或缩小范围');
      const conversation = new ToolConversation(apiProtocol, base, config.contextChars);
      const pending = () => tools.pendingRequired?.() ?? [];
      const requireActivation = (message: string) => {
        const names = pending();
        if (names.length) throw new PermanentAIError(`未完成 Skill 激活（${names.join('、')}）：${message}`);
      };
      while (true) {
        const decision = conversation.decisionRequest(pending().length > 0);
        if (!decision) break;
        const reply = await withAIRetry<{ text: string } | { turn?: ToolTurn }>(provider, signal, async () => {
          const parser = new DecisionStreamParser(apiProtocol, () => progress?.());
          let active = true;
          let raw: string;
          try {
            ({ text: raw } = await send(decision, chunk => { if (active && !signal.aborted) parser.feed(chunk); }));
          } finally { active = false; }
          signal.throwIfAborted();
          const data = parser.finish(raw), text = outputText(data); // Includes refusal and provider error checks.
          const turn = readToolTurn(apiProtocol, data);
          if (!turn) {
            requireActivation('模型未调用激活工具或未读完入口，请重试或更换支持工具调用的模型');
            if (text.trim() !== READY_TO_WRITE) return { text: finish(newParser(), raw) };
          }
          if (truncatedResponse(data)) throw new PermanentAIError('已达到输出上限，可继续生成');
          return { turn };
        });
        signal.throwIfAborted();
        if ('text' in reply) return reply.text;
        progress?.();
        if (!reply.turn || !conversation.accept(reply.turn, tools)) break;
      }
      requireActivation('工具回合或上下文不足，请增大上下文或减少选用的 Skill');
      finalRequest = conversation.finalRequest();
    }
    return withAIRetry(provider, signal, async () => {
      const parser = newParser();
      let active = true;
      try {
        const response = await send(finalRequest, chunk => { if (active && !signal.aborted) parser.feed(chunk); });
        signal.throwIfAborted();
        return finish(parser, response.text);
      } finally { active = false; }
    });
  };
  return idleTimeoutMs === undefined ? run(signal) : withAIIdleTimeout(signal, idleTimeoutMs, run);
}
