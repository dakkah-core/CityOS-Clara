/**
 * The client over HTTP, for a page `clara serve` (or an app that embeds Clara) serves: every
 * operation at `POST <base>api/ops/<name>`, and the board's changes from `GET <base>api/events`
 * (docs/REST.md). The key goes in its own header on every request, never in a URL.
 */

import { KEY_HEADER } from './key.js';
import { sseParser } from './sse.js';
import {
  type Answer,
  type AssistantStatus,
  type AssistantStreamEvent,
  type BoardProblem,
  type BoardValue,
  CallError,
  type ClaraClient,
  type Follower,
  type Following,
  type Home,
  type Patch,
  type ProjectCard,
  type Session,
} from './types.js';

export interface HttpOptions {
  /** Where the API lives, ending in `/`: the page's own folder for `clara serve`. */
  base: string;
  key: string | undefined;
  fetch?: typeof fetch;
  /** Waits between tries to reconnect, in milliseconds; the last repeats. */
  backoff?: readonly number[];
  setTimeout?: (run: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
}

const BACKOFF = [250, 1000, 2000, 5000, 10000] as const;
const ASSISTANT_STREAM_LIMIT = 600_000;
const ASSISTANT_FRAME_LIMIT = 64_000;
const ASSISTANT_EVENT_NAMES = new Set([
  'disclosure',
  'text_delta',
  'proposal',
  'completed',
  'error',
]);

const OFFLINE = () =>
  new CallError(
    'OFFLINE',
    'Clara’s server is not answering.',
    'Check that `clara serve` is still running in the terminal, then try again.',
    0,
  );

interface Body {
  ok?: boolean;
  value?: unknown;
  version?: string;
  changed?: boolean;
  events?: string[];
  warnings?: string[];
  error?: { code?: string; message?: string; hint?: string };
}

function refusal(status: number, body: Body | undefined): CallError {
  const error = body?.error;
  return new CallError(
    error?.code ?? 'INTERNAL',
    error?.message ?? `Clara’s server answered ${status}.`,
    error?.hint ?? 'Try again. If it keeps happening, the terminal running `clara serve` says why.',
    status,
  );
}

export function httpClient(options: HttpOptions): ClaraClient {
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  const later = options.setTimeout ?? ((run, ms) => globalThis.setTimeout(run, ms));
  const cancel =
    options.clearTimeout ??
    ((handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>));
  const backoff = options.backoff ?? BACKOFF;
  const headers = (extra: Record<string, string> = {}): Record<string, string> =>
    options.key === undefined ? extra : { ...extra, [KEY_HEADER]: options.key };

  async function request(path: string, init: RequestInit): Promise<Body> {
    let response: Response;
    try {
      response = await doFetch(`${options.base}${path}`, init);
    } catch {
      throw OFFLINE();
    }
    let body: Body | undefined;
    try {
      body = (await response.json()) as Body;
    } catch {
      body = undefined;
    }
    if (!response.ok || body?.ok !== true) throw refusal(response.status, body);
    return body;
  }

  const attachments = new Map<string, Promise<string>>();

  async function* assistantEvents(
    response: Response,
    itemId: string,
    signal: AbortSignal,
  ): AsyncGenerator<AssistantStreamEvent> {
    const { parseAssistantStreamEvent } = await import('./assistant-wire.js');
    const body = response.body;
    if (
      body === null ||
      !(response.headers.get('content-type') ?? '').toLowerCase().includes('text/event-stream')
    ) {
      await body?.cancel().catch(() => undefined);
      throw new CallError(
        'ASSISTANT_PROTOCOL',
        'Clara did not start the assistant stream.',
        'Try again.',
        response.status,
      );
    }
    const reader = body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const encoder = new TextEncoder();
    let buffer = '';
    let totalBytes = 0;
    let textCharacters = 0;
    let disclosureSeen = false;
    let proposalSeen = false;
    let completedSeen = false;

    const parseFrame = (frame: string): AssistantStreamEvent | undefined => {
      const lines = frame.split(/\r\n|\n|\r/u);
      const name = lines
        .find((line) => line.startsWith('event:'))
        ?.slice(6)
        .trim();
      if (name === undefined || name === '') return undefined;
      if (!ASSISTANT_EVENT_NAMES.has(name)) {
        throw new CallError(
          'ASSISTANT_PROTOCOL',
          'Clara sent an unsupported assistant event.',
          'Reload and try again.',
          response.status,
        );
      }
      const data = lines
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).replace(/^ /u, ''))
        .join('\n');
      let raw: unknown;
      try {
        raw = JSON.parse(data);
      } catch {
        throw new CallError(
          'ASSISTANT_PROTOCOL',
          'Clara sent a malformed assistant event.',
          'Reload and try again.',
          response.status,
        );
      }
      const event = parseAssistantStreamEvent(raw);
      if (event === undefined || event.type !== name) {
        throw new CallError(
          'ASSISTANT_PROTOCOL',
          'Clara sent an invalid assistant event.',
          'Reload and try again.',
          response.status,
        );
      }
      if (completedSeen) {
        throw new CallError(
          'ASSISTANT_PROTOCOL',
          'Clara sent data after assistant completion.',
          'Reload and try again.',
          response.status,
        );
      }
      if (event.type === 'disclosure') {
        if (disclosureSeen || event.disclosure.item_id !== itemId) {
          throw new CallError(
            'ASSISTANT_SCOPE',
            'The assistant context did not match the selected Program item.',
            'Refresh the Program view before asking again.',
            response.status,
          );
        }
        disclosureSeen = true;
      } else if (event.type !== 'error' && !disclosureSeen) {
        throw new CallError(
          'ASSISTANT_PROTOCOL',
          'The assistant stream omitted its context disclosure.',
          'Reload and try again.',
          response.status,
        );
      }
      if (event.type === 'text_delta') {
        textCharacters += event.delta.length;
        if (textCharacters > 24_000) {
          throw new CallError(
            'ASSISTANT_OUTPUT_LIMIT',
            'The assistant reply exceeded the display limit.',
            'Ask a shorter question.',
            response.status,
          );
        }
      } else if (event.type === 'proposal') {
        if (proposalSeen || event.proposal.item_id !== itemId) {
          throw new CallError(
            'ASSISTANT_SCOPE',
            'The proposal does not match the selected Program item.',
            'Refresh and ask again.',
            response.status,
          );
        }
        proposalSeen = true;
      } else if (event.type === 'completed') {
        if (!disclosureSeen) {
          throw new CallError(
            'ASSISTANT_PROTOCOL',
            'The assistant stream omitted its context disclosure.',
            'Reload and try again.',
            response.status,
          );
        }
        completedSeen = true;
      }
      return event;
    };

