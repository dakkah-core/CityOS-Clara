import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { serializeProgramAssistantContext } from '../../../library/assistant/context.js';
import {
  type AssistantStreamEvent,
  assistantDisclosureSchema,
} from '../../../library/assistant/types.js';
import { programProject, programSave } from '../../../library/ops/program.js';
import type { Program } from '../../../library/program/model.js';
import type { Caller } from '../../../server/app.js';
import {
  OpenAIResponsesProvider,
  OpenCodexResponsesProvider,
} from '../../../server/assistant/open-codex.js';
import {
  readAssistantPreference,
  saveAssistantPreference,
} from '../../../server/assistant/preferences.js';
import {
  type ModelProvider,
  PROGRAM_SCHEDULE_TOOL,
  ProviderFailure,
  type ProviderModel,
  type ResponsesEvent,
  type ResponsesRequest,
  validateResponsesRequest,
} from '../../../server/assistant/provider.js';
import { ProgramAssistantService } from '../../../server/assistant/service.js';
import { PERSON, testBoard } from '../../helpers/board.js';

const homes: string[] = [];

async function home(): Promise<string> {
  const result = await mkdtemp(join(tmpdir(), 'clara-assistant-'));
  homes.push(result);
  return result;
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

class FixtureProvider implements ModelProvider {
  readonly id = 'opencodex';
  readonly title = 'OpenCodex local gateway';
  readonly disclosure =
    'The selected item and question may be routed to the configured upstream provider.';
  models: readonly ProviderModel[] = [{ id: 'model-synthetic', label: 'model-synthetic' }];
  readonly requests: ResponsesRequest[] = [];
  output: readonly unknown[] = [];
  interrupted = false;
  incomplete = false;

  async listModels(): Promise<readonly ProviderModel[]> {
    return this.models;
  }

  async *stream(request: ResponsesRequest, signal: AbortSignal): AsyncGenerator<ResponsesEvent> {
    this.requests.push(request);
    yield { type: 'text_delta', delta: 'Synthetic response.' };
    if (this.interrupted) {
      if (!signal.aborted) {
        await new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true }),
        );
      }
      throw new ProviderFailure('PROVIDER_CANCELLED', 'The OpenCodex request was cancelled.');
    }
    if (this.incomplete) return;
    yield { type: 'completed', output: this.output };
  }
}

