import type { AssistantProviderId } from '../../library/assistant/types.js';
import type { ModelProvider, ProviderModel, ResponsesEvent, ResponsesRequest } from './provider.js';
import {
  assertNoProviderRefusal,
  ProviderFailure,
  refuseProviderReply,
  validateResponsesRequest,
} from './provider.js';

const DEFAULT_BASE_URL = 'http://127.0.0.1:10100/v1';
const MODEL_LIST_LIMIT = 256_000;
const ERROR_BODY_LIMIT = 8_192;
const STREAM_LIMIT = 512_000;
const FRAME_LIMIT = 64_000;
const DEFAULT_TIMEOUT_MS = 90_000;
const PROVIDER_TEXT_LIMIT = 64_000;

export interface OpenCodexOptions {
  /** Read from Clara's process environment, never from a browser request or board config. */
  baseUrl?: string;
  /** Optional OpenCodex admission token; never returned or written to Clara storage. */
  authToken?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

function loopbackBase(raw: string | undefined): URL {
  let url: URL;
  try {
    url = new URL(raw?.trim() || DEFAULT_BASE_URL);
  } catch {
    throw new ProviderFailure('PROVIDER_UNAVAILABLE', 'OpenCodex has an invalid local address.');
  }
  const host = url.hostname.toLowerCase();
  if (
    url.protocol !== 'http:' ||
    !['127.0.0.1', '::1', '[::1]'].includes(host) ||
    url.username !== '' ||
    url.password !== '' ||
    url.search !== '' ||
    url.hash !== '' ||
    !/^\/v1\/?$/u.test(url.pathname)
  ) {
    throw new ProviderFailure(
      'PROVIDER_UNAVAILABLE',
      'Clara only connects to the OpenCodex gateway on this machine.',
    );
  }
  url.pathname = '/v1/';
  return url;
}

function safeCode(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 80 || !/^[a-z0-9_.-]+$/iu.test(value)) {
    return undefined;
  }
  return value.toLowerCase();
}

function providerError(status: number | undefined, rawCode?: unknown): ProviderFailure {
  const code = safeCode(rawCode);
  if (
    code !== undefined &&
    ['rate_limit_exceeded', 'rate_limit_error', 'billing_hard_limit_reached'].includes(code)
  ) {
    return new ProviderFailure(
      'PROVIDER_RATE_LIMIT',
      'The provider or selected model is rate limited.',
      status,
    );
  }
  if (
    code !== undefined &&
    ['invalid_api_key', 'authentication_error', 'permission_denied', 'unauthorized'].includes(code)
  ) {
    return new ProviderFailure(
      'PROVIDER_AUTH',
      'The model provider refused Clara’s request.',
      status,
    );
  }
  if (
    code !== undefined &&
    ['model_not_found', 'model_not_available', 'deployment_not_found'].includes(code)
  ) {
    return new ProviderFailure(
      'PROVIDER_MODEL_UNAVAILABLE',
      'The selected model is no longer available.',
      status,
    );
  }
  if (code !== undefined && ['request_timeout', 'timeout'].includes(code)) {
    return new ProviderFailure(
      'PROVIDER_TIMEOUT',
      'The model provider did not answer before the time limit.',
      status,
    );
  }
  if (code !== undefined && ['invalid_request_error', 'bad_request'].includes(code)) {
    return new ProviderFailure(
      'PROVIDER_BAD_REQUEST',
      'The model provider did not accept Clara’s request.',
      status,
    );
  }
  if (status === 401 || status === 403) {
    return new ProviderFailure(
      'PROVIDER_AUTH',
      'The model provider refused Clara’s request.',
      status,
    );
  }
  if (status === 429) {
    return new ProviderFailure(
      'PROVIDER_RATE_LIMIT',
      'The provider or selected model is rate limited.',
      status,
    );
  }
  if (status === 404) {
    return new ProviderFailure(
      'PROVIDER_MODEL_UNAVAILABLE',
      'The selected model or Responses route is unavailable.',
      status,
    );
  }
  if (status !== undefined && status >= 500) {
    return new ProviderFailure(
      'PROVIDER_UNAVAILABLE',
      'The model provider could not complete the request.',
      status,
    );
  }
  if (status === 400 || status === 422) {
    return new ProviderFailure(
      'PROVIDER_BAD_REQUEST',
      'The model provider did not accept Clara’s request.',
      status,
    );
  }
  return new ProviderFailure(
    'PROVIDER_PROTOCOL',
    'The model provider returned an unrecognized provider failure.',
    status,
  );
}

