import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { fail } from '../../library/errors.js';
import { programSave } from '../../library/ops/program.js';
import { operationsFor } from '../../library/ops/registry.js';
import { ticketCreate, ticketGetMany } from '../../library/ops/tickets.js';
import { VERSION } from '../../library/version.js';
import { createApp } from '../../server/app.js';
import { AGENT, PERSON, testBoard } from '../helpers/board.js';
import { eventReader, testServer } from '../helpers/server.js';

describe('the HTTP API', () => {
  it('answers every operation with the REST door at POST /api/ops/<name>', async () => {
    const server = testServer(testBoard());
    for (const operation of operationsFor('rest')) {
      const { status, body } = await server.op(operation.name, {});
      expect([200, 400, 404, 409], operation.name).toContain(status);
      if (body.ok) continue;
      expect(body.error?.code, operation.name).toMatch(/^[A-Z_]+$/);
      expect(body.error?.code, operation.name).not.toBe('NO_OPERATION');
      expect(body.error?.hint, operation.name).toBeTruthy();
    }
    expect(server.bugs).toEqual([]);
  });

  it('acts as the person who started the server', async () => {
    const board = testBoard();
    const server = testServer(board);
    const { status, body } = await server.op('ticket.create', { title: 'Send sign-in links' });
    expect(status).toBe(200);
    expect(body).toMatchObject({ ok: true, changed: true, warnings: [] });
    const [event] = await board.events();
    expect(event).toMatchObject({ kind: 'created', actor: PERSON });
    const session = await (await server.request('/api/session')).json();
    expect(session).toEqual({ ok: true, value: { actor: PERSON, version: VERSION } });
  });

  it('projects linked tickets over REST as the person without writing either file', async () => {
    const board = testBoard();
    const ticketId = await board.create('REST canonical ticket');
    await board.run(programSave, PERSON, {
      program: {
        version: 1,
        items: [
          {
            id: 'rest-linked-item',
            title: 'Old snapshot',
            kind: 'workstream',
            ticket_id: ticketId,
            child_inventory: 'unknown',
          },
        ],
        sources: [],
        relationships: [],
      },
    });
    const before = board.storage.snapshot();
    const server = testServer(board);
    const { status, body } = await server.op('program.project', {});
    expect(status).toBe(200);
    expect(body).toMatchObject({
      ok: true,
      value: {
        board_key: 'GEN',
        items: [
          {
            item_id: 'rest-linked-item',
            state: 'resolved_live',
            ticket: { id: ticketId, title: 'REST canonical ticket' },
          },
        ],
      },
    });
    expect(board.storage.snapshot()).toEqual(before);

    const agent = testServer(board, { actor: AGENT });
    const refused = await agent.op('program.project', {});
    expect(refused.status).toBe(403);
    expect(refused.body.error?.code).toBe('PERSON_ONLY');
    expect(server.bugs).toEqual([]);
    expect(agent.bugs).toEqual([]);
  });

  it('serves bounded ticket.get_many over REST to a person only and keeps MCP closed', async () => {
    const board = testBoard();
    const first = await board.create('First batch ticket');
    const second = await board.create('Second batch ticket');
    const before = board.storage.snapshot();
    const server = testServer(board);

    const result = await server.op('ticket.get_many', { ticket_ids: [second, first] });

    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({
      ok: true,
      value: {
        entries: [
          { ticket_id: second, value: { ticket: { id: second } } },
          { ticket_id: first, value: { ticket: { id: first } } },
        ],
        ticket_source_receipt: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
      },
      changed: false,
    });
    expect(board.storage.snapshot()).toEqual(before);
    expect(operationsFor('mcp')).not.toContain(ticketGetMany);

    const agent = testServer(board, { actor: AGENT });
    const refused = await agent.op('ticket.get_many', { ticket_ids: [first] });
    expect(refused.status).toBe(403);
    expect(refused.body.error?.code).toBe('PERSON_ONLY');
    expect(board.storage.snapshot()).toEqual(before);
    expect(server.bugs).toEqual([]);
    expect(agent.bugs).toEqual([]);
  });

  it('shows bounded Program metadata for a ticket over REST without broad portfolio reads or writes', async () => {
    const board = testBoard();
    const ticketId = await board.create('Program links REST target', {
      status: 'todo',
      assignee: 'ada',
    });
    await board.run(programSave, PERSON, {
      program: {
        version: 1,
        items: [
          {
            id: 'rest-program-link',
            title: 'Recorded Program title',
            kind: 'workstream',
            ticket_id: ticketId,
            status: 'active',
            health: 'watch',
            owner: 'portfolio-owner',
            progress: 62,
            child_inventory: 'complete',
            schedule_state: 'scheduled',
            start_date: '2026-12-01',
          },
          {
            id: 'another-program-link',
            title: 'Another Program view',
            kind: 'task',
            ticket_id: ticketId,
          },
          { id: 'unrelated', title: 'Unrelated record', kind: 'task' },
        ],
        sources: [],
        relationships: [],
      },
    });
    const before = board.storage.snapshot();
    const server = testServer(board);

    const { status, body } = await server.op('program.links_for_ticket', { id: ticketId });

    expect(status).toBe(200);
    expect(body).toMatchObject({
      ok: true,
      value: {
        ticket_id: ticketId,
        exists: true,
        board_key: 'GEN',
        board_identity_state: 'unbound',
        total_matches: 2,
        returned: 2,
        omitted: 0,
        items: [
          {
            item_id: 'rest-program-link',
            program: {
              title: 'Recorded Program title',
              status_recorded: 'active',
              health_recorded: 'watch',
              owner_recorded: 'portfolio-owner',
              progress: { value: 62, reason: 'known' },
              schedule: { state: 'scheduled', start_date: '2026-12-01' },
            },
            snapshot_diff: ['title', 'status', 'owner'],
          },
          { item_id: 'another-program-link' },
        ],
      },
    });
    expect(JSON.stringify(body)).not.toContain('Unrelated record');
    expect(board.storage.snapshot()).toEqual(before);

    const batch = await server.op('program.links_for_tickets', { ticket_ids: [ticketId] });
    expect(batch.status).toBe(200);
    expect(batch.body).toMatchObject({
      ok: true,
      value: {
        entries: [
          {
            ticket_id: ticketId,
            answer: {
              kind: 'value',
              value: {
                items: [{ item_id: 'rest-program-link' }, { item_id: 'another-program-link' }],
              },
            },
          },
        ],
      },
    });
    expect(board.storage.snapshot()).toEqual(before);

    const agent = testServer(board, { actor: AGENT });
    const refused = await agent.op('program.links_for_ticket', { id: ticketId });
    expect(refused.status).toBe(403);
    expect(refused.body.error?.code).toBe('PERSON_ONLY');
    const batchRefused = await agent.op('program.links_for_tickets', { ticket_ids: [ticketId] });
    expect(batchRefused.status).toBe(403);
    expect(batchRefused.body.error?.code).toBe('PERSON_ONLY');
    expect(server.bugs).toEqual([]);
    expect(agent.bugs).toEqual([]);
  });

  it('saves and lists a Program view over REST without exposing it to an agent', async () => {
    const board = testBoard();
    const server = testServer(board);
    const before = board.storage.snapshot();
    const saved = await server.op('program.view.save', {
      name: 'rest-view',
      query: 'program.kind:task',
      expected_tag: null,
    });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({
      ok: true,
      value: { view: { name: 'rest-view', query: 'program.kind:task' }, unchanged: false },
    });
    const listed = await server.op('program.view.list', {});
    expect(listed.status).toBe(200);
    expect(listed.body).toMatchObject({
      ok: true,
      value: { views: [{ view: { name: 'rest-view', query: 'program.kind:task' } }] },
    });
    const view = (listed.body as { value: { views: Array<{ tag: string }> } }).value.views[0];
    const removed = await server.op('program.view.delete', {
      name: 'rest-view',
      expected_tag: view?.tag,
    });
    expect(removed.status).toBe(200);
    expect(removed.body).toMatchObject({ ok: true, value: { deleted: true } });
    expect(await board.storage.read('program/portfolio.json')).toBeNull();
    expect(before['program/views/rest-view.json']).toBeUndefined();
    expect(before['program/portfolio.json']).toBeUndefined();

    const agent = testServer(board, { actor: AGENT });
    for (const [name, input] of [
      ['program.view.list', {}],
      ['program.view.save', { name: 'agent', query: '' }],
      ['program.view.delete', { name: 'rest-view' }],
    ] as const) {
      const refused = await agent.op(name, input);
      expect(refused.status, name).toBe(403);
      expect(refused.body.error?.code, name).toBe('PERSON_ONLY');
    }
    expect(server.bugs).toEqual([]);
    expect(agent.bugs).toEqual([]);
  });

  it('says the board is a simulation when `clara demo` serves it', async () => {
    const simulation = 'This is a simulation: scripted agents on a made-up project.';
    const server = testServer(testBoard(), { simulation });
    const session = await (await server.request('/api/session')).json();
    expect(session).toEqual({ ok: true, value: { actor: PERSON, version: VERSION, simulation } });
  });

  it("answers a workspace's home as the person asking, and names the workspace in the session", async () => {
    const asked: string[] = [];
    const home = { workspace: { name: 'boards', dir: '/w/boards' }, projects: [] };
    const server = testServer(testBoard(), {
      home: {
        name: 'boards',
        read: async (caller) => {
          asked.push(caller.actor);
          return home;
        },
      },
    });
    const session = await (await server.request('/api/session')).json();
    expect(session).toEqual({
      ok: true,
      value: { actor: PERSON, version: VERSION, workspace: 'boards' },
    });
    const response = await server.request('/api/home');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, value: home });
    expect(asked).toEqual([PERSON]);
    // Like every API route, it needs the server's key.
    expect((await server.request('/api/home', { headers: { 'x-clara-key': null } })).status).toBe(
      401,
    );
  });

  it('says there is no home on a board in no workspace', async () => {
    const response = await testServer(testBoard()).request('/api/home');
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ ok: false, error: { code: 'NO_BOARD' } });
  });

  it("lists this machine's projects and opens only one it knows (D-166)", async () => {
    const opened: string[] = [];
    const card = { board: '/w/shop/.clara', root: '/w/shop', name: 'Shop front', here: false };
    const server = testServer(testBoard(), {
      projects: {
        list: async (caller) => [{ ...card, asked: caller.actor }],
        open: async (_caller, board) => {
          if (board !== card.board) {
            throw fail(
              'NOT_FOUND',
              'That is not a Clara project this machine knows.',
              'List them.',
            );
          }
          opened.push(board);
          return { link: 'http://127.0.0.1:4100/#key=k' };
        },
      },
    });
    const session = await (await server.request('/api/session')).json();
    expect(session).toEqual({
      ok: true,
      value: { actor: PERSON, version: VERSION, projects: true },
    });
    const listed = await server.request('/api/projects');
    expect(await listed.json()).toEqual({ ok: true, value: [{ ...card, asked: PERSON }] });

    const open = (body: string, headers: Record<string, string | null> = {}) =>
      server.request('/api/projects/open', { method: 'POST', body, headers });
    const good = await open(JSON.stringify({ board: card.board }));
    expect(good.status).toBe(200);
    expect(await good.json()).toEqual({
      ok: true,
      value: { link: 'http://127.0.0.1:4100/#key=k' },
    });
    expect(opened).toEqual([card.board]);

    // A folder it does not know, a missing board, a body that is not JSON: each refused.
    const unknown = await open(JSON.stringify({ board: '/etc' }));
    expect(await unknown.json()).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    const missing = await open(JSON.stringify({ board: '' }));
    expect(await missing.json()).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    expect((await open('{', {})).status).toBe(400);
    const plain = await open(JSON.stringify({ board: card.board }), {
      'content-type': 'text/plain',
    });
    expect(plain.status).toBe(415);
    // Like every API route: the key, and for a change, the page's own origin.
    expect(
      (await open(JSON.stringify({ board: card.board }), { 'x-clara-key': null })).status,
    ).toBe(401);
    const elsewhere = await open(JSON.stringify({ board: card.board }), {
      origin: 'https://evil.example',
      'sec-fetch-site': 'cross-site',
    });
    expect(elsewhere.status).toBe(403);
    expect((await server.request('/api/projects/open')).status).toBe(405);
    expect(opened).toEqual([card.board]);
    expect(server.bugs).toEqual([]);
  });

  it('says a board served alone knows of no other project', async () => {
    const server = testServer(testBoard());
    const listed = await server.request('/api/projects');
    expect(listed.status).toBe(404);
    expect(await listed.json()).toMatchObject({ ok: false, error: { code: 'NOT_AVAILABLE' } });
    const open = await server.request('/api/projects/open', {
      method: 'POST',
      body: JSON.stringify({ board: '/w/shop/.clara' }),
    });
    expect(open.status).toBe(404);
  });

  it('names the events a change recorded, and undoes that change by name', async () => {
    // Regression: a page's undo button took back the person's newest change, not its own.
    const board = testBoard();
    const server = testServer(board);
    const made = await server.op('ticket.create', { title: 'Send sign-in links' });
    const id = (made.body.value as { ticket: { id: string } }).ticket.id;
    const other = await board.create('Store sign-in tokens');
    const moved = await server.op('ticket.move', { id, to: 'in_progress' });
    const commented = await server.op('ticket.comment', { id: other, text: 'Started.' });
    expect(commented.body.ok).toBe(true);
    const [created] = await board.events();
    expect(made.body.events).toEqual([created?.id]);
    const change = moved.body.events?.[0];
    expect(change).toMatch(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/);

    const undone = await server.op('activity.undo', { change });
    expect(undone.body).toMatchObject({ ok: true, value: { op: 'ticket.move', tickets: [id] } });
    expect((await board.ticket(id)).status).toBe('todo');
    const read = await server.op('activity.list', {});
    const kinds = (read.body.value as { events: { kind: string }[] }).events.map((e) => e.kind);
    expect(kinds).toEqual(['undone', 'commented', 'created', 'created']);
  });

  it('carries a refusal’s code, message and hint, with a status to match', async () => {
    const board = testBoard();
    const server = testServer(board);
    const missing = await server.op('ticket.get', { id: 'GEN-404' });
    expect(missing.status).toBe(404);
    expect(missing.body.error).toMatchObject({ code: 'NOT_FOUND', hint: expect.any(String) });
    const invalid = await server.op('ticket.create', { title: '' });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error?.code).toBe('INVALID_INPUT');
    const stale = await server.op('idea.update', { text: 'Mine', base: 'Not what is there' });
    expect(stale.status).toBe(409);
    expect(stale.body.error?.code).toBe('STALE_EDIT');
  });

  it('may do what only a person may, since it acts for one', async () => {
    const board = testBoard();
    const server = testServer(board);
    const { status, body } = await server.op('config.set', { key: 'review.mode', value: 'agent' });
    expect(status).toBe(200);
    expect(body.ok).toBe(true);
    const agent = testServer(board, { actor: AGENT });
    const sprint = await agent.op('sprint.create', { name: 'Mine', goal: 'Agents plan' });
    expect(sprint.status).toBe(200);
    const refused = await agent.op('config.set', { key: 'review.mode', value: 'human' });
    expect(refused.status).toBe(403);
    expect(refused.body.error?.code).toBe('PERSON_ONLY');
  });

  it('refuses an operation it does not offer, and a call that is not a POST', async () => {
    const server = testServer(testBoard());
    for (const name of ['project.init', 'verify.record', 'nothing.here', '..%2f..%2fetc']) {
      const { status, body } = await server.op(name);
      expect(status, name).toBe(404);
      expect(body.error?.code).toBe('NO_OPERATION');
    }
    const get = await server.request('/api/ops/board.get');
    expect(get.status).toBe(405);
  });

  it('reports a bug without its details, and tells whoever runs the server', async () => {
    const board = testBoard();
    const server = testServer(board);
    board.session.storage.read = () => {
      throw new TypeError('the disk caught fire');
    };
    const { status, body } = await server.op('board.get');
    expect(status).toBe(500);
    expect(body.error?.code).toBe('INTERNAL');
    expect(JSON.stringify(body)).not.toContain('fire');
    expect(server.bugs).toHaveLength(1);
  });

  it('says plainly when the web app is not built', async () => {
    const server = testServer(testBoard());
    const response = await server.request('/');
    expect(response.status).toBe(503);
    expect(await response.text()).toContain('not built');
  });
});

