import type { AssistantProviderId } from '../../library/assistant/types.js';

/**
 * A server-only seam for model providers. This is deliberately separate from AgentAdapter:
 * an adapter starts a local CLI process, while a provider speaks an inference protocol.
 */
export type ProviderFailureCode =
  | 'PROVIDER_UNAVAILABLE'
  | 'PROVIDER_AUTH'
  | 'PROVIDER_RATE_LIMIT'
  | 'PROVIDER_BAD_REQUEST'
  | 'PROVIDER_STALE_CONTEXT'
  | 'PROVIDER_MODEL_UNAVAILABLE'
  | 'PROVIDER_TIMEOUT'
  | 'PROVIDER_CANCELLED'
  | 'PROVIDER_REFUSED'
  | 'PROVIDER_PROTOCOL'
  | 'PROVIDER_INCOMPLETE'
  | 'PROVIDER_OUTPUT_LIMIT';

export class ProviderFailure extends Error {
  constructor(
    readonly code: ProviderFailureCode,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ProviderFailure';
  }
}

/** Refusals are terminal for Clara proposals, even when mixed with text or a function call. */
export function refuseProviderReply(): never {
  throw new ProviderFailure(
    'PROVIDER_REFUSED',
    'The model declined this request. No proposal was created.',
  );
}

export function assertNoProviderRefusal(value: unknown): void {
  const pending: unknown[] = [value];
  let count = 0;
  while (pending.length > 0) {
    const item = pending.pop();
    if (item === null || typeof item !== 'object') continue;
    if (++count > 10000)
      throw new ProviderFailure('PROVIDER_PROTOCOL', 'The model returned oversized output.');
    if (Array.isArray(item)) {
      if (item.length > 10000 || pending.length + item.length > 10000)
        throw new ProviderFailure('PROVIDER_PROTOCOL', 'The model returned oversized output.');
      for (const child of item) pending.push(child);
      continue;
    }
    const record = item as Record<string, unknown>;
    if (
      record.type === 'refusal' ||
      record.type === 'response.refusal.delta' ||
      record.type === 'response.refusal.done'
    )
      refuseProviderReply();
    // Inspect protocol content containers only; arbitrary tool arguments are inert strings.
    for (const key of ['content', 'output', 'item', 'part'])
      if (record[key] !== undefined) pending.push(record[key]);
  }
}

export interface ProviderModel {
  id: string;
  label: string;
}

export interface ResponseTool {
  type: 'function';
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  strict?: boolean;
}

export const PROGRAM_SCHEDULE_TOOL = 'propose_program_schedule';

const MAX_REQUEST_BYTES = 48 * 1024;
const MAX_INSTRUCTION_BYTES = 8 * 1024;
const MAX_INPUT_RECORDS = 8;
const MAX_INPUT_BYTES = 24 * 1024;
const MAX_TOOL_BYTES = 12 * 1024;
const MAX_OUTPUT_TOKENS = 2048;

export interface ResponsesRequest {
  model: string;
  instructions: string;
  input: readonly Record<string, unknown>[];
  tools?: readonly ResponseTool[];
  tool_choice?: 'auto' | 'none' | { type: 'function'; name: string };
  max_output_tokens: number;
  store: false;
}

export type ResponsesEvent =
  | { type: 'text_delta'; delta: string }
  | {
      type: 'completed';
      response_id?: string;
      output: readonly unknown[];
      usage?: { input_tokens?: number; output_tokens?: number; total_tokens?: number };
    };

/** Runtime boundary: provider requests are built server-side, but still treated as untrusted. */
export function validateResponsesRequest(value: ResponsesRequest): ResponsesRequest {
  const fail = () =>
    new ProviderFailure(
      'PROVIDER_BAD_REQUEST',
      'Clara could not safely prepare this model request.',
    );
  if (
    typeof value !== 'object' ||
    value === null ||
    value.store !== false ||
    typeof value.model !== 'string' ||
    value.model.length < 1 ||
    value.model.length > 200 ||
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused
    /[\u0000-\u0020\u007f]/u.test(value.model) ||
    typeof value.instructions !== 'string' ||
    value.instructions.length === 0 ||
    new TextEncoder().encode(value.instructions).byteLength > MAX_INSTRUCTION_BYTES ||
    !Array.isArray(value.input) ||
    value.input.length > MAX_INPUT_RECORDS ||
    !Number.isInteger(value.max_output_tokens) ||
    value.max_output_tokens < 1 ||
    value.max_output_tokens > MAX_OUTPUT_TOKENS
  ) {
    throw fail();
  }

  if (value.tool_choice !== undefined) {
    if (
      value.tool_choice !== 'auto' &&
      value.tool_choice !== 'none' &&
      (typeof value.tool_choice !== 'object' ||
        value.tool_choice === null ||
        value.tool_choice.type !== 'function' ||
        value.tool_choice.name !== PROGRAM_SCHEDULE_TOOL)
    ) {
      throw fail();
    }
  }

  const tools: readonly unknown[] = value.tools ?? [];
  if (
    !Array.isArray(tools) ||
    tools.length > 1 ||
    tools.some(
      (tool) =>
        typeof tool !== 'object' ||
        tool === null ||
        Array.isArray(tool) ||
        (tool as Record<string, unknown>).type !== 'function' ||
        (tool as Record<string, unknown>).name !== PROGRAM_SCHEDULE_TOOL ||
        typeof (tool as Record<string, unknown>).description !== 'string' ||
        typeof (tool as Record<string, unknown>).parameters !== 'object' ||
        (tool as Record<string, unknown>).parameters === null,
    )
  ) {
    throw fail();
  }
  if (
    typeof value.tool_choice === 'object' &&
    value.tool_choice !== null &&
    (tools.length !== 1 || (tools[0] as Record<string, unknown>).name !== value.tool_choice.name)
  ) {
    throw fail();
  }
  if (
    value.input.some(
      (record) => typeof record !== 'object' || record === null || Array.isArray(record),
    )
  ) {
    throw fail();
  }

  let inputJson: string;
  let toolJson: string;
  let requestJson: string;
  try {
    inputJson = JSON.stringify(value.input);
    toolJson = JSON.stringify(tools);
    requestJson = JSON.stringify(value);
  } catch {
    throw fail();
  }
  const encoder = new TextEncoder();
  if (
    encoder.encode(inputJson).byteLength > MAX_INPUT_BYTES ||
    encoder.encode(toolJson).byteLength > MAX_TOOL_BYTES ||
    encoder.encode(requestJson).byteLength > MAX_REQUEST_BYTES
  ) {
    throw new ProviderFailure(
      'PROVIDER_OUTPUT_LIMIT',
      'The selected item context is too large to send.',
    );
  }
  return value;
}

/** The minimum protocol surface the Clara assistant needs from a provider. */
export interface ModelProvider {
  readonly id: AssistantProviderId;
  readonly title: string;
  readonly disclosure: string;
  listModels(signal?: AbortSignal): Promise<readonly ProviderModel[]>;
  stream(request: ResponsesRequest, signal: AbortSignal): AsyncGenerator<ResponsesEvent>;
}
