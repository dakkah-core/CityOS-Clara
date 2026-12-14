import { describe, expect, it } from 'vitest';
import type { ProgramItem } from '../../../library/program/model.js';
import type { ProgramProgress } from '../../../library/program/progress.js';
import type { ProjectedProgramItem } from '../../../library/program/projection.js';
import {
  nextProgramTableSort,
  type ProgramTableSortKey,
  parseProgramTableSort,
  sortProgramTableItems,
} from '../../../web/views/program/table-sort.js';

function item(id: string, title: string, overrides: Partial<ProgramItem> = {}): ProgramItem {
  return {
    id,
    title,
    kind: 'task',
    child_inventory: 'complete',
    ...overrides,
  };
}

function ticket(
  id: string,
  title: string,
  status: string,
  assignee: string | null,
  archived: boolean,
): NonNullable<ProjectedProgramItem['ticket']> {
  return {
    id,
    title,
    type: 'task',
    status,
    priority: 'normal',
    assignee,
    archived,
    updated: '2026-12-14T00:00:00Z',
    file_tag: `tag-${id}`,
  };
}

const items = [
  item('task-2', 'Task 2', {
    kind: 'task',
    status: 'backlog',
    owner: 'Zed',
    progress: 80,
    weight: 1,
  }),
  item('task-10', 'Task 10', {
    kind: 'initiative',
    status: 'done',
    owner: 'Ada',
    progress: 20,
    weight: 1,
  }),
  item('linked-live', 'Live title', {
    ticket_id: 'PAY-3',
    status: 'old_status',
    owner: 'Old owner',
    progress: 40,
    weight: 1,
  }),
  item('linked-archived', 'Archive title', {
    ticket_id: 'PAY-4',
    status: 'old_status',
    owner: 'Old owner',
    progress: 40,
    weight: 1,
  }),
  item('linked-missing', 'Missing link', {
    ticket_id: 'PAY-9',
    status: 'snapshot-status',
    owner: 'Snapshot owner',
  }),
  item('empty', 'Unknown fields', { owner: null }),
  item('tie-b', 'Same title', { status: 'same', owner: 'Same', progress: 40 }),
  item('tie-a', 'Same title', { status: 'same', owner: 'Same', progress: 40 }),
];

const projection = new Map<string, ProjectedProgramItem>([
  [
    'linked-live',
    {
      item_id: 'linked-live',
      reference_id: 'PAY-3',
      state: 'resolved_live',
      ticket: ticket('PAY-3', 'Live title', 'in_progress', 'Mira', false),
      snapshot_diff: ['status', 'owner'],
    },
  ],
  [
    'linked-archived',
    {
      item_id: 'linked-archived',
      reference_id: 'PAY-4',
      state: 'resolved_archived',
      ticket: ticket('PAY-4', 'Archive title', 'done', 'Zara', true),
      snapshot_diff: ['status', 'owner'],
    },
  ],
  [
    'linked-missing',
    {
      item_id: 'linked-missing',
      reference_id: 'PAY-9',
      state: 'missing',
      reason: 'not_found_in_selected_board',
      snapshot_diff: [],
    },
  ],
]);

const progress: Record<string, ProgramProgress> = Object.fromEntries(
  items.map((entry) => [
    entry.id,
    {
      value: entry.progress ?? null,
      reason: entry.progress == null ? 'missing_progress' : 'known',
      child_count: 0,
      total_weight: null,
    },
  ]),
);

function sorted(key: ProgramTableSortKey, direction: 'asc' | 'desc'): string[] {
  return sortProgramTableItems(items, projection, progress, { key, direction }).map(
    (entry) => entry.id,
  );
}

