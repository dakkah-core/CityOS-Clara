/**
 * `clara serve`: the board in a browser, from this machine only. Loaded only by this command,
 * since it brings the HTTP server with it.
 *
 * The server acts for the person who starts it, so its page may do what only a person may,
 * such as planning a sprint (D2). An agent may start one only to open it in the person's
 * browser, and then it acts for the person at this machine, and the link with the key goes to
 * the browser alone, never to the agent's output (D-156). Nothing it serves can grant trust
 * to a board's commands: that is `clara trust`, at a terminal (D8).
 * It prints a link that carries a fresh key; the page that opens it keeps the key and sends
 * it with every request, and every other request to the board, from another user or program
 * on this machine, is refused (docs/SECURITY-MODEL.md). `--open` hands the system's browser a
 * file only this user can read, which sends it on to the link, since a program's arguments
 * can be listed by other users and the link must not be.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { landingApprover } from '../library/conductor/approve.js';
import { watchPullRequests } from '../library/conductor/pr-watch.js';
import { terminalOpener } from '../library/conductor/terminal.js';
import type { Env } from '../library/env.js';
import { fail } from '../library/errors.js';
import { isAgentActor } from '../library/model/ids.js';
import { claraHome } from '../library/node/home.js';
import { brainPull } from '../library/ops/brain.js';
import { execute } from '../library/ops/engine.js';
import type { AppOptions } from '../server/app.js';
import { openAIFromEnv, openCodexFromEnv } from '../server/assistant/open-codex.js';
import { ProgramAssistantService } from '../server/assistant/service.js';
import { findWebBuild, loadAssets, type RunningServer, startServer } from '../server/index.js';
import { markProject } from './cache.js';
import { type Context, contextIn } from './run.js';
import { boardSyncer } from './sync.js';
import { boardCheckout } from './where.js';

const PORT_LIMIT = 65_535;

/** How long the file `--open` writes is kept: long enough for a browser to start cold. */
export const OPENER_TTL_MS = 60_000;

const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/**
 * A page that sends a browser on to `link`, in a folder only this user can open, for handing
 * to the system's browser in place of the link itself. Another user can list the arguments a
 * program was started with, but cannot read this file.
 */
export function writeOpener(
  link: string,
  dir: string = tmpdir(),
): { path: string; remove(): void } {
  const folder = mkdtempSync(join(dir, 'clara-open-'));
  const path = join(folder, 'open.html');
  const href = escapeHtml(link);
  writeFileSync(
    path,
    [
      '<!doctype html>',
      '<meta charset="utf-8">',
      '<meta name="referrer" content="no-referrer">',
      `<meta http-equiv="refresh" content="0; url=${href}">`,
      '<title>Opening the board</title>',
      `<p>Opening the board. If nothing happens, <a href="${href}">open it here</a>.</p>`,
      '',
    ].join('\n'),
    { mode: 0o600 },
  );
  return { path, remove: () => rmSync(folder, { recursive: true, force: true }) };
}