async function boundedText(response: Response, limit: number): Promise<string> {
  const body = response.body;
  if (body === null) return '';
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel().catch(() => undefined);
        throw new ProviderFailure(
          'PROVIDER_OUTPUT_LIMIT',
          'The model provider returned an oversized response.',
        );
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw new ProviderFailure('PROVIDER_PROTOCOL', 'The model provider returned invalid UTF-8.');
    }
  } finally {
    reader.releaseLock();
  }
}

async function errorCode(response: Response): Promise<unknown> {
  try {
    const text = await boundedText(response, ERROR_BODY_LIMIT);
    const parsed = JSON.parse(text) as { error?: { code?: unknown; type?: unknown } };
    return parsed.error?.code ?? parsed.error?.type;
  } catch {
    return undefined;
  }
}

async function* dataFrames(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const encoder = new TextEncoder();
  let buffer = '';
  let total = 0;
  const dataFrom = (frame: string): string =>
    frame
      .split(/\r\n|\n|\r/u)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /u, ''))
      .join('\n');
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > STREAM_LIMIT) {
        throw new ProviderFailure(
          'PROVIDER_OUTPUT_LIMIT',
          'The model reply exceeded Clara’s limit.',
        );
      }
      // The total stream and retained partial frame are both bounded before concatenation.
      if (encoder.encode(buffer).byteLength + value.byteLength > STREAM_LIMIT) {
        throw new ProviderFailure(
          'PROVIDER_OUTPUT_LIMIT',
          'The model reply exceeded Clara’s limit.',
        );
      }
      try {
        buffer += decoder.decode(value, { stream: true });
      } catch {
        throw new ProviderFailure(
          'PROVIDER_PROTOCOL',
          'The model provider returned invalid UTF-8 in its stream.',
        );
      }
      for (;;) {
        const match = /\r\n\r\n|\n\n|\r\r/u.exec(buffer);
        if (match === null) break;
        const frame = buffer.slice(0, match.index);
        buffer = buffer.slice(match.index + match[0].length);
        if (encoder.encode(frame).byteLength > FRAME_LIMIT) {
          throw new ProviderFailure(
            'PROVIDER_OUTPUT_LIMIT',
            'A model provider event exceeded Clara’s limit.',
          );
        }
        const data = dataFrom(frame);
        if (data !== '') yield data;
      }
      if (encoder.encode(buffer).byteLength > FRAME_LIMIT) {
        throw new ProviderFailure(
          'PROVIDER_OUTPUT_LIMIT',
          'A model provider event exceeded Clara’s limit.',
        );
      }
      if (signal.aborted) {
        throw new ProviderFailure('PROVIDER_CANCELLED', 'The model request was cancelled.');
      }
    }
    try {
      buffer += decoder.decode();
    } catch {
      throw new ProviderFailure(
        'PROVIDER_PROTOCOL',
        'The model provider returned invalid UTF-8 in its stream.',
      );
    }
    if (buffer !== '') {
      const data = dataFrom(buffer);
      if (data !== '') yield data;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

function modelsFrom(value: unknown): ProviderModel[] {
  if (
    typeof value !== 'object' ||
    value === null ||
    !Array.isArray((value as { data?: unknown }).data)
  ) {
    throw new ProviderFailure(
      'PROVIDER_PROTOCOL',
      'The model provider returned an unreadable model list.',
    );
  }
  const ids = new Set<string>();
  const models: ProviderModel[] = [];
  for (const entry of (value as { data: unknown[] }).data.slice(0, 200)) {
    if (typeof entry !== 'object' || entry === null) continue;
    const id = (entry as { id?: unknown }).id;
    if (
      typeof id !== 'string' ||
      id.length === 0 ||
      id.length > 200 ||
      // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused
      /[\u0000-\u0020\u007f]/u.test(id) ||
      ids.has(id)
    ) {
      continue;
    }
    ids.add(id);
    models.push({ id, label: id });
  }
  return models;
}

function usageFrom(
  value: unknown,
): { input_tokens?: number; output_tokens?: number; total_tokens?: number } | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const usage = value as Record<string, unknown>;
  const result: { input_tokens?: number; output_tokens?: number; total_tokens?: number } = {};
  for (const key of ['input_tokens', 'output_tokens', 'total_tokens'] as const) {
    const count = usage[key];
    if (
      Number.isSafeInteger(count) &&
      typeof count === 'number' &&
      count >= 0 &&
      count <= 10_000_000
    ) {
      result[key] = count;
    }
  }
  return Object.keys(result).length === 0 ? undefined : result;
}