    try {
      for (;;) {
        if (signal.aborted) {
          throw new CallError(
            'ASSISTANT_CANCELLED',
            'The assistant request was cancelled.',
            'You can ask again.',
            0,
          );
        }
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > ASSISTANT_STREAM_LIMIT) {
          throw new CallError(
            'ASSISTANT_OUTPUT_LIMIT',
            'The assistant stream exceeded the display limit.',
            'Ask a shorter question.',
            response.status,
          );
        }
        buffer += decoder.decode(value, { stream: true });
        for (;;) {
          const match = /\r\n\r\n|\n\n|\r\r/u.exec(buffer);
          if (match === null) break;
          const frame = buffer.slice(0, match.index);
          buffer = buffer.slice(match.index + match[0].length);
          if (encoder.encode(frame).byteLength > ASSISTANT_FRAME_LIMIT) {
            throw new CallError(
              'ASSISTANT_OUTPUT_LIMIT',
              'An assistant event exceeded the display limit.',
              'Ask a shorter question.',
              response.status,
            );
          }
          const event = parseFrame(frame);
          if (event !== undefined) {
            if (event.type === 'error') {
              yield event;
              return;
            }
            yield event;
          }
        }
        if (encoder.encode(buffer).byteLength > ASSISTANT_FRAME_LIMIT) {
          throw new CallError(
            'ASSISTANT_OUTPUT_LIMIT',
            'An assistant event exceeded the display limit.',
            'Ask a shorter question.',
            response.status,
          );
        }
      }
      buffer += decoder.decode();
      if (buffer.trim() !== '') {
        const event = parseFrame(buffer);
        if (event !== undefined) {
          if (event.type === 'error') {
            yield event;
            return;
          }
          yield event;
        }
      }
      if (!completedSeen) {
        throw new CallError(
          'ASSISTANT_INCOMPLETE',
          'The assistant stream ended before completion.',
          'No proposal was saved. Ask again when the provider is available.',
          response.status,
        );
      }
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  }

  async function fetchAttachment(path: string): Promise<string> {
    let response: Response;
    try {
      response = await doFetch(`${options.base}api/${path}`, { headers: headers() });
    } catch {
      throw OFFLINE();
    }
    if (!response.ok) {
      let body: Body | undefined;
      try {
        body = (await response.json()) as Body;
      } catch {
        body = undefined;
      }
      throw refusal(response.status, body);
    }
    return URL.createObjectURL(await response.blob());
  }

  return {
    async session() {
      const body = await request('api/session', { headers: headers(), cache: 'no-store' });
      return body.value as Session;
    },

    attachment(path: string) {
      // An attachment never changes once saved (a new one gets a new name), so each is fetched
      // once per page. It is fetched rather than given to <img> as an address, because the key
      // goes in a header and an image cannot send one; the bytes come back as a blob: address.
      let url = attachments.get(path);
      if (url === undefined) {
        url = fetchAttachment(path);
        attachments.set(path, url);
        url.catch(() => attachments.delete(path));
      }
      return url;
    },

    async home() {
      const body = await request('api/home', { headers: headers(), cache: 'no-store' });
      return body.value as Home;
    },

    async projects() {
      const body = await request('api/projects', { headers: headers(), cache: 'no-store' });
      return body.value as ProjectCard[];
    },

    async openProject(board: string) {
      const body = await request('api/projects/open', {
        method: 'POST',
        headers: headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ board }),
        cache: 'no-store',
      });
      return body.value as { link: string };
    },

    async assistantStatus(
      signal?: AbortSignal,
      provider?: import('../../library/assistant/types.js').AssistantProviderId,
    ): Promise<AssistantStatus> {
      const { parseAssistantStatus } = await import('./assistant-wire.js');
      const body = await request(
        `api/assistant/status${provider === undefined ? '' : `?provider=${provider}`}`,
        {
          headers: headers(),
          cache: 'no-store',
          signal,
        },
      );
      const parsed = parseAssistantStatus(body.value);
      if (parsed === undefined)
        throw new CallError(
          'ASSISTANT_PROTOCOL',
          'Clara returned an invalid assistant status.',
          'Reload and try again.',
          502,
        );
      return parsed;
    },

    async saveAssistantPreference(
      model: string,
      expectedTag: string | null,
      provider: import('../../library/assistant/types.js').AssistantProviderId = 'opencodex',
    ): Promise<AssistantStatus> {
      const { parseAssistantStatus } = await import('./assistant-wire.js');
      const body = await request('api/assistant/preference', {
        method: 'POST',
        headers: headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ provider, model, expected_tag: expectedTag }),
        cache: 'no-store',
      });
      const parsed = parseAssistantStatus(body.value);
      if (parsed === undefined)
        throw new CallError(
          'ASSISTANT_PROTOCOL',
          'Clara returned an invalid assistant status.',
          'Reload and try again.',
          502,
        );
      return parsed;
    },

    async *assistantProgram(
      input: {
        item_id: string;
        question: string;
        expected_board_key: string;
        expected_board_version: string;
        expected_portfolio_file_tag: string | null;
        expected_model: string;
        expected_preference_tag: string | null;
        acknowledged: true;
      },
      signal: AbortSignal,
    ): AsyncGenerator<AssistantStreamEvent> {
      let response: Response;
      try {
        response = await doFetch(`${options.base}api/assistant/program`, {
          method: 'POST',
          headers: headers({ 'Content-Type': 'application/json', Accept: 'text/event-stream' }),
          body: JSON.stringify(input),
          cache: 'no-store',
          signal,
        });
      } catch {
        if (signal.aborted)
          throw new CallError(
            'ASSISTANT_CANCELLED',
            'The assistant request was cancelled.',
            'You can ask again.',
            0,
          );
        throw OFFLINE();
      }
      if (!response.ok) {
        let body: Body | undefined;
        try {
          body = (await response.json()) as Body;
        } catch {
          body = undefined;
        }
        throw refusal(response.status, body);
      }
      yield* assistantEvents(response, input.item_id, signal);
    },

    async call<T>(name: string, input: Record<string, unknown> = {}): Promise<Answer<T>> {
      const body = await request(`api/ops/${encodeURIComponent(name)}`, {
        method: 'POST',
        headers: headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(input),
        cache: 'no-store',
      });
      return {
        value: body.value as T,
        version: body.version ?? '',
        changed: body.changed ?? false,
        events: body.events ?? [],
        warnings: body.warnings ?? [],
      };
    },

    follow(follower: Follower): Following {
      let closed = false;
      let tries = 0;
      let timer: unknown;
      let controller: AbortController | undefined;

      const retry = () => {
        if (closed) return;
        follower.connection('offline');
        const wait = backoff[Math.min(tries, backoff.length - 1)] ?? 1000;
        tries++;
        timer = later(open, wait);
      };

      async function open(): Promise<void> {
        if (closed) return;
        controller = new AbortController();
        const mine = controller;
        let response: Response;
        try {
          response = await doFetch(`${options.base}api/events`, {
            headers: headers({ Accept: 'text/event-stream' }),
            signal: mine.signal,
            cache: 'no-store',
          });
        } catch {
          if (!mine.signal.aborted) retry();
          return;
        }
        if (response.status === 401 || response.status === 403) {
          // Trying again cannot help: the key is not this server's.
          follower.connection('locked');
          return;
        }
        if (!response.ok || response.body === null) {
          retry();
          return;
        }
        /** The server ended this stream on purpose and asked for another (D-139). */
        let again = false;
        const parser = sseParser((event, data) => {
          if (event === 'again') {
            again = true;
            return;
          }
          let parsed: unknown;
          try {
            parsed = JSON.parse(data);
          } catch {
            return;
          }
          if (event === 'board') {
            tries = 0;
            follower.board(parsed as BoardValue);
            follower.connection('live');
          } else if (event === 'patch') follower.patch(parsed as Patch);
          else if (event === 'problem') follower.problem(parsed as BoardProblem);
        });
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            parser.push(value);
          }
        } catch {
          // The stream broke; the reconnect below starts again from a whole board.
        }
        if (mine.signal.aborted) return;
        if (again) {
          tries = 0;
          timer = later(open, 0);
        } else retry();
      }

      follower.connection('connecting');
      void open();
      return {
        reconnect() {
          if (closed) return;
          controller?.abort();
          cancel(timer);
          follower.connection('connecting');
          void open();
        },
        close() {
          closed = true;
          cancel(timer);
          controller?.abort();
        },
      };
    },
  };
}