describe('Program table sorting', () => {
  it('sorts every displayed column in both directions with natural text order', () => {
    expect(sorted('title', 'asc')).toEqual([
      'linked-archived',
      'linked-live',
      'linked-missing',
      'tie-a',
      'tie-b',
      'task-2',
      'task-10',
      'empty',
    ]);
    expect(sorted('title', 'desc')).toEqual([
      'empty',
      'task-10',
      'task-2',
      'tie-a',
      'tie-b',
      'linked-missing',
      'linked-live',
      'linked-archived',
    ]);
    expect(sorted('kind', 'asc')).toEqual([
      'task-10',
      'empty',
      'linked-archived',
      'linked-live',
      'linked-missing',
      'task-2',
      'tie-a',
      'tie-b',
    ]);
    expect(sorted('kind', 'desc')).toEqual([
      'empty',
      'linked-archived',
      'linked-live',
      'linked-missing',
      'task-2',
      'tie-a',
      'tie-b',
      'task-10',
    ]);
    expect(sorted('status', 'asc')).toEqual([
      'task-2',
      'linked-archived',
      'task-10',
      'linked-live',
      'linked-missing',
      'tie-a',
      'tie-b',
      'empty',
    ]);
    expect(sorted('status', 'desc')).toEqual([
      'tie-a',
      'tie-b',
      'linked-missing',
      'linked-live',
      'linked-archived',
      'task-10',
      'task-2',
      'empty',
    ]);
    expect(sorted('progress', 'asc')).toEqual([
      'task-10',
      'linked-archived',
      'linked-live',
      'tie-a',
      'tie-b',
      'task-2',
      'empty',
      'linked-missing',
    ]);
    expect(sorted('progress', 'desc')).toEqual([
      'task-2',
      'linked-archived',
      'linked-live',
      'tie-a',
      'tie-b',
      'task-10',
      'empty',
      'linked-missing',
    ]);
    expect(sorted('owner', 'asc')).toEqual([
      'task-10',
      'linked-live',
      'linked-missing',
      'tie-a',
      'tie-b',
      'linked-archived',
      'task-2',
      'empty',
    ]);
    expect(sorted('owner', 'desc')).toEqual([
      'task-2',
      'linked-archived',
      'tie-a',
      'tie-b',
      'linked-missing',
      'linked-live',
      'task-10',
      'empty',
    ]);
    expect(sorted('ticket', 'asc')).toEqual([
      'linked-live',
      'linked-archived',
      'linked-missing',
      'empty',
      'task-10',
      'task-2',
      'tie-a',
      'tie-b',
    ]);
    expect(sorted('ticket', 'desc')).toEqual([
      'linked-missing',
      'linked-archived',
      'linked-live',
      'empty',
      'task-10',
      'task-2',
      'tie-a',
      'tie-b',
    ]);
  });

  it('uses live ticket values, keeps unknowns last and ID ties ascending in both directions', () => {
    expect(sorted('status', 'asc')).not.toContain('old_status');
    expect(sorted('owner', 'asc')).not.toContain('Old owner');
    expect(sorted('title', 'asc').slice(3, 5)).toEqual(['tie-a', 'tie-b']);
    expect(sorted('title', 'desc').slice(3, 5)).toEqual(['tie-a', 'tie-b']);
    expect(sorted('progress', 'asc').slice(-2)).toEqual(['empty', 'linked-missing']);
    expect(sorted('progress', 'desc').slice(-2)).toEqual(['empty', 'linked-missing']);
  });

  it('parses scoped route state, clears invalid state and toggles sort direction', () => {
    expect(parseProgramTableSort(undefined, undefined)).toEqual({ invalid: false });
    expect(parseProgramTableSort('status', 'desc')).toEqual({
      sort: { key: 'status', direction: 'desc' },
      invalid: false,
    });
    expect(parseProgramTableSort('unknown', 'asc')).toEqual({ invalid: true });
    expect(parseProgramTableSort('title', 'sideways')).toEqual({ invalid: true });
    expect(parseProgramTableSort(undefined, 'asc')).toEqual({ invalid: true });
    expect(nextProgramTableSort(undefined, 'title')).toEqual({
      key: 'title',
      direction: 'asc',
    });
    expect(nextProgramTableSort({ key: 'title', direction: 'asc' }, 'title')).toEqual({
      key: 'title',
      direction: 'desc',
    });
    expect(nextProgramTableSort({ key: 'title', direction: 'desc' }, 'title')).toEqual({
      key: 'title',
      direction: 'asc',
    });
  });
});