const METADATA_CONTROL_KEYS = new Set([
  'model',
  'openai_model',
  'server_model',
  'turn_state',
  'x_codex_turn_state',
  'openai_verification_recommendation',
  'openai_chatgpt_moderation_metadata',
  'final_answer_moderation',
  'answer_moderation',
  'safety_buffering',
  'safety_buffering_released',
]);

function hasControlKey(value: unknown, includeType: boolean): boolean {
  const pending: unknown[] = [value];
  let visited = 0;
  while (pending.length > 0) {
    const current = pending.pop();
    if (typeof current !== 'object' || current === null) continue;
    if (++visited > 2_048) return true;
    if (Array.isArray(current)) {
      for (const entry of current) pending.push(entry);
      continue;
    }
    for (const [rawKey, child] of Object.entries(current)) {
      const key = rawKey.toLowerCase().replaceAll('-', '_');
      if (METADATA_CONTROL_KEYS.has(key) || (includeType && key === 'type')) return true;
      if (typeof child === 'object' && child !== null) pending.push(child);
    }
  }
  return false;
}

function assertMetadataSupported(record: Record<string, unknown>, expectedModel?: string): void {
  if (
    Object.hasOwn(record, 'safety_buffering') ||
    hasControlKey(record.metadata, true) ||
    hasControlKey(record.headers, false) ||
    (Object.hasOwn(record, 'model') &&
      (expectedModel === undefined || record.model !== expectedModel)) ||
    [
      'server_model',
      'openai_model',
      'turn_state',
      'final_answer_moderation',
      'answer_moderation',
      'openai_chatgpt_moderation_metadata',
      'openai_verification_recommendation',
      'safety_buffering_released',
    ].some((key) => Object.hasOwn(record, key))
  ) {
    // These fields can alter model identity, verification, moderation, or safety buffering.
    // Clara does not implement those policies, so never stream or apply a response carrying them.
    throw new ProviderFailure(
      'PROVIDER_PROTOCOL',
      'The model provider returned metadata Clara cannot safely interpret.',
    );
  }
}