describe('live updates', () => {
  it('sends the whole board, then each change as it lands', async () => {
    const board = testBoard();
    const first = await board.create('Store sign-in tokens');
    const server = testServer(board);
    const response = await server.request('/api/events');
    expect(response.headers.get('content-type')).toBe('text/event-stream; charset=utf-8');
    const events = eventReader(response);
    const hello = await events.next();
    expect(hello.event).toBe('board');
    const whole = hello.data as { version: string; tickets: { id: string }[] };
    expect(whole.tickets.map((card) => card.id)).toEqual([first]);

    // A change from anywhere: here, the engine itself, as the CLI or an agent would.
    const made = await board.run(ticketCreate, AGENT, {
      title: 'Send sign-in links',
      status: 'todo',
    });
    const patch = await events.next();
    expect(patch.event).toBe('patch');
    expect(patch.data).toMatchObject({
      from: whole.version,
      to: made.version,
      tickets: [{ id: made.value.ticket.id, title: 'Send sign-in links' }],
      removed: [],
      events: [{ kind: 'created', actor: AGENT, ticket: made.value.ticket.id }],
    });
    expect(patch.data).not.toHaveProperty('config');
    await events.cancel();
    server.live.close();
  });

  it('carries a card whose dependency finished, though its own file did not change', async () => {
    const board = testBoard();
    const first = await board.create('Store sign-in tokens');
    const second = await board.create('Send sign-in links', { depends_on: [first] });
    const server = testServer(board);
    const events = eventReader(await server.request('/api/events'));
    await events.next();
    await server.op('ticket.move', { id: first, to: 'done' });
    const patch = (await events.next()).data as {
      tickets: { id: string; waiting_for: string[] }[];
    };
    expect(patch.tickets.map((card) => card.id).sort()).toEqual([first, second].sort());
    expect(patch.tickets.find((card) => card.id === second)?.waiting_for).toEqual([]);
    await events.cancel();
    server.live.close();
  });

  it('stops following the board when the last page leaves', async () => {
    const board = testBoard();
    const server = testServer(board);
    const events = eventReader(await server.request('/api/events'));
    await events.next();
    expect(server.live.followers).toBe(1);
    await events.cancel();
    expect(server.live.followers).toBe(0);
  });

  it('says when the board cannot be read, and sends it whole once it can', async () => {
    const board = testBoard();
    const server = testServer(board);
    const read = board.session.storage.read.bind(board.session.storage);
    const config = await read('config.json');
    await board.storage.commit([{ type: 'delete', path: 'config.json' }], 'gone');
    const events = eventReader(await server.request('/api/events'));
    const problem = await events.next();
    expect(problem.event).toBe('problem');
    expect(problem.data).toMatchObject({ code: expect.any(String), hint: expect.any(String) });
    await board.storage.commit(
      [{ type: 'write', path: 'config.json', content: config?.content as string }],
      'back',
    );
    const whole = await events.next();
    expect(whole.event).toBe('board');
    await events.cancel();
    server.live.close();
  });
});