/** Opens a link in the system's browser, without waiting for it or tying it to the terminal. */
export function openInBrowser(url: string): Promise<void> {
  const [command, args] =
    process.platform === 'darwin'
      ? ['open', [url]]
      : process.platform === 'win32'
        ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
        : ['xdg-open', [url]];
  return new Promise((resolve, reject) => {
    const child = spawn(command, args as string[], { stdio: 'ignore', detached: true });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

export async function runServe(context: Context, input: Record<string, unknown>): Promise<number> {
  const asker = await context.actor();
  // An agent may put the board in front of the person, never hold the key that acts as them.
  const forAgent = isAgentActor(asker);
  if (forAgent && input.open !== true) {
    throw fail(
      'PERSON_ONLY',
      `${asker} is an agent, and the link \`clara serve\` prints acts for the person who starts it.`,
      'Open the board in the person’s browser with `clara serve --open`: the link goes to the browser alone.',
    );
  }
  const actor = forAgent ? await context.person() : asker;
  const port = input.port as number | undefined;
  if (port !== undefined && (!Number.isInteger(port) || port < 0 || port > PORT_LIMIT)) {
    throw fail(
      'INVALID_INPUT',
      `--port ${port} is not a port.`,
      `Use a number from 1 to ${PORT_LIMIT}, or 0 for any free port.`,
    );
  }
  const until = context.io.until;
  if (until === undefined) {
    throw fail(
      'INVALID_INPUT',
      '`clara serve` runs until it is stopped, and nothing here can stop it.',
      'Run it in a terminal, and press Ctrl-C to stop it.',
    );
  }
  const running = new Map<string, Promise<ServedBoard>>();
  const projects = projectsOf(context, actor, running);
  const here = await serveBoard(context, actor, port, projects);
  running.set(realBoard(context.place.dir), Promise.resolve(here));
  const stopAll = async () => {
    // A project that failed to open has nothing to stop.
    const served = await Promise.allSettled(running.values());
    for (const each of served) if (each.status === 'fulfilled') await each.value.stop();
  };
  let opener: ReturnType<typeof writeOpener> | undefined;
  try {
    if (forAgent) {
      // The address alone: without the key in the link, it opens nothing.
      if (context.globals.json) {
        context.json({ url: here.server.url, port: here.server.port, actor, opened: true });
      } else if (context.globals.quiet) {
        context.out([here.server.url]);
      } else {
        context.out([
          `Serving the board at ${here.server.url} for ${actor}, the person at this machine.`,
          'It opens in their browser. The link with the key goes there alone, so it is not shown here.',
          'It runs until this command is stopped.',
        ]);
      }
    } else if (context.globals.json) {
      context.json({ url: here.server.url, link: here.server.link, port: here.server.port, actor });
    } else if (context.globals.quiet) {
      context.out([here.server.link]);
    } else {
      context.out([
        `Serving the board at ${here.server.url} as ${actor}.`,
        'Open it with this link, which carries the key to the board. Keep it to yourself:',
        '',
        `  ${here.server.link}`,
        '',
        'Press Ctrl-C to stop.',
      ]);
    }
    if (input.open === true) {
      // `clara projects --open` lands on the list of projects; the page checks the name.
      opener = writeOpener(
        input.to === 'projects' ? `${here.server.link}&to=projects` : here.server.link,
      );
      const timer = setTimeout(() => opener?.remove(), OPENER_TTL_MS);
      timer.unref();
      const browse = context.io.browse ?? openInBrowser;
      const opened = await browse(opener.path).then(
        () => true,
        (error: Error) => {
          context.warn(
            forAgent
              ? `No browser opened (${error.message}), so the board is closed again. A person opens it with \`clara serve\`.`
              : `No browser opened (${error.message}). Open the link above yourself.`,
          );
          return false;
        },
      );
      // Nobody else has the link, so a server no browser reached serves no one.
      if (forAgent && !opened) return 1;
    }
    await until();
  } finally {
    opener?.remove();
    await stopAll();
  }
  return 0;
}

interface ServedBoard {
  server: RunningServer;
  stop(): Promise<void>;
}

const realBoard = (dir: string): string => {
  try {
    return realpathSync.native(dir);
  } catch {
    return dir;
  }
};

/**
 * Serves the board of `context` as `actor`: the server, with what lands work, opens chats and
 * pulls, and the watch on its pull requests. Stopping it stops both.
 */
async function serveBoard(
  context: Context,
  actor: string,
  port: number | undefined,
  projects: AppOptions['projects'],
): Promise<ServedBoard> {
  // A board served is a board used: it is on the list of projects from now, not once it stops.
  markProject(context.io.env, context.place.dir);
  const session = context.session();
  const checkout = boardCheckout(context.place);
  const build = findWebBuild();
  if (build === undefined) {
    context.warn(
      'The web app is not built here, so the page says so; the API works. Build it with `npm run build`.',
    );
  }
  const server = await startServer({
    session,
    actor,
    ...(port === undefined ? {} : { port }),
    ...(build === undefined ? {} : { assets: loadAssets(build) }),
    // Approving in the review room lands the work here, as `clara approve` does (D-115).
    approve: landingApprover({
      root: context.place.root,
      home: claraHome(context.io.env),
      env: context.io.env,
      ...(context.io.gh !== undefined && { gh: context.io.gh() }),
    }),
    // The board's Start button opens the chat in a terminal here, on macOS (D-159).
    ...(context.io.self !== undefined && {
      openChat: terminalOpener({
        root: context.place.root,
        self: context.io.self(),
        ...(context.io.env.CLARA_HOME !== undefined && { home: context.io.env.CLARA_HOME }),
        ...(context.io.env.TERM_PROGRAM !== undefined && { terminal: context.io.env.TERM_PROGRAM }),
      }),
    }),
    // The brain's Sync pulls the team's changes, fast-forward only, as `clara sync` does, then
    // commits and pushes the board's (D-165). A board in no repository has nothing to sync,
    // and the plain operation says so.
    ...(checkout !== undefined && {
      pull: async (caller: { session: typeof session; actor: string }, input: unknown) => {
        const checked = await execute(brainPull, caller.session, caller.actor, input);
        return { ...checked, value: boardSyncer(checkout.root, checkout.board)() };
      },
    }),
    ...(await workspaceHomeOf(context, actor, session.env)),
    ...(projects !== undefined && { projects }),
    folder: context.place.dir,
    assistant: new ProgramAssistantService(
      [openCodexFromEnv(context.io.env), openAIFromEnv(context.io.env)],
      claraHome(context.io.env),
    ),
    onBug: (error) =>
      context.io.stderr(
        `clara serve hit a bug, and carried on: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
      ),
  });
  // While it serves, it asks GitHub about the tickets' pull requests, and a merged one approves
  // its ticket (D-162). A machine without gh simply learns nothing.
  const prs = watchPullRequests({
    root: context.place.root,
    session,
    actor,
    env: context.io.env,
    ...(context.io.gh !== undefined && { gh: context.io.gh() }),
    onError: (error) =>
      context.io.stderr(
        `clara serve could not check the pull requests, and carries on: ${error instanceof Error ? error.message : String(error)}\n`,
      ),
  });
  return {
    server,
    async stop() {
      prs.stop();
      await server.close();
    },
  };
}

/**
 * Every Clara project on this machine for the page's Projects view, and opening one (D-166).
 * Only a board in that list opens, matched exactly, and it is served by this same process on a
 * port of its own, for the same person, with a key of its own, until `clara serve` stops.
 */
function projectsOf(
  context: Context,
  actor: string,
  running: Map<string, Promise<ServedBoard>>,
): AppOptions['projects'] {
  const env = context.io.env;
  const projects: NonNullable<AppOptions['projects']> = {
    async list() {
      const { projectCards } = await import('./projects.js');
      const here = realBoard(context.place.dir);
      const cards = await projectCards(env, actor, context.session().env);
      return cards.map((card) => ({ ...card, here: card.board === here }));
    },
    async open(_caller, board) {
      const { knownBoards } = await import('./projects.js');
      const known = knownBoards(env).find((each) => each.board === board);
      if (known === undefined) {
        throw fail(
          'NOT_FOUND',
          'That is not a Clara project this machine knows.',
          'Open it from the list of projects, or run `clara serve` in its folder.',
        );
      }
      let served = running.get(known.board);
      if (served === undefined) {
        const other = contextIn(context, known.root);
        served = serveBoard(other, actor, 0, projects).finally(() => other.finish());
        running.set(known.board, served);
        served.catch(() => running.delete(known.board));
      }
      return { link: (await served).server.link };
    },
  };
  return projects;
}

/** In workspace mode, the home of every project, read afresh for each request (D13, 2). */
async function workspaceHomeOf(
  context: Context,
  actor: string,
  env: Env,
): Promise<{ home?: { name: string; read(): Promise<unknown> } }> {
  const link = context.place.workspace;
  if (link === undefined) return {};
  const { workspaceHome } = await import('./workspace.js');
  return {
    home: {
      name: link.workspace.name,
      read: () => workspaceHome(link.workspace, actor, env, link.project),
    },
  };
}