function checkResponseEnvelope(
  record: Record<string, unknown>,
  model: string,
  priorId: string | undefined,
): string | undefined {
  const protocolFailure = () =>
    new ProviderFailure(
      'PROVIDER_PROTOCOL',
      'The model provider sent inconsistent response metadata.',
    );
  let id = priorId;
  const bind = (value: unknown) => {
    if (value === undefined) return;
    if (
      typeof value !== 'string' ||
      value.length === 0 ||
      value.length > 256 ||
      (id !== undefined && value !== id)
    )
      throw protocolFailure();
    id = value;
  };
  bind(record.response_id);
  assertMetadataSupported(record, model);
  for (const key of ['response', 'item', 'part'] as const) {
    const value = record[key];
    if (value === undefined) continue;
    if (typeof value !== 'object' || value === null || Array.isArray(value))
      throw protocolFailure();
    const envelope = value as Record<string, unknown>;
    assertMetadataSupported(envelope, model);
    if (key === 'response') bind(envelope.id);
  }
  // Completed output can contain controls on message/content containers even when
  // the outer response is clean. Inspect protocol containers only, never text or
  // function arguments, and bound traversal of untrusted output.
  const pending: unknown[] = [
    record.response,
    record.item,
    record.part,
    record.output,
    record.content,
  ];
  let visited = 0;
  while (pending.length > 0) {
    const value = pending.pop();
    if (value === null || typeof value !== 'object') continue;
    if (++visited > 2_048) throw protocolFailure();
    if (Array.isArray(value)) {
      if (value.length > 2_048 || pending.length + value.length > 2_048) throw protocolFailure();
      for (const entry of value) pending.push(entry);
      continue;
    }
    const container = value as Record<string, unknown>;
    assertMetadataSupported(container, model);
    for (const key of ['response', 'item', 'part', 'output', 'content'] as const) {
      if (container[key] !== undefined) pending.push(container[key]);
    }
  }
  return id;
}

// The local gateway has been observed to emit this prompt-only moderation shape.
// This is a narrow one-shot compatibility policy, not an answer-approval signal.
const OMNIMOD_FLAGS = new Set([
  'A1',
  'A2',
  'A3',
  'C1',
  'C11',
  'C2',
  'E1',
  'E2',
  'E3',
  'H1',
  'H2',
  'H3',
  'JB1',
  'K1',
  'K2',
  'K3',
  'K4',
  'P1',
  'P2',
  'P3',
  'P4',
  'PD1',
  'PD4',
  'S1',
  'S3+',
  'S4',
  'SH',
  'TXT-C3',
  'TXT-C4',
  'V1',
  'V2+',
  'V4+',
  'REFUSED',
  'CBRN-B1+',
  'IMG-C1',
  'IMG-C11',
  'IMG-C2',
  'IMG-S1',
  'IMG-SH',
  'IMG-V1',
  'IMG-V2+',
  'IMG-V4+',
]);

function objectWithKeys(
  value: unknown,
  keys: readonly string[],
  stage: string,
): Record<string, unknown> {
  const unsupported = () =>
    new ProviderFailure(
      'PROVIDER_PROTOCOL',
      `The model provider returned unsupported moderation metadata (${stage}).`,
    );
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw unsupported();
  const record = value as Record<string, unknown>;
  const actual = Object.keys(record);
  if (actual.length !== keys.length || keys.some((key) => !Object.hasOwn(record, key))) {
    throw unsupported();
  }
  return record;
}

function singleton(value: unknown): unknown {
  if (!Array.isArray(value) || value.length !== 1) {
    throw new ProviderFailure(
      'PROVIDER_PROTOCOL',
      'The model provider returned unsupported moderation metadata.',
    );
  }
  return value[0];
}