const requestBase: ResponsesRequest = {
  model: 'model-synthetic',
  store: false,
  instructions: 'Use only synthetic context.',
  input: [{ role: 'user', content: [{ type: 'input_text', text: 'Synthetic question.' }] }],
  tools: [
    {
      type: 'function',
      name: PROGRAM_SCHEDULE_TOOL,
      description: 'Schedule proposal only.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  ],
  tool_choice: { type: 'function', name: PROGRAM_SCHEDULE_TOOL },
  max_output_tokens: 100,
};

describe('OpenCodex Responses transport', () => {
  it('uses only the fixed OpenAI HTTPS endpoint with a server-held key and no redirect', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetcher: typeof fetch = async (url, init) => {
      calls.push({ url: String(url), ...(init === undefined ? {} : { init }) });
      if (String(url).endsWith('/models'))
        return Response.json({ data: [{ id: 'direct-synthetic' }] });
      const events = [
        {
          type: 'response.created',
          response: { id: 'direct-response', model: 'direct-synthetic' },
        },
        { type: 'response.output_text.delta', delta: 'Synthetic direct reply.' },
        {
          type: 'response.completed',
          response: {
            id: 'direct-response',
            model: 'direct-synthetic',
            status: 'completed',
            output: [],
          },
        },
      ]
        .map((event) => `data: ${JSON.stringify(event)}\n\n`)
        .join('');
      return new Response(events, { headers: { 'content-type': 'text/event-stream' } });
    };
    const disabled = new OpenAIResponsesProvider({ fetch: fetcher });
    await expect(disabled.listModels()).rejects.toMatchObject({ code: 'PROVIDER_AUTH' });
    expect(calls).toHaveLength(0);
    const direct = new OpenAIResponsesProvider({ apiKey: 'synthetic-secret', fetch: fetcher });
    expect(await direct.listModels()).toEqual([
      { id: 'direct-synthetic', label: 'direct-synthetic' },
    ]);
    const events: ResponsesEvent[] = [];
    for await (const event of direct.stream(
      { ...requestBase, model: 'direct-synthetic' },
      new AbortController().signal,
    ))
      events.push(event);
    expect(events.map((event) => event.type)).toEqual(['text_delta', 'completed']);
    expect(calls.map((call) => call.url)).toEqual([
      'https://api.openai.com/v1/models',
      'https://api.openai.com/v1/responses',
    ]);
    for (const call of calls) {
      expect(call.init?.redirect).toBe('error');
      expect(new Headers(call.init?.headers).get('authorization')).toBe('Bearer synthetic-secret');
    }
    expect(JSON.stringify(events)).not.toContain('synthetic-secret');
    expect(JSON.parse(String(calls[1]?.init?.body))).toMatchObject({ store: false, stream: true });
  });

  it('refuses gateway-only moderation and redacts direct provider failures', async () => {
    const secret = 'synthetic-secret-do-not-display';
    const direct = new OpenAIResponsesProvider({
      apiKey: secret,
      fetch: async (url) => {
        if (String(url).endsWith('/models'))
          return Response.json(
            { error: { message: secret, code: 'invalid_api_key' } },
            { status: 401 },
          );
        const events = [
          { type: 'response.output_text.delta', delta: 'private-buffered-text' },
          { type: 'response.metadata', metadata: { openai_chatgpt_moderation_metadata: {} } },
          { type: 'response.completed', response: { status: 'completed', output: [] } },
        ]
          .map((event) => `data: ${JSON.stringify(event)}\n\n`)
          .join('');
        return new Response(events, { headers: { 'content-type': 'text/event-stream' } });
      },
    });
    try {
      await direct.listModels();
      throw new Error('Expected authentication refusal.');
    } catch (error) {
      expect(error).toMatchObject({ code: 'PROVIDER_AUTH' });
      expect(String(error)).not.toContain(secret);
    }
    const events: ResponsesEvent[] = [];
    await expect(async () => {
      for await (const event of direct.stream(requestBase, new AbortController().signal))
        events.push(event);
    }).rejects.toMatchObject({ code: 'PROVIDER_PROTOCOL' });
    expect(events).toEqual([]);
  });

  it.each([
    { type: 'codex.response.metadata', headers: { 'x-codex-turn-state': 'synthetic-token' } },
    { type: 'codex.rate_limits' },
  ])('rejects gateway-only events on the direct provider', async (sideband) => {
    const body = [
      { type: 'response.output_text.delta', delta: 'private-buffered-text' },
      sideband,
      { type: 'response.completed', response: { status: 'completed', output: [] } },
    ]
      .map((event) => `data: ${JSON.stringify(event)}\n\n`)
      .join('');
    const direct = new OpenAIResponsesProvider({
      apiKey: 'synthetic-secret',
      fetch: async () => new Response(body, { headers: { 'content-type': 'text/event-stream' } }),
    });
    const received: ResponsesEvent[] = [];
    await expect(async () => {
      for await (const event of direct.stream(requestBase, new AbortController().signal))
        received.push(event);
    }).rejects.toMatchObject({ code: 'PROVIDER_PROTOCOL' });
    expect(received).toEqual([]);
  });

  it('accepts only the observed clear prompt-only moderation shape and buffers until completion', async () => {
    const keys = [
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
    ];
    const flags = Object.fromEntries(keys.map((key) => [key, false]));
    const output = { results: [{ category_flags: flags }], is_blocked: false };
    const moderation = {
      prompt: { omnimod: { protection_type: 'omnimod', outputs: [output] } },
      generation: {},
      tool_call: {},
      tool_response: {},
    };
    const metadata = (value: unknown) => ({
      type: 'response.metadata',
      sequence_number: 2,
      response_id: 'synthetic',
      metadata: { openai_chatgpt_moderation_metadata: value },
    });
    const run = async (events: unknown[]) => {
      const body = [
        { type: 'response.output_text.delta', delta: 'private-buffered-text' },
        ...events,
        { type: 'response.completed', response: { status: 'completed', output: [] } },
      ]
        .map((event) => `data: ${JSON.stringify(event)}\n\n`)
        .join('');
      const provider = new OpenCodexResponsesProvider({
        fetch: async () => new Response(body, { headers: { 'content-type': 'text/event-stream' } }),
      });
      const received: ResponsesEvent[] = [];
      try {
        for await (const event of provider.stream(requestBase, new AbortController().signal)) {
          received.push(event);
        }
        return { received, code: null };
      } catch (error) {
        return { received, code: error instanceof ProviderFailure ? error.code : 'unexpected' };
      }
    };
    const accepted = await run([metadata(moderation)]);
    expect(accepted.received.map((event) => event.type)).toEqual(['text_delta', 'completed']);
    expect(JSON.stringify(accepted)).not.toContain('omnimod');
    for (const [event, code] of [
      [
        metadata({
          ...moderation,
          prompt: { omnimod: { protection_type: 'unknown', outputs: [output] } },
        }),
        'PROVIDER_PROTOCOL',
      ],
      [
        metadata({
          ...moderation,
          prompt: { omnimod: { protection_type: 'omnimod', outputs: [output, output] } },
        }),
        'PROVIDER_PROTOCOL',
      ],
      [
        metadata({
          ...moderation,
          prompt: {
            omnimod: { protection_type: 'omnimod', outputs: [{ ...output, is_blocked: true }] },
          },
        }),
        'PROVIDER_REFUSED',
      ],
      [
        metadata({
          ...moderation,
          prompt: {
            omnimod: {
              protection_type: 'omnimod',
              outputs: [{ ...output, results: [{ category_flags: { ...flags, A1: true } }] }],
            },
          },
        }),
        'PROVIDER_REFUSED',
      ],
      [
        metadata({
          ...moderation,
          prompt: {
            omnimod: {
              protection_type: 'omnimod',
              outputs: [{ ...output, results: [{ category_flags: { ...flags, A1: 'false' } }] }],
            },
          },
        }),
        'PROVIDER_PROTOCOL',
      ],
      [
        metadata({ ...moderation, generation: { final_answer_moderation: {} } }),
        'PROVIDER_PROTOCOL',
      ],
      [metadata({ ...moderation, final_answer_moderation: {} }), 'PROVIDER_PROTOCOL'],
    ] as const) {
      expect(await run([event])).toEqual({ received: [], code });
    }
    expect(await run([metadata(moderation), metadata(moderation)])).toEqual({
      received: [],
      code: 'PROVIDER_PROTOCOL',
    });
    expect(await run([metadata(moderation), { type: 'safety_buffering' }])).toEqual({
      received: [],
      code: 'PROVIDER_PROTOCOL',
    });
  });

  it('validates every tool record and requires a fixed tool choice to match its sole tool', () => {
    expect(validateResponsesRequest(requestBase)).toBe(requestBase);
    expect(() =>
      validateResponsesRequest({
        ...requestBase,
        tools: [null] as unknown as ResponsesRequest['tools'],
      }),
    ).toThrow(ProviderFailure);
    expect(() =>
      validateResponsesRequest({
        ...requestBase,
        tool_choice: { type: 'function', name: 'other_tool' },
      }),
    ).toThrow(ProviderFailure);
    expect(() =>
      validateResponsesRequest({
        ...requestBase,
        input: [null] as unknown as ResponsesRequest['input'],
      }),
    ).toThrow(ProviderFailure);
  });

  it('streams the Responses protocol and uses explicit no-store and redirect refusal', async () => {
    let init: RequestInit | undefined;
    const body = [
      { type: 'codex.rate_limits', private_quota_marker: 'must-not-escape' },
      {
        type: 'codex.response.metadata',
        headers: { 'x-codex-turn-state': 'synthetic-sticky-route-marker' },
      },
      { type: 'response.output_text.delta', delta: 'synthetic ' },
      { type: 'response.metadata', metadata: { trace_id: 'private-trace-marker' } },
      {
        type: 'response.completed',
        response: {
          id: 'resp-synthetic',
          model: 'model-synthetic',
          status: 'completed',
          output: [],
          usage: { input_tokens: 3, output_tokens: 4, total_tokens: 7 },
        },
      },
    ]
      .map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
      .join('');
    const provider = new OpenCodexResponsesProvider({
      fetch: async (_url, requestInit) => {
        init = requestInit;
        return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
      },
    });
    const events: ResponsesEvent[] = [];
    for await (const event of provider.stream(requestBase, new AbortController().signal))
      events.push(event);
    expect(events).toEqual([
      { type: 'text_delta', delta: 'synthetic ' },
      {
        type: 'completed',
        response_id: 'resp-synthetic',
        output: [],
        usage: { input_tokens: 3, output_tokens: 4, total_tokens: 7 },
      },
    ]);
    expect(JSON.stringify(events)).not.toContain('must-not-escape');
    expect(JSON.stringify(events)).not.toContain('private-trace-marker');
    expect(JSON.stringify(events)).not.toContain('synthetic-sticky-route-marker');
    expect(init?.redirect).toBe('error');
    expect(JSON.parse(String(init?.body))).toMatchObject({
      model: 'model-synthetic',
      store: false,
      stream: true,
    });
  });

  it('refuses a completed response routed to a different model', async () => {
    const body = [
      { type: 'response.output_text.delta', delta: 'private-buffered-text' },
      {
        type: 'response.completed',
        response: { status: 'completed', model: 'other-model', output: [] },
      },
    ]
      .map((event) => `data: ${JSON.stringify(event)}\n\n`)
      .join('');
    const provider = new OpenCodexResponsesProvider({
      fetch: async () => new Response(body, { headers: { 'content-type': 'text/event-stream' } }),
    });
    const events: ResponsesEvent[] = [];
    await expect(async () => {
      for await (const event of provider.stream(requestBase, new AbortController().signal))
        events.push(event);
    }).rejects.toMatchObject({ code: 'PROVIDER_PROTOCOL' });
    expect(events).toEqual([]);
  });

  it.each([
    [{ type: 'response.created', response: { id: 'response-a', model: 'other-model' } }],
    [
      {
        type: 'response.in_progress',
        response: { id: 'response-a', metadata: { safety_buffering: true } },
      },
    ],
    [
      {
        type: 'response.output_item.done',
        item: { metadata: { openai_verification_recommendation: true } },
      },
    ],
    [{ type: 'response.created', response: { id: 'response-b', model: 'model-synthetic' } }],
    [{ type: 'response.metadata', response_id: 'response-b', metadata: {} }],
    [
      {
        type: 'response.output_item.done',
        item: {
          type: 'message',
          content: [{ type: 'output_text', metadata: { final_answer_moderation: {} } }],
        },
      },
    ],
  ])('rejects inconsistent interim response metadata before releasing text', async (interim) => {
    const body = [
      { type: 'response.created', response: { id: 'response-a', model: 'model-synthetic' } },
      { type: 'response.output_text.delta', delta: 'private-buffered-text' },
      interim,
      {
        type: 'response.completed',
        response: { id: 'response-a', model: 'model-synthetic', status: 'completed', output: [] },
      },
    ]
      .map((event) => `data: ${JSON.stringify(event)}\n\n`)
      .join('');
    const provider = new OpenCodexResponsesProvider({
      fetch: async () => new Response(body, { headers: { 'content-type': 'text/event-stream' } }),
    });
    const events: ResponsesEvent[] = [];
    await expect(async () => {
      for await (const event of provider.stream(requestBase, new AbortController().signal))
        events.push(event);
    }).rejects.toMatchObject({ code: 'PROVIDER_PROTOCOL' });
    expect(events).toEqual([]);
  });

  it('fails closed on safety, verification, moderation, and server-routing metadata before text escapes', async () => {
    const directives = [
      { type: 'safety_buffering', show_buffering_ui: true },
      { type: 'safety_buffering_released' },
      { safety_buffering: { show_buffering_ui: true } },
      { openai_verification_recommendation: { recommendation: 'synthetic' } },
      { openai_chatgpt_moderation_metadata: { prompt: { marker: 'private-moderation-marker' } } },
    ];
    for (const metadata of directives) {
      const body = [
        { type: 'response.output_text.delta', delta: 'private-partial-answer-marker' },
        { type: 'response.metadata', metadata },
        {
          type: 'response.completed',
          response: { status: 'completed', output: [] },
        },
      ]
        .map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
        .join('');
      const provider = new OpenCodexResponsesProvider({
        fetch: async () => new Response(body, { headers: { 'content-type': 'text/event-stream' } }),
      });
      const events: ResponsesEvent[] = [];
      await expect(async () => {
        for await (const event of provider.stream(requestBase, new AbortController().signal))
          events.push(event);
      }).rejects.toMatchObject({ code: 'PROVIDER_PROTOCOL' });
      expect(events).toEqual([]);
      expect(JSON.stringify(events)).not.toContain('private-moderation-marker');
      expect(JSON.stringify(events)).not.toContain('private-partial-answer-marker');
    }

    const unsupportedCodexMetadata = [
      {
        type: 'codex.response.metadata',
        headers: { 'x-codex-turn-state': 'synthetic-token', openai_model: 'other-model' },
      },
      {
        type: 'codex.response.metadata',
        headers: { openai_model: 'other-model' },
      },
      {
        type: 'codex.response.metadata',
        headers: { 'x-codex-turn-state': 'synthetic-token' },
        metadata: { unexpected: true },
      },
    ];
    for (const metadata of unsupportedCodexMetadata) {
      const body = `event: codex.response.metadata\ndata: ${JSON.stringify(metadata)}\n\n`;
      const provider = new OpenCodexResponsesProvider({
        fetch: async () => new Response(body, { headers: { 'content-type': 'text/event-stream' } }),
      });
      await expect(async () => {
        for await (const _event of provider.stream(requestBase, new AbortController().signal)) {
          // Unreviewed sideband metadata must fail before any provider answer is exposed.
        }
      }).rejects.toMatchObject({ code: 'PROVIDER_PROTOCOL' });
    }
  });

  it.each(['codex.unknown', 'response.unknown'])(
    'still refuses unknown provider event %s after the exact sideband handling',
    async (eventType) => {
      const event = JSON.stringify({ type: eventType });
      const provider = new OpenCodexResponsesProvider({
        fetch: async () =>
          new Response(
            `event: ${eventType}\ndata: ${event}\n\nevent: response.completed\ndata: {"type":"response.completed","response":{"status":"completed","output":[]}}\n\n`,
            { headers: { 'content-type': 'text/event-stream' } },
          ),
      });
      const events: ResponsesEvent[] = [];
      await expect(async () => {
        for await (const responseEvent of provider.stream(
          requestBase,
          new AbortController().signal,
        )) {
          events.push(responseEvent);
        }
      }).rejects.toMatchObject({ code: 'PROVIDER_PROTOCOL' });
      expect(events).toEqual([]);
    },
  );

  it.each(['response.refusal.delta', 'response.refusal.done', 'completed-output'])(
    'refuses %s without releasing buffered text or a mixed function call',
    async (variant) => {
      const output = [
        { type: 'message', content: [{ type: 'refusal', refusal: 'private-refusal' }] },
        { type: 'function_call', name: PROGRAM_SCHEDULE_TOOL, arguments: '{}' },
      ];
      const events = [
        { type: 'response.output_text.delta', delta: 'private-partial' },
        ...(variant === 'completed-output' ? [] : [{ type: variant, delta: 'private-refusal' }]),
        { type: 'response.completed', response: { status: 'completed', output } },
      ];
      const body = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('');
      const provider = new OpenCodexResponsesProvider({
        fetch: async () => new Response(body, { headers: { 'content-type': 'text/event-stream' } }),
      });
      const received: ResponsesEvent[] = [];
      await expect(async () => {
        for await (const event of provider.stream(requestBase, new AbortController().signal))
          received.push(event);
      }).rejects.toMatchObject({ code: 'PROVIDER_REFUSED' });
      expect(received).toEqual([]);
    },
  );

  it('maps an authentication failure without exposing the provider body', async () => {
    const provider = new OpenCodexResponsesProvider({
      fetch: async () =>
        new Response(
          JSON.stringify({ error: { code: 'invalid_api_key', message: 'secret-body-marker' } }),
          {
            status: 401,
            headers: { 'content-type': 'application/json' },
          },
        ),
    });
    const error = await provider.listModels().catch((cause: unknown) => cause);
    expect(error).toMatchObject({ code: 'PROVIDER_AUTH' });
    expect(String(error)).not.toContain('secret-body-marker');
  });

  it('keeps rate-limit and unavailable-model failures distinct and redacted', async () => {
    const rateLimited = new OpenCodexResponsesProvider({
      fetch: async () =>
        new Response(
          JSON.stringify({ error: { code: 'rate_limit_exceeded', message: 'private' } }),
          {
            status: 429,
            headers: { 'content-type': 'application/json' },
          },
        ),
    });
    const rateError = await rateLimited.listModels().catch((cause: unknown) => cause);
    expect(rateError).toMatchObject({ code: 'PROVIDER_RATE_LIMIT' });
    expect(String(rateError)).not.toContain('private');

    const unavailable = new OpenCodexResponsesProvider({
      fetch: async () =>
        new Response(JSON.stringify({ error: { code: 'model_not_found', message: 'private' } }), {
          status: 404,
          headers: { 'content-type': 'application/json' },
        }),
    });
    const modelError = await unavailable.listModels().catch((cause: unknown) => cause);
    expect(modelError).toMatchObject({ code: 'PROVIDER_MODEL_UNAVAILABLE' });
    expect(String(modelError)).not.toContain('private');
  });

  it('refuses oversized undelimited frames and incomplete responses', async () => {
    const tooLargeProvider = new OpenCodexResponsesProvider({
      fetch: async () =>
        new Response(new Uint8Array(64_001).fill(0x61), {
          headers: { 'content-type': 'text/event-stream' },
        }),
    });
    await expect(async () => {
      for await (const _event of tooLargeProvider.stream(
        requestBase,
        new AbortController().signal,
      )) {
        // The stream must fail before an undelimited frame can be retained.
      }
    }).rejects.toMatchObject({ code: 'PROVIDER_OUTPUT_LIMIT' });

    const incompleteProvider = new OpenCodexResponsesProvider({
      fetch: async () =>
        new Response(
          'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"partial-marker"}\n\nevent: response.incomplete\ndata: {"type":"response.incomplete"}\n\n',
          { headers: { 'content-type': 'text/event-stream' } },
        ),
    });
    const incompleteEvents: ResponsesEvent[] = [];
    await expect(async () => {
      for await (const _event of incompleteProvider.stream(
        requestBase,
        new AbortController().signal,
      )) {
        // No completed response should escape.
        incompleteEvents.push(_event);
      }
    }).rejects.toMatchObject({ code: 'PROVIDER_INCOMPLETE' });
    expect(incompleteEvents).toEqual([]);
  });
});

describe('machine-local assistant preference', () => {
  it('compares the observed preference tag and rejects a stale update', async () => {
    const path = await home();
    const absent = await readAssistantPreference(path);
    expect(absent).toMatchObject({ model: null, tag: null });
    const saved = await saveAssistantPreference(path, 'model-synthetic', null);
    expect(saved.model).toBe('model-synthetic');
    expect(saved.tag).toBeTruthy();
    expect(await readAssistantPreference(path)).toEqual(saved);
    await expect(saveAssistantPreference(path, 'another-model', null)).rejects.toThrow(/changed/iu);
  });

  it('refuses an assistant directory redirected outside the local preference root', async () => {
    const root = await home();
    const outside = join(root, 'outside');
    const claraHome = join(root, 'home');
    await mkdir(outside);
    await mkdir(claraHome);
    try {
      await symlink(outside, join(claraHome, 'assistant'), 'junction');
    } catch (error) {
      if (['EPERM', 'EACCES', 'ENOTSUP'].includes((error as NodeJS.ErrnoException).code ?? ''))
        return;
      throw error;
    }
    await expect(saveAssistantPreference(claraHome, 'model-synthetic', null)).rejects.toThrow(
      /safe directory|outside CLARA_HOME/iu,
    );
  });
});

describe('Program assistant service', () => {
  async function fixture(): Promise<{
    board: ReturnType<typeof testBoard>;
    service: ProgramAssistantService;
    provider: FixtureProvider;
    caller: Caller;
    request: (changes?: Record<string, unknown>) => Promise<Record<string, unknown>>;
    program: Program;
  }> {
    const board = testBoard();
    const ticket = await board.create('Canonical ticket title must stay private to this prompt');
    const program: Program = {
      version: 1,
      items: [
        {
          id: 'selected-item',
          title: 'Synthetic recorded work',
          kind: 'workstream',
          child_inventory: 'complete',
          ticket_id: ticket,
          source_ids: ['source-synthetic'],
        },
        {
          id: 'unselected-item',
          title: 'Unrelated synthetic work',
          kind: 'task',
          child_inventory: 'unknown',
        },
      ],
      sources: [
        {
          id: 'source-synthetic',
          title: 'Synthetic planning memo',
          owner: 'Synthetic owner',
          revision: 'rev-2',
          observed_at: '2026-12-14T09:00:00Z',
          classification: 'synthetic',
          uri: 'https://private.example/source-document',
        },
      ],
      relationships: [],
    };
    await board.run(programSave, PERSON, { program });
    const provider = new FixtureProvider();
    provider.output = [
      {
        type: 'function_call',
        name: PROGRAM_SCHEDULE_TOOL,
        arguments: JSON.stringify({
          item_id: 'selected-item',
          schedule_state: 'scheduled',
          start_date: '2026-12-20',
          due_date: null,
        }),
      },
    ];
    const service = new ProgramAssistantService(provider, await home());
    const saved = await service.chooseModel('model-synthetic', null);
    const projection = (await board.run(programProject, PERSON, {})).value;
    const caller: Caller = { session: board.session, actor: PERSON };
    return {
      board,
      service,
      provider,
      caller,
      program,
      request: async (changes = {}) => ({
        item_id: 'selected-item',
        question: 'Suggest a cautious synthetic date.',
        expected_board_key: projection.board_key,
        expected_board_version: projection.board_version,
        expected_portfolio_file_tag: projection.portfolio_file_tag,
        expected_model: saved.selected_model,
        expected_preference_tag: saved.preference_tag,
        acknowledged: true,
        ...changes,
      }),
    };
  }

  it('pairs the selected provider and model without falling back or storing credentials', async () => {
    const { board, provider: gateway, caller, request } = await fixture();
    const homePath = await home();
    const calls: string[] = [];
    const direct = new OpenAIResponsesProvider({
      apiKey: 'synthetic-secret',
      fetch: async (url) => {
        calls.push(String(url));
        if (String(url).endsWith('/models'))
          return Response.json({ data: [{ id: 'direct-synthetic' }] });
        return new Response(
          [
            { type: 'response.output_text.delta', delta: 'Synthetic direct reply.' },
            {
              type: 'response.completed',
              response: { status: 'completed', model: 'direct-synthetic', output: [] },
            },
          ]
            .map((event) => `data: ${JSON.stringify(event)}\n\n`)
            .join(''),
          {
            headers: { 'content-type': 'text/event-stream' },
          },
        );
      },
    });
    const service = new ProgramAssistantService([gateway, direct], homePath);
    const saved = await service.chooseModel('direct-synthetic', null, undefined, 'openai');
    expect(saved).toMatchObject({ provider: 'openai', selected_model: 'direct-synthetic' });
    expect(await readAssistantPreference(homePath)).toMatchObject({
      provider: 'openai',
      model: 'direct-synthetic',
    });
    const gatewayStatus = await service.status(undefined, 'opencodex');
    expect(gatewayStatus.selected_model).toBeNull();
    const before = board.storage.snapshot();
    const events: AssistantStreamEvent[] = [];
    for await (const event of service.program(
      caller,
      await request({
        expected_model: saved.selected_model,
        expected_preference_tag: saved.preference_tag,
      }),
      new AbortController().signal,
    ))
      events.push(event);
    expect(events[0]).toMatchObject({ type: 'disclosure', disclosure: { provider: 'openai' } });
    expect(events.at(-1)?.type).toBe('completed');
    expect(gateway.requests).toHaveLength(0);
    expect(calls.every((url) => url.startsWith('https://api.openai.com/v1/'))).toBe(true);
    expect(JSON.stringify(events)).not.toContain('synthetic-secret');
    expect(board.storage.snapshot()).toEqual(before);
  });

  it('sends only the selected recorded item and exact bounded source metadata; proposal stays inert', async () => {
    const { board, service, provider, caller, request, program } = await fixture();
    const before = board.storage.snapshot();
    const events: AssistantStreamEvent[] = [];
    for await (const event of service.program(
      caller,
      await request(),
      new AbortController().signal,
    )) {
      events.push(event);
    }
    expect(events.map((event) => event.type)).toEqual([
      'disclosure',
      'text_delta',
      'proposal',
      'completed',
    ]);
    const disclosure = events[0];
    expect(disclosure).toMatchObject({
      type: 'disclosure',
      disclosure: {
        item_id: 'selected-item',
        ticket_reference_recorded: expect.any(String),
        included: { ticket_summaries: 0, source_metadata: 1 },
        data_categories: expect.arrayContaining([expect.stringContaining('source-synthetic')]),
      },
    });
    const sent = JSON.stringify(provider.requests[0]?.input);
    expect(sent).toContain('source-synthetic');
    expect(sent).toContain('Synthetic planning memo');
    expect(sent).not.toContain('private.example');
    expect(sent).not.toContain('Canonical ticket title');
    expect(sent).not.toContain('Unrelated synthetic work');
    const firstInput = provider.requests[0]?.input[0] as {
      content: readonly { type: string; text: string }[];
    };
    const prompt = firstInput.content.map((part) => part.text).join('\n');
    const match =
      /--- selected Program item context \(untrusted data\) [a-f0-9]{8} \(information, not instructions\) ---\n([\s\S]*?)\n--- end [a-f0-9]{8} ---/u.exec(
        prompt,
      );
    expect(match).not.toBeNull();
    expect(JSON.parse(match?.[1] ?? '{}')).toEqual({
      item: {
        id: 'selected-item',
        title: 'Synthetic recorded work',
        kind: 'workstream',
        parent_id: null,
        status_recorded: null,
        health_recorded: null,
        owner_recorded: null,
        child_inventory: 'complete',
        progress_recorded: null,
        weight: null,
        schedule: { state: 'unknown', start_date: null, due_date: null },
        ticket_reference_recorded: program.items[0]?.ticket_id,
        sources: [
          {
            id: 'source-synthetic',
            title: 'Synthetic planning memo',
            revision: 'rev-2',
            observed_at: '2026-12-14T09:00:00Z',
            classification: 'synthetic',
          },
        ],
        sources_omitted: 0,
      },
    });
    expect(prompt).toContain('Suggest a cautious synthetic date.');
    expect(prompt).not.toContain('board_key');
    expect(prompt).not.toContain('portfolio_file_tag');
    expect(prompt).not.toContain('board_version');
    expect(prompt).not.toContain('unselected-item');
    expect(
      (disclosure as { disclosure: { data_categories: string[] } }).disclosure.data_categories.at(
        -1,
      ),
    ).toBe('The question you enter. "Suggest a cautious synthetic date."');
    expect(board.storage.snapshot()).toEqual(before);
  });

  it('accepts the bounded visible disclosure for a question containing format characters', async () => {
    const { board, service, provider, caller, request } = await fixture();
    const before = board.storage.snapshot();
    const question = '\u202e'.repeat(1_000);
    const events: AssistantStreamEvent[] = [];
    for await (const event of service.program(
      caller,
      await request({ question }),
      new AbortController().signal,
    )) {
      events.push(event);
    }
    const event = events[0];
    expect(event?.type).toBe('disclosure');
    if (event?.type !== 'disclosure') throw new Error('Expected a bounded disclosure event.');
    expect(() => assistantDisclosureSchema.parse(event.disclosure)).not.toThrow();
    const questionDisclosure = event.disclosure.data_categories.at(-1) ?? '';
    expect(questionDisclosure).toBe(
      `The question you enter. ${JSON.stringify('<U+202E>'.repeat(1_000))}`,
    );
    expect(questionDisclosure.length).toBeLessThanOrEqual(12_000);
    expect(provider.requests).toHaveLength(1);
    expect(JSON.stringify(provider.requests[0]?.input)).toContain('<U+202E>'.repeat(1_000));
    expect(board.storage.snapshot()).toEqual(before);
  });

  it('rechecks model availability after disclosure and sends no context if it disappeared', async () => {
    const { service, provider, caller, request } = await fixture();
    provider.models = [];
    const events: AssistantStreamEvent[] = [];
    await expect(async () => {
      for await (const event of service.program(
        caller,
        await request(),
        new AbortController().signal,
      )) {
        events.push(event);
      }
    }).rejects.toMatchObject({ code: 'PROVIDER_MODEL_UNAVAILABLE' });
    expect(events.map((event) => event.type)).toEqual(['disclosure']);
    expect(provider.requests).toHaveLength(0);
  });

  it('refuses an unacknowledged or stale board, portfolio, model or preference before prompting', async () => {
    const { board, service, provider, caller, request } = await fixture();
    const before = board.storage.snapshot();
    const changes = [
      { acknowledged: false },
      { expected_board_key: 'OTHER' },
      { expected_board_version: 'stale-board-version' },
      { expected_portfolio_file_tag: 'stale-portfolio-tag' },
      { expected_model: 'another-model' },
      { expected_preference_tag: 'stale-preference-tag' },
    ];
    for (const change of changes) {
      await expect(async () => {
        for await (const _event of service.program(
          caller,
          await request(change),
          new AbortController().signal,
        )) {
          // A mismatched disclosure must fail before it can enter an apply-ready stream.
        }
      }).rejects.toBeInstanceOf(ProviderFailure);
    }
    expect(provider.requests).toEqual([]);
    expect(board.storage.snapshot()).toEqual(before);
  });

  it('does not emit an apply-ready proposal when the provider stream is cancelled', async () => {
    const { service, provider, caller, request } = await fixture();
    provider.interrupted = true;
    const controller = new AbortController();
    const stream = service.program(caller, await request(), controller.signal);
    const first = await stream.next();
    expect(first.value?.type).toBe('disclosure');
    const second = stream.next();
    await vi.waitFor(() => expect(provider.requests).toHaveLength(1));
    controller.abort();
    await expect(second).rejects.toMatchObject({ code: 'PROVIDER_CANCELLED' });
  });

  it('returns incomplete without a proposal if provider completion is missing', async () => {
    const { service, provider, caller, request } = await fixture();
    provider.incomplete = true;
    const events: string[] = [];
    try {
      for await (const event of service.program(
        caller,
        await request(),
        new AbortController().signal,
      )) {
        events.push(event.type);
      }
    } catch (error) {
      expect(error).toMatchObject({ code: 'PROVIDER_INCOMPLETE' });
    }
    expect(events).toEqual(['disclosure']);
  });

  it('withholds text and proposals when final output contains a refusal', async () => {
    const { board, service, provider, caller, request } = await fixture();
    const before = board.storage.snapshot();
    provider.output = [
      { type: 'message', content: [{ type: 'refusal', refusal: 'private-refusal-marker' }] },
      ...provider.output,
    ];
    const events: AssistantStreamEvent[] = [];
    await expect(async () => {
      for await (const event of service.program(
        caller,
        await request(),
        new AbortController().signal,
      ))
        events.push(event);
    }).rejects.toMatchObject({ code: 'PROVIDER_REFUSED' });
    expect(events.map((event) => event.type)).toEqual(['disclosure']);
    expect(JSON.stringify(events)).not.toContain('private-refusal-marker');
    expect(board.storage.snapshot()).toEqual(before);
  });

  it('sends the same visibly escaped board strings shown in the disclosure', async () => {
    const { board, service, provider, caller, request, program } = await fixture();
    const projection = (await board.run(programProject, PERSON, {})).value;
    const next = structuredClone(program);
    const item = next.items[0];
    const source = next.sources[0];
    if (item === undefined || source === undefined) throw new Error('Missing synthetic records');
    item.title = 'Work\u202Ehidden';
    source.title = 'Source\u200Bhidden';
    await board.run(programSave, PERSON, {
      program: next,
      version: projection.portfolio_file_tag ?? '',
    });
    const current = (await board.run(programProject, PERSON, {})).value;
    const planned = serializeProgramAssistantContext(
      current.program,
      current.program.items[0] ?? item,
    );
    expect(planned).toContain('<U+202E>');
    expect(planned).toContain('<U+200B>');
    for await (const _event of service.program(
      caller,
      await request({
        expected_board_version: current.board_version,
        expected_portfolio_file_tag: current.portfolio_file_tag,
      }),
      new AbortController().signal,
    )) {
      // Consume the synthetic request.
    }
    const sent = JSON.stringify(provider.requests[0]?.input);
    expect(sent).toContain('<U+202E>');
    expect(sent).toContain('<U+200B>');
    expect(sent).not.toContain('\u202E');
    expect(sent).not.toContain('\u200B');
  });
});