describe('Clara inside another app (C4.9)', () => {
  const encoder = new TextEncoder();
  const assets = new Map([
    [
      '/index.html',
      { body: encoder.encode('<!doctype html>'), type: 'text/html', etag: '"i"', immutable: false },
    ],
  ]);

  it('serves the API and the page under a path, as whoever the host app says is calling', async () => {
    const board = testBoard();
    await board.create('Send sign-in links');
    const clara = createApp({
      assets,
      caller: (request) => {
        if (request.headers.get('authorization') !== 'Bearer host-session') {
          throw fail('PERSON_ONLY', 'Sign in to the host app first.', 'Sign in, then come back.');
        }
        return { session: board.session, actor: PERSON };
      },
    });
    const host = new Hono();
    host.get('/', (c) => c.text('The host app'));
    // Forward the sub-application's own path while preserving the request body and headers.
    host.all('/clara/*', (c) => {
      const url = new URL(c.req.url);
      url.pathname = url.pathname.slice('/clara'.length) || '/';
      return clara.fetch(new Request(url, c.req.raw));
    });

    const signedIn = { authorization: 'Bearer host-session', 'content-type': 'application/json' };
    const read = await host.request('/clara/api/ops/board.get', {
      method: 'POST',
      body: '{}',
      headers: signedIn,
    });
    expect(read.status).toBe(200);
    expect((await read.json()).value.tickets).toHaveLength(1);
    const page = await host.request('/clara/');
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toBe('text/html');
    expect(await (await host.request('/')).text()).toBe('The host app');

    // The host's own refusal reaches the page as Clara's refusals do, on every route.
    for (const path of ['/clara/api/session', '/clara/api/ops/board.get']) {
      const response = await host.request(path, {
        method: path.endsWith('session') ? 'GET' : 'POST',
        body: path.endsWith('session') ? null : '{}',
        headers: { 'content-type': 'application/json' },
      });
      expect(response.status, path).toBe(403);
      expect((await response.json()).error).toMatchObject({ code: 'PERSON_ONLY' });
    }
  });
});