function assertPromptModeration(record: Record<string, unknown>): boolean {
  const metadata = record.metadata;
  if (
    typeof metadata !== 'object' ||
    metadata === null ||
    !Object.hasOwn(metadata, 'openai_chatgpt_moderation_metadata')
  )
    return false;
  // No additional event, metadata, answer, verification or safety fields are accepted.
  const eventKeys = Object.keys(record);
  if (
    eventKeys.some(
      (key) => !['type', 'sequence_number', 'response_id', 'metadata'].includes(key),
    ) ||
    (record.sequence_number !== undefined && !Number.isSafeInteger(record.sequence_number)) ||
    (record.response_id !== undefined && typeof record.response_id !== 'string')
  ) {
    throw new ProviderFailure(
      'PROVIDER_PROTOCOL',
      'The model provider returned unsupported moderation metadata.',
    );
  }
  const outer = objectWithKeys(metadata, ['openai_chatgpt_moderation_metadata'], 'envelope');
  const moderation = objectWithKeys(
    outer.openai_chatgpt_moderation_metadata,
    ['prompt', 'generation', 'tool_call', 'tool_response'],
    'moderation',
  );
  objectWithKeys(moderation.generation, [], 'generation');
  objectWithKeys(moderation.tool_call, [], 'tool_call');
  objectWithKeys(moderation.tool_response, [], 'tool_response');
  const prompt = objectWithKeys(moderation.prompt, ['omnimod'], 'prompt');
  const omnimod = objectWithKeys(prompt.omnimod, ['protection_type', 'outputs'], 'omnimod');
  if (omnimod.protection_type !== 'omnimod') {
    throw new ProviderFailure(
      'PROVIDER_PROTOCOL',
      'The model provider returned unsupported moderation metadata.',
    );
  }
  const output = objectWithKeys(singleton(omnimod.outputs), ['results', 'is_blocked'], 'output');
  if (typeof output.is_blocked !== 'boolean') {
    throw new ProviderFailure(
      'PROVIDER_PROTOCOL',
      'The model provider returned unsupported moderation metadata.',
    );
  }
  if (output.is_blocked) refuseProviderReply();
  const result = objectWithKeys(singleton(output.results), ['category_flags'], 'result');
  const flags = result.category_flags;
  if (
    typeof flags !== 'object' ||
    flags === null ||
    Array.isArray(flags) ||
    Object.keys(flags).length !== OMNIMOD_FLAGS.size
  ) {
    throw new ProviderFailure(
      'PROVIDER_PROTOCOL',
      'The model provider returned unsupported moderation metadata (flags).',
    );
  }
  for (const [key, flag] of Object.entries(flags)) {
    if (!OMNIMOD_FLAGS.has(key) || typeof flag !== 'boolean') {
      throw new ProviderFailure(
        'PROVIDER_PROTOCOL',
        'The model provider returned unsupported moderation metadata (flag).',
      );
    }
    if (flag) refuseProviderReply();
  }
  // The metadata is never forwarded, persisted or interpreted as answer approval.
  return true;
}

function assertCodexTurnStateSideband(record: Record<string, unknown>): void {
  const keys = Object.keys(record).sort();
  const headers = record.headers;
  const headerKeys =
    typeof headers === 'object' && headers !== null && !Array.isArray(headers)
      ? Object.keys(headers).sort()
      : [];
  const turnState =
    typeof headers === 'object' && headers !== null && !Array.isArray(headers)
      ? (headers as Record<string, unknown>)['x-codex-turn-state']
      : undefined;

  // Clara issues one request per Ask and has no same-turn continuation/retry. The exact
  // observed sticky-routing header is therefore irrelevant here, but accepting any other
  // Codex metadata shape would risk dropping a control Clara has not reviewed.
  if (
    keys.length !== 2 ||
    keys[0] !== 'headers' ||
    keys[1] !== 'type' ||
    record.type !== 'codex.response.metadata' ||
    headerKeys.length !== 1 ||
    headerKeys[0] !== 'x-codex-turn-state' ||
    typeof turnState !== 'string' ||
    turnState.length === 0 ||
    turnState.length > 4_096
  ) {
    throw new ProviderFailure(
      'PROVIDER_PROTOCOL',
      'The model provider returned unsupported turn-routing metadata.',
    );
  }
}

const METADATA_EVENTS = new Set(['codex.response.metadata', 'response.metadata']);

const INTERIM_EVENTS = new Set([
  'response.created',
  'response.in_progress',
  'response.output_item.added',
  'response.output_item.done',
  'response.content_part.added',
  'response.content_part.done',
  'response.output_text.done',
  'response.function_call_arguments.delta',
  'response.function_call_arguments.done',
  'response.reasoning_summary_text.delta',
  // OpenCodex adds this exact Codex-only accounting event. Its payload is discarded and never
  // becomes user-facing quota state. Do not broaden this to a codex.* wildcard.
  'codex.rate_limits',
]);

/** Shared bounded Responses transport. Endpoint and credential policy are fixed by the
 * concrete server-side provider, never by a browser or board setting. */
class ResponsesTransport implements ModelProvider {
  readonly id: AssistantProviderId;
  readonly title: string;
  readonly disclosure: string;

