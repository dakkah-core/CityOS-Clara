/**
 * Calls Clara's HTTP app in-process the way the board's own page would, with a key and from
 * its own origin, and reads its Server-Sent Events. Each test can then take away one thing the
 * page would send and see the server refuse.
 */
import type { Hono } from 'hono';
import { type AppOptions, createApp } from '../../server/app.js';
import type { Assets } from '../../server/assets.js';
import { KEY_HEADER } from '../../server/http.js';
import { type LiveBoard, liveBoard } from '../../server/live.js';
import { PERSON, type TestBoard } from './board.js';

export const PORT = 4545;
export const KEY = 'test-key-0123456789';
export const HOST = `127.0.0.1:${PORT}`;
export const ORIGIN = `http://${HOST}`;

export interface TestServer {
  app: Hono;
  live: LiveBoard;
  bugs: unknown[];
  /** A request as the page sends it. `headers` replace its own; `null` drops one. */
  request(path: string, init?: PageRequest): Promise<Response>;
  /** Calls an operation as the page does and returns the parsed answer. */
  op(name: string, input?: unknown): Promise<{ status: number; body: ApiAnswer }>;
}

export interface PageRequest {
  method?: string;
  /** A stream is sent as it arrives, with no stated length. */
  body?: string | ReadableStream<Uint8Array>;
  headers?: Record<string, string | null>;
}

export interface ApiAnswer {
  ok: boolean;
  value?: unknown;
  version?: string;
  changed?: boolean;
  events?: string[];
  warnings?: string[];
  error?: { code: string; message: string; hint: string; details?: unknown };
}

export function testServer(
  board: Pick<TestBoard, 'session'>,
  options: {
    actor?: string;
    assets?: Assets;
    simulation?: string;
    approve?: AppOptions['approve'];
    openChat?: AppOptions['openChat'];
    pull?: AppOptions['pull'];
    home?: AppOptions['home'];
    projects?: AppOptions['projects'];
  assistant?: AppOptions['assistant'];
  /** `false` builds an unguarded embedding, which must not mount local provider routes. */
  local?: AppOptions['local'] | false;
  } = {},
): TestServer {
  const bugs: unknown[] = [];
  const caller = { session: board.session, actor: options.actor ?? PERSON };
  const live = liveBoard({ ...caller, heartbeatMs: 60_000 });
  const app = createApp({
    caller: () => caller,
    live: () => live,
    ...(options.local === false
      ? {}
      : { local: options.local ?? { key: KEY, port: () => PORT } }),
    onBug: (error) => bugs.push(error),
    ...(options.assets === undefined ? {} : { assets: options.assets }),
    ...(options.simulation === undefined ? {} : { simulation: options.simulation }),
    ...(options.approve === undefined ? {} : { approve: options.approve }),
    ...(options.openChat === undefined ? {} : { openChat: options.openChat }),
    ...(options.pull === undefined ? {} : { pull: options.pull }),
    ...(options.home === undefined ? {} : { home: options.home }),
    ...(options.projects === undefined ? {} : { projects: options.projects }),
    ...(options.assistant === undefined ? {} : { assistant: options.assistant }),
  });
  const request: TestServer['request'] = async (path, init = {}) => {
    const method = init.method ?? 'GET';
    const own: Record<string, string> = {
      host: HOST,
      [KEY_HEADER]: KEY,
      ...(method === 'GET' || method === 'HEAD'
        ? {}
        : { origin: ORIGIN, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' }),
    };
    const headers = new Headers();
    for (const [name, value] of Object.entries({ ...own, ...init.headers })) {
      if (value !== null) headers.set(name, value);
    }
    return app.request(`http://${HOST}${path}`, {
      method,
      headers,
      ...(init.body === undefined ? {} : { body: init.body }),
      ...(typeof init.body === 'object' ? { duplex: 'half' } : {}),
    } as RequestInit);
  };
  return {
    app,
    live,
    bugs,
    request,
    async op(name, input = {}) {
      const response = await request(`/api/ops/${name}`, {
        method: 'POST',
        body: JSON.stringify(input),
      });
      return { status: response.status, body: (await response.json()) as ApiAnswer };
    },
  };
}

export interface ServerEvent {
  event: string;
  data: unknown;
}

/** Reads Server-Sent Events from a response, one at a time, skipping comments. */
export function eventReader(response: Response): {
  next(timeoutMs?: number): Promise<ServerEvent>;
  cancel(): Promise<void>;
} {
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const queued: ServerEvent[] = [];
  const take = (): void => {
    for (let end = buffer.indexOf('\n\n'); end !== -1; end = buffer.indexOf('\n\n')) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      let event = 'message';
      const data: string[] = [];
      for (const line of block.split('\n')) {
        if (line.startsWith('event: ')) event = line.slice(7);
        else if (line.startsWith('data: ')) data.push(line.slice(6));
      }
      if (data.length > 0) queued.push({ event, data: JSON.parse(data.join('\n')) });
    }
  };
  return {
    async next(timeoutMs = 2000) {
      const deadline = Date.now() + timeoutMs;
      while (queued.length === 0) {
        const left = deadline - Date.now();
        if (left <= 0) throw new Error('No event arrived in time.');
        let timer: ReturnType<typeof setTimeout> | undefined;
        const chunk = await Promise.race([
          reader.read(),
          new Promise<'late'>((resolve) => {
            timer = setTimeout(() => resolve('late'), left);
          }),
        ]);
        clearTimeout(timer);
        if (chunk === 'late') continue;
        if (chunk.done) throw new Error('The stream ended.');
        buffer += decoder.decode(chunk.value, { stream: true });
        take();
      }
      return queued.shift() as ServerEvent;
    },
    cancel: () => reader.cancel(),
  };
}
