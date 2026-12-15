/** The palette offers every view, every command with its key, and every ticket, found by typing. */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import type { Sprint } from '../../../web/client/types.js';
import { filterChoices } from '../../../web/lib/choices.js';
import { paletteChoices } from '../../../web/shell/palette.js';
import { BUILT_VIEWS, SNAPSHOT_VIEWS } from '../../../web/views/index.js';
import { SETTINGS_SECTIONS } from '../../../web/views/settings/sections.js';
import { board, card, fakePage, flush } from './fakes.js';

let stop: (() => void) | undefined;
afterEach(() => stop?.());

async function setup() {
  const page = fakePage(
    board([
      card('CLA-1', { title: 'Tokenise card numbers', labels: ['security'] }),
      card('CLA-2', { title: 'Retry webhooks', status: 'blocked' }),
    ]),
  );
  stop = page.stop;
  await flush();
  return page;
}

describe('paletteChoices', () => {
  it('lists the views, the commands with their keys, and the tickets', async () => {
    const { clara } = await setup();
    const choices = paletteChoices(clara, BUILT_VIEWS);
    const ids = choices.map((choice) => choice.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'view-board',
        'view-needs',
        'action-add',
        'action-shortcuts',
        'action-needs',
        'ticket-CLA-1',
        'ticket-CLA-2',
      ]),
    );
    const hints = Object.fromEntries(choices.map((choice) => [choice.id, choice.hint]));
    expect(hints['action-add']).toBe('c');
    expect(hints['action-shortcuts']).toBe('?');
    expect(hints['action-needs']).toBe('n');
    expect(choices.find((choice) => choice.id === 'view-board')?.current).toBe(true);
  });

  it('offers no new ticket on a snapshot, and still offers the views, the keys and the tickets', async () => {
    const page = fakePage(board([card('CLA-1')]), () => ({}), {
      readOnly: { at: '2026-11-19T09:30:00Z' },
    });
    stop = page.stop;
    await flush();
    const ids = paletteChoices(page.clara, SNAPSHOT_VIEWS).map((choice) => choice.id);
    expect(ids).not.toContain('action-add');
    expect(ids).not.toContain('action-needs');
    expect(ids).not.toContain('view-settings');
    expect(ids).toEqual(
      expect.arrayContaining(['view-board', 'view-docs', 'action-shortcuts', 'ticket-CLA-1']),
    );
  });

  it('leaves out what needs you on a page without that view', async () => {
    const { clara } = await setup();
    const board = BUILT_VIEWS.filter((view) => view.name === 'board');
    const ids = paletteChoices(clara, board).map((choice) => choice.id);
    expect(ids).not.toContain('action-needs');
    expect(ids).not.toContain('view-needs');
  });

  it('finds a ticket by its id, its words, its status or its labels, and a command by name', async () => {
    const { clara } = await setup();
    const choices = paletteChoices(clara, BUILT_VIEWS);
    const found = (typed: string) => filterChoices(choices, typed).map((choice) => choice.id);
    expect(found('CLA-2')).toEqual(['ticket-CLA-2']);
    expect(found('webhooks')).toEqual(['ticket-CLA-2']);
    expect(found('blocked')).toContain('ticket-CLA-2');
    expect(found('security')).toEqual(['ticket-CLA-1']);
    expect(found('dark')[0]).toBe('action-dark');
    expect(found('inbox')).toEqual(['action-needs']);
  });

  it('opens a ticket, and goes to a view, when chosen', async () => {
    const { clara, hash } = await setup();
    const choices = paletteChoices(clara, BUILT_VIEWS);
    choices.find((choice) => choice.id === 'ticket-CLA-1')?.run();
    expect(hash()).toBe('#/ticket/CLA-1');
    choices.find((choice) => choice.id === 'view-needs')?.run();
    expect(hash()).toBe('#/needs');
  });

  it('finds epics, sprints, notes and the sections of Settings, and opens each', async () => {
    const page = fakePage(
      board([card('CLA-1', { type: 'epic', title: 'Payments' }), card('CLA-2')], {
        sprints: [
          {
            id: 'S1',
            name: 'Sprint 1',
            status: 'closed',
            created: '2026-11-01T09:00:00Z',
            body: '',
          },
          { id: 'S2', name: 'Launch', status: 'active', created: '2026-11-08T09:00:00Z', body: '' },
        ] as Sprint[],
      }),
    );
    stop = page.stop;
    await flush();
    const notes = [
      { path: 'meetings/2026-11-20-planning.md', title: 'Sprint 2 planning', kind: 'meeting' },
      { path: 'tickets/CLA-2.md', title: 'CLA-2', kind: 'ticket' },
      { path: 'tags/security.md', title: 'security', kind: 'tag', virtual: true as const },
    ];
    const choices = paletteChoices(page.clara, BUILT_VIEWS, notes);
    const found = (typed: string) => filterChoices(choices, typed).map((choice) => choice.id);
    const group = (id: string) => choices.find((choice) => choice.id === id)?.group;
    expect(group('ticket-CLA-1')).toBe('Epics');
    expect(group('ticket-CLA-2')).toBe('Tickets');
    expect(choices.filter((c) => c.group === 'Sprints').map((c) => c.id)).toEqual([
      'sprint-S2',
      'sprint-S1',
    ]);
    expect(choices.filter((c) => c.group === 'Notes').map((c) => c.id)).toEqual([
      'note-meetings/2026-11-20-planning.md',
    ]);
    expect(found('launch')).toEqual(['sprint-S2']);
    expect(found('planning')).toContain('note-meetings/2026-11-20-planning.md');
    expect(found('reviewer')).toEqual(['setting-settings-review']);

    choices.find((choice) => choice.id === 'sprint-S2')?.run();
    expect(page.hash()).toBe('#/sprint/S2');
    choices.find((choice) => choice.id === 'note-meetings/2026-11-20-planning.md')?.run();
    expect(page.hash()).toContain('#/brain');
    expect(decodeURIComponent(page.hash())).toContain('meetings/2026-11-20-planning.md');
    choices.find((choice) => choice.id === 'setting-settings-review')?.run();
    expect(page.hash()).toBe('#/settings?section=settings-review');
  });

  it('offers no sprints, notes or settings on a page without those views', async () => {
    const { clara } = await setup();
    const board = BUILT_VIEWS.filter((view) => view.name === 'board');
    const groups = new Set(
      paletteChoices(clara, board, [{ path: 'a.md', title: 'A', kind: 'doc' }]).map((c) => c.group),
    );
    expect(groups.has('Sprints')).toBe(false);
    expect(groups.has('Notes')).toBe(false);
    expect(groups.has('Settings')).toBe(false);
  });

  it('names only sections Settings has', () => {
    const source = ['settings', 'model-provider', 'conductor', 'routines', 'alerts']
      .map((name) => readFileSync(`web/views/settings/${name}.tsx`, 'utf8'))
      .join('\n');
    for (const section of SETTINGS_SECTIONS) expect(source).toContain(`id="${section.id}"`);
  });
});