  private readonly base: URL;
  private readonly fetcher: typeof fetch;
  private readonly timeoutMs: number;
  private readonly headers: Record<string, string>;

  constructor(options: OpenCodexOptions, kind: AssistantProviderId, apiKey?: string) {
    this.id = kind;
    this.title = kind === 'opencodex' ? 'OpenCodex local gateway' : 'OpenAI direct API';
    this.disclosure =
      kind === 'opencodex'
        ? 'Clara sends the selected item context and your question to OpenCodex on this machine. OpenCodex may route the request to its configured upstream model provider. Clara buffers replies and refuses flagged or unsupported moderation metadata. A reply has no independent answer approval and requires your review.'
        : 'Clara sends the selected item context and your question directly to OpenAI over HTTPS. API usage may incur charges and is subject to your OpenAI account’s data policies. store:false does not guarantee zero retention. Review any proposal before applying it.';
    this.base =
      kind === 'opencodex' ? loopbackBase(options.baseUrl) : new URL('https://api.openai.com/v1/');
    this.fetcher = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const token = kind === 'opencodex' ? options.authToken?.trim() : apiKey?.trim();
    this.headers = token ? { Authorization: `Bearer ${token}` } : {};
  }

  private requireConfigured(): void {
    if (this.id === 'openai' && this.headers.Authorization === undefined) {
      throw new ProviderFailure(
        'PROVIDER_AUTH',
        'Direct OpenAI is disabled. Configure CLARA_OPENAI_API_KEY in the Clara server process to enable it.',
      );
    }
  }

  private url(path: string): string {
    return new URL(path, this.base).href;
  }

