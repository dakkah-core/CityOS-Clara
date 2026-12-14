/**
 * Starts Clara's local server: the board in a browser on this machine, for the person who
 * runs `clara serve`. It listens on 127.0.0.1 only, and answers only a page holding the key
 * it was started with, which the link it prints carries (D15).
 */
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createAdaptorServer } from '@hono/node-server';
import type { Session } from '../library/ops/engine.js';
import { type AppOptions, createApp } from './app.js';
import type { Assets } from './assets.js';
import { type LiveBoard, liveBoard } from './live.js';
import type { ProgramAssistantService } from './assistant/service.js';

export { type AppOptions, type Caller, createApp, type LocalGuard } from './app.js';
export { findWebBuild, loadAssets } from './assets.js';
export { KEY_HEADER } from './http.js';
export { liveBoard } from './live.js';

/** "CLARA" on a phone's keypad. */
export const DEFAULT_PORT = 25272;

/** How many ports after the default are tried when it is taken, unless one was asked for. */
const PORTS_TO_TRY = 10;

export interface StartOptions {
  session: Session;
  /** The person the board acts as. */
  actor: string;
  /** The port asked for. Without it, the default or one of the few after it. */
  port?: number;
  /** The built web app; without it, the API alone. */
  assets?: Assets;
  /** The key a browser must hold. A new random one by default. */
  key?: string;
  /** Set by `clara demo`: the page says, on every screen, that what it shows is a simulation. */
  simulation?: string;
  /** Approves in place of the plain operation, landing the work (AppOptions.approve). */
  approve?: AppOptions['approve'];
  /** Opens a chat in a terminal in place of the plain operation (AppOptions.openChat). */
  openChat?: AppOptions['openChat'];
  /** Syncs the repository in place of the plain operation (AppOptions.pull). */
  pull?: AppOptions['pull'];
  /** In workspace mode, every project of the workspace (AppOptions.home). */
  home?: AppOptions['home'];
  /** Every Clara project on this machine, and opening one (AppOptions.projects). */
  projects?: AppOptions['projects'];
  /** The board's folder on this machine (AppOptions.folder). */
  folder?: string;
  /** Optional model assistant, mounted only with the local server's guards. */
  assistant?: ProgramAssistantService;
  onBug?(error: unknown): void;
}

export interface RunningServer {
  /** Where the board is, such as http://127.0.0.1:25272/. */
  url: string;
  /** The board, with the key after `#`, where a browser keeps it from every server. */
  link: string;
  port: number;
  live: LiveBoard;
  /** Ends every connection and stops listening. */
  close(): Promise<void>;
}

const HOST = '127.0.0.1';

export async function startServer(options: StartOptions): Promise<RunningServer> {
  const key = options.key ?? randomBytes(32).toString('base64url');
  const caller = { session: options.session, actor: options.actor };
  const live = liveBoard({ ...caller, onBug: options.onBug });
  let port = 0;
  const app = createApp({
    caller: () => caller,
    live: () => live,
    local: { key, port: () => port },
    ...(options.assets === undefined ? {} : { assets: options.assets }),
    ...(options.simulation === undefined ? {} : { simulation: options.simulation }),
    ...(options.approve === undefined ? {} : { approve: options.approve }),
    ...(options.openChat === undefined ? {} : { openChat: options.openChat }),
    ...(options.pull === undefined ? {} : { pull: options.pull }),
    ...(options.home === undefined ? {} : { home: options.home }),
    ...(options.projects === undefined ? {} : { projects: options.projects }),
    ...(options.folder === undefined ? {} : { folder: options.folder }),
    ...(options.assistant === undefined ? {} : { assistant: options.assistant }),
    ...(options.onBug === undefined ? {} : { onBug: options.onBug }),
  });
  const server = createAdaptorServer({ fetch: app.fetch });
  const first = options.port ?? DEFAULT_PORT;
  const last = options.port === undefined ? first + PORTS_TO_TRY - 1 : first;
  for (let candidate = first; ; candidate++) {
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(candidate, HOST, () => {
          server.off('error', reject);
          resolve();
        });
      });
      break;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'EADDRINUSE' || candidate >= last) throw error;
    }
  }
  port = (server.address() as AddressInfo).port;
  const url = `http://${HOST}:${port}/`;
  return {
    url,
    link: `${url}#key=${key}`,
    port,
    live,
    close() {
      live.close();
      return new Promise((resolve) => {
        server.close(() => resolve());
        if ('closeAllConnections' in server) server.closeAllConnections();
      });
    },
  };
}