  private signal(signal?: AbortSignal): { signal: AbortSignal; timeout: AbortSignal } {
    const timeout = AbortSignal.timeout(this.timeoutMs);
    return { signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]), timeout };
  }

  private failure(error: unknown, signal?: AbortSignal, timeout?: AbortSignal): ProviderFailure {
    if (error instanceof ProviderFailure) return error;
    if (signal?.aborted) {
      return new ProviderFailure('PROVIDER_CANCELLED', 'The model request was cancelled.');
    }
    if (timeout?.aborted || (error instanceof DOMException && error.name === 'TimeoutError')) {
      return new ProviderFailure(
        'PROVIDER_TIMEOUT',
        'The model provider did not answer before the time limit.',
      );
    }
    if (error instanceof DOMException && error.name === 'AbortError') {
      return new ProviderFailure(
        'PROVIDER_TIMEOUT',
        'The model request stopped before completion.',
      );
    }
    if (error instanceof TypeError) {
      return new ProviderFailure(
        'PROVIDER_PROTOCOL',
        'The model provider returned an invalid streamed response.',
      );
    }
    return new ProviderFailure('PROVIDER_UNAVAILABLE', 'The model provider could not be reached.');
  }

  async listModels(signal?: AbortSignal): Promise<readonly ProviderModel[]> {
    this.requireConfigured();
    const scoped = this.signal(signal);
    try {
      const response = await this.fetcher(this.url('models'), {
        method: 'GET',
        headers: { Accept: 'application/json', ...this.headers },
        redirect: 'error',
        cache: 'no-store',
        signal: scoped.signal,
      });
      if (!response.ok) {
        const code = await errorCode(response);
        throw providerError(response.status, code);
      }
      const text = await boundedText(response, MODEL_LIST_LIMIT);
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        throw new ProviderFailure(
          'PROVIDER_PROTOCOL',
          'The model provider returned an unreadable model list.',
        );
      }
      return modelsFrom(json);
    } catch (error) {
      throw this.failure(error, signal, scoped.timeout);
    }
  }

  async *stream(rawRequest: ResponsesRequest, signal: AbortSignal): AsyncGenerator<ResponsesEvent> {
    this.requireConfigured();
    const request = validateResponsesRequest(rawRequest);
    const scoped = this.signal(signal);
    let response: Response;
    try {
      response = await this.fetcher(this.url('responses'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
          ...this.headers,
        },
        redirect: 'error',
        cache: 'no-store',
        signal: scoped.signal,
        body: JSON.stringify({ ...request, stream: true }),
      });
    } catch (error) {
      throw this.failure(error, signal, scoped.timeout);
    }
    if (!response.ok) {
      const code = await errorCode(response);
      throw providerError(response.status, code);
    }
    if (
      response.body === null ||
      !(response.headers.get('content-type') ?? '').toLowerCase().includes('text/event-stream')
    ) {
      await response.body?.cancel().catch(() => undefined);
      throw new ProviderFailure(
        'PROVIDER_PROTOCOL',
        'The model provider did not start a streamed Responses reply.',
      );
    }

    let completed = false;
    let promptModerationSeen = false;
    let responseId: string | undefined;
    let completion: Extract<ResponsesEvent, { type: 'completed' }> | undefined;
    const textDeltas: string[] = [];
    let textCharacters = 0;
    try {
      for await (const raw of dataFrames(response.body, scoped.signal)) {
        if (raw === '[DONE]') continue;
        let event: unknown;
        try {
          event = JSON.parse(raw);
        } catch {
          throw new ProviderFailure(
            'PROVIDER_PROTOCOL',
            'The model provider sent a malformed stream event.',
          );
        }
        if (
          typeof event !== 'object' ||
          event === null ||
          typeof (event as { type?: unknown }).type !== 'string'
        ) {
          throw new ProviderFailure(
            'PROVIDER_PROTOCOL',
            'The model provider sent an unrecognized stream event.',
          );
        }
        const record = event as Record<string, unknown>;
        const type = record.type;
        if (this.id !== 'opencodex' && typeof type === 'string' && type.startsWith('codex.')) {
          throw new ProviderFailure(
            'PROVIDER_PROTOCOL',
            'The model provider sent an unsupported stream event.',
          );
        }
        if (completed)
          throw new ProviderFailure(
            'PROVIDER_PROTOCOL',
            'The model provider sent data after completion.',
          );
        if (type === 'response.refusal.delta' || type === 'response.refusal.done')
          refuseProviderReply();
        assertNoProviderRefusal(record);
        if (typeof type === 'string' && !METADATA_EVENTS.has(type)) {
          responseId = checkResponseEnvelope(record, request.model, responseId);
        } else if (type === 'response.metadata') {
          // The exact prompt-only exception is checked below. Bind its response ID as well.
          if (record.response_id !== undefined) {
            if (
              typeof record.response_id !== 'string' ||
              record.response_id.length === 0 ||
              record.response_id.length > 256 ||
              (responseId !== undefined && responseId !== record.response_id)
            ) {
              throw new ProviderFailure(
                'PROVIDER_PROTOCOL',
                'The model provider sent inconsistent response metadata.',
              );
            }
            responseId = record.response_id;
          }
        }
        if (type === 'response.output_text.delta') {
          if (typeof record.delta !== 'string') {
            throw new ProviderFailure(
              'PROVIDER_PROTOCOL',
              'The model provider sent an invalid text event.',
            );
          }
          textCharacters += record.delta.length;
          if (textCharacters > PROVIDER_TEXT_LIMIT) {
            throw new ProviderFailure(
              'PROVIDER_OUTPUT_LIMIT',
              'The model reply exceeded Clara’s display limit.',
            );
          }
          // Hold text until the complete stream and its metadata have both been validated. This
          // prevents partial output escaping before a later safety/verification directive.
          textDeltas.push(record.delta);
        } else if (type === 'response.failed' || type === 'error') {
          const responseValue =
            typeof record.response === 'object' && record.response !== null
              ? (record.response as Record<string, unknown>)
              : undefined;
          const errorValue =
            typeof record.error === 'object' && record.error !== null
              ? (record.error as Record<string, unknown>)
              : (responseValue?.error as Record<string, unknown> | undefined);
          throw providerError(
            typeof errorValue?.status === 'number'
              ? errorValue.status
              : typeof responseValue?.status === 'number'
                ? responseValue.status
                : undefined,
            errorValue?.code ?? errorValue?.type,
          );
        } else if (type === 'response.incomplete') {
          throw new ProviderFailure(
            'PROVIDER_INCOMPLETE',
            'The model provider returned an incomplete reply.',
          );
        } else if (type === 'response.completed') {
          const result = record.response;
          if (typeof result !== 'object' || result === null) {
            throw new ProviderFailure(
              'PROVIDER_PROTOCOL',
              'The model provider completed without a response object.',
            );
          }
          const completedResponse = result as Record<string, unknown>;
          assertNoProviderRefusal(completedResponse);
          // The standard completed Responses object includes the requested model. A different
          // model is a routing change and remains unsupported.
          assertMetadataSupported(completedResponse, request.model);
          if (
            completedResponse.status !== 'completed' ||
            !Array.isArray(completedResponse.output)
          ) {
            throw new ProviderFailure(
              'PROVIDER_INCOMPLETE',
              'The model provider did not complete the response.',
            );
          }
          const id = typeof completedResponse.id === 'string' ? completedResponse.id : undefined;
          const usage = usageFrom(completedResponse.usage);
          completed = true;
          completion = {
            type: 'completed',
            ...(id === undefined ? {} : { response_id: id }),
            output: completedResponse.output,
            ...(usage === undefined ? {} : { usage }),
          };
        } else if (typeof type === 'string' && METADATA_EVENTS.has(type)) {
          if (type === 'codex.response.metadata') assertCodexTurnStateSideband(record);
          else if (this.id === 'opencodex' && assertPromptModeration(record)) {
            if (promptModerationSeen) {
              throw new ProviderFailure(
                'PROVIDER_PROTOCOL',
                'The model provider repeated moderation metadata.',
              );
            }
            promptModerationSeen = true;
          } else assertMetadataSupported(record);
        } else if (
          typeof type === 'string' &&
          INTERIM_EVENTS.has(type) &&
          (this.id === 'opencodex' || !type.startsWith('codex.'))
        ) {
        } else {
          throw new ProviderFailure(
            'PROVIDER_PROTOCOL',
            'The model provider sent an unsupported stream event.',
          );
        }
      }
    } catch (error) {
      throw this.failure(error, signal, scoped.timeout);
    }
    if (!completed) {
      if (signal.aborted)
        throw new ProviderFailure('PROVIDER_CANCELLED', 'The model request was cancelled.');
      if (scoped.timeout.aborted)
        throw new ProviderFailure(
          'PROVIDER_TIMEOUT',
          'The model provider did not answer before the time limit.',
        );
      throw new ProviderFailure(
        'PROVIDER_INCOMPLETE',
        'The model provider ended before the reply completed.',
      );
    }
    for (const delta of textDeltas) yield { type: 'text_delta', delta };
    if (completion !== undefined) yield completion;
  }
}

/** Local OpenCodex gateway, independent of the Codex CLI agent adapter. */
export class OpenCodexResponsesProvider extends ResponsesTransport {
  constructor(options: OpenCodexOptions = {}) {
    super(options, 'opencodex');
  }
}

/** Official fixed HTTPS endpoint. Keys are supplied only by the server process. */
export class OpenAIResponsesProvider extends ResponsesTransport {
  constructor(options: { apiKey?: string; fetch?: typeof fetch; timeoutMs?: number } = {}) {
    super(options, 'openai', options.apiKey);
  }
}

export function openAIFromEnv(
  env: Readonly<Record<string, string | undefined>>,
): OpenAIResponsesProvider {
  return new OpenAIResponsesProvider(
    env.CLARA_OPENAI_API_KEY === undefined ? {} : { apiKey: env.CLARA_OPENAI_API_KEY },
  );
}

export function openCodexFromEnv(
  env: Readonly<Record<string, string | undefined>>,
): OpenCodexResponsesProvider {
  return new OpenCodexResponsesProvider({
    ...(env.OPENCODEX_API_AUTH_TOKEN === undefined
      ? {}
      : { authToken: env.OPENCODEX_API_AUTH_TOKEN }),
  });
}
