import { describe, expect, it } from 'vitest';
import type { Program, ProgramItem } from '../../../library/program/model.js';
import { calculateProgramProgress } from '../../../library/program/progress.js';
import type { ProjectedProgramItem } from '../../../library/program/projection.js';
import { programQueryError, selectProgramItems } from '../../../library/program/query.js';
import {
  hierarchyProgramForSelection,
  mapItemsForSelection,
  selectProgramItems as selectProgramForViews,
} from '../../../web/views/program/query.js';

function item(overrides: Partial<ProgramItem> & Pick<ProgramItem, 'id' | 'title'>): ProgramItem {
  return {
    ...overrides,
    id: overrides.id,
    title: overrides.title,
    kind: overrides.kind ?? 'task',
    child_inventory: overrides.child_inventory ?? 'unknown',
  };
}

function projection(
  itemId: string,
  ticket: NonNullable<ProjectedProgramItem['ticket']>,
  state: 'resolved_live' | 'resolved_archived' = 'resolved_live',
): ProjectedProgramItem {
  return { item_id: itemId, reference_id: ticket.id, state, ticket, snapshot_diff: [] };
}

const liveTicket: NonNullable<ProjectedProgramItem['ticket']> = {
  id: 'PAY-3',
  title: 'Canonical live title',
  type: 'task',
  status: 'in_progress',
  priority: 'high',
  assignee: 'Ava',
  archived: false,
  updated: '2026-12-14T00:00:00Z',
  file_tag: 'ticket-tag',
};

describe('Program-scoped search and view selection', () => {
  it('searches all recorded Program fields and attached source metadata', () => {
    const program: Program = {
      version: 1,
      items: [
        item({ id: 'one', title: 'Unrelated', source_ids: ['source-a'] }),
        item({ id: 'two', title: 'Other', status: 'active' }),
      ],
      sources: [
        {
          id: 'source-a',
          title: 'Approved architecture memo',
          classification: 'internal',
        },
      ],
      relationships: [],
    };
    const selection = selectProgramItems({
      program,
      projection: [],
      query: 'program.source:"architecture memo"',
    });
    expect(selection.matches.map((entry) => entry.id)).toEqual(['one']);
    expect(selection.matchSources.get('one')).toEqual(new Set(['program']));
  });

  it('uses canonical linked ticket fields and never treats copied snapshots as live facts', () => {
    const program: Program = {
      version: 1,
      items: [
        item({
          id: 'linked',
          title: 'Stale copied title',
          ticket_id: 'PAY-3',
          status: 'old_status',
          owner: 'Old owner',
        }),
        item({ id: 'standalone', title: 'Standalone', status: 'old_status' }),
      ],
      sources: [],
      relationships: [],
    };
    const selected = (query: string) =>
      selectProgramItems({
        program,
        projection: [projection('linked', liveTicket)],
        query,
      });

    expect(selected('ticket.status:in_progress').matches.map((entry) => entry.id)).toEqual([
      'linked',
    ]);
    expect(selected('ticket.title:"canonical live"').matches.map((entry) => entry.id)).toEqual([
      'linked',
    ]);
    expect(selected('ticket.status:old_status').matches).toEqual([]);
    expect(selected('program.status:old_status').matches.map((entry) => entry.id)).toEqual([
      'standalone',
    ]);
    expect(selected('program.title:"stale copied"').matches).toEqual([]);
  });

  it('reports unresolved ticket predicates as unknown and lets a known false term dominate AND', () => {
    const program: Program = {
      version: 1,
      items: [
        item({ id: 'linked', title: 'Saved snapshot', kind: 'task', ticket_id: 'PAY-9' }),
        item({ id: 'other', title: 'Other', kind: 'program' }),
      ],
      sources: [],
      relationships: [],
    };
    const select = (query: string) => selectProgramItems({ program, projection: [], query });

    expect(select('ticket.status:done').matches).toEqual([]);
    expect(select('ticket.status:done').unknownIds).toEqual(new Set(['linked']));
    expect(select('title-that-was-not-checked').unknownIds).toEqual(new Set(['linked']));
    expect(select('program.kind:task ticket.status:done').unknownIds).toEqual(new Set(['linked']));
    expect(select('program.kind:program ticket.status:done').unknownIds).toEqual(new Set());
    expect(select('ticket.status:done').unknownIds.has('other')).toBe(false);
  });

  it('shows a resolved ticket outside the 200-item projection as unknown, including free text', () => {
    const items = Array.from({ length: 205 }, (_, index) =>
      item({
        id: `item-${index}`,
        title: `Portfolio item ${index}`,
        ...(index === 204 ? { ticket_id: 'PAY-204' } : {}),
      }),
    );
    const program: Program = { version: 1, items, sources: [], relationships: [] };
    const select = (query: string) => selectProgramItems({ program, projection: [], query });

    expect(select('ticket.status:in_progress').unknownIds).toEqual(new Set(['item-204']));
    expect(select('ticket.title:"canonical live title"').unknownIds).toEqual(new Set(['item-204']));
    expect(select('canonical live title').unknownIds).toEqual(new Set(['item-204']));
    expect(select('program.id:missing ticket.status:in_progress').unknownIds).toEqual(new Set());
  });

  it('finds a match after the old map prefix and includes its parent as context', () => {
    const items = Array.from({ length: 205 }, (_, index) =>
      item({
        id: index === 0 ? 'root' : `item-${index}`,
        title: index === 204 ? 'Rare marker' : `Work ${index}`,
        kind: index === 0 ? 'program' : 'task',
        ...(index === 204 ? { parent_id: 'root' } : {}),
      }),
    );
    const program: Program = { version: 1, items, sources: [], relationships: [] };
    const selection = selectProgramForViews({
      program,
      projection: [],
      query: 'rare',
    });
    const map = mapItemsForSelection(program, selection, 200);

    expect(selection.matches.map((entry) => entry.id)).toEqual(['item-204']);
    expect(selection.matchIds).toEqual(new Set(['item-204']));
    expect(map.program.items.map((entry) => entry.id)).toEqual(['root', 'item-204']);
    expect(map.renderedMatches).toBe(1);
    expect(map.context).toBe(1);
    expect(map.omittedAncestors).toBe(0);
    expect(hierarchyProgramForSelection(program, selection).items.map((entry) => entry.id)).toEqual(
      ['root', 'item-204'],
    );
  });

  it('reports a matching ancestor omitted by a full 200-match map', () => {
    const items = Array.from({ length: 201 }, (_, index) =>
      item({
        id: index === 200 ? 'matching-parent' : `child-${index}`,
        title: 'match',
        ...(index === 0 ? { parent_id: 'matching-parent' } : {}),
      }),
    );
    const program: Program = { version: 1, items, sources: [], relationships: [] };
    const selection = selectProgramForViews({ program, projection: [], query: 'match' });
    const map = mapItemsForSelection(program, selection, 200);

    expect(map.renderedMatches).toBe(200);
    expect(map.context).toBe(0);
    expect(map.omittedAncestors).toBe(0);
    expect(selection.matches.length - map.renderedMatches).toBe(1);
  });

  it('keeps the full list visible when the query is invalid and explains why', () => {
    const program: Program = {
      version: 1,
      items: [item({ id: 'one', title: 'First' }), item({ id: 'two', title: 'Second' })],
      sources: [],
      relationships: [],
    };
    const selection = selectProgramItems({ program, projection: [], query: 'unknown:value' });
    expect(selection.valid).toBe(false);
    expect(selection.error).toContain('Unknown Program search field');
    expect(selection.matches.map((entry) => entry.id)).toEqual(['one', 'two']);
    expect(programQueryError(`${' '.repeat(2_001)}program.id:one`)).toContain('limited to 2000');
    expect(
      selectProgramItems({
        program,
        projection: [],
        query: `${' '.repeat(2_001)}program.id:one`,
      }).valid,
    ).toBe(false);
  });

  it('searches effective displayed progress separately from the recorded input', () => {
    const program: Program = {
      version: 1,
      items: [
        item({
          id: 'rollup',
          title: 'Weighted rollup',
          kind: 'workstream',
          child_inventory: 'complete',
          progress: 11,
          weight: 1,
        }),
        item({
          id: 'child-a',
          title: 'First child',
          parent_id: 'rollup',
          progress: 100,
          child_inventory: 'complete',
          weight: 2,
        }),
        item({
          id: 'child-b',
          title: 'Second child',
          parent_id: 'rollup',
          progress: 0,
          child_inventory: 'complete',
          weight: 1,
        }),
      ],
      sources: [],
      relationships: [],
    };
    const before = calculateProgramProgress(program);
    const select = (query: string) => selectProgramItems({ program, projection: [], query });

    expect(before.rollup?.value).toBeCloseTo(66.666666, 5);
    expect(select('program.progress:66.67%').matches.map((entry) => entry.id)).toEqual(['rollup']);
    // Filtering out task children cannot change the parent's rollup denominator.
    expect(
      select('program.kind:workstream program.progress:66.67%').matches.map((entry) => entry.id),
    ).toEqual(['rollup']);
    expect(select('program.progress_recorded:11').matches.map((entry) => entry.id)).toEqual([
      'rollup',
    ]);
    expect(select('program.progress:11').matches).toEqual([]);
    expect(calculateProgramProgress(program)).toEqual(before);
  });

  it('reports unknown effective and recorded progress with reasons and keeps AND false decisive', () => {
    const program: Program = {
      version: 1,
      items: [
        item({ id: 'unknown-inventory', title: 'Unknown inventory', child_inventory: 'unknown' }),
        item({
          id: 'incomplete-inventory',
          title: 'Incomplete inventory',
          kind: 'workstream',
          child_inventory: 'incomplete',
        }),
        item({
          id: 'missing-weight',
          title: 'Missing weight',
          kind: 'workstream',
          child_inventory: 'complete',
        }),
        item({
          id: 'weighted-child',
          title: 'Weighted child',
          parent_id: 'missing-weight',
          progress: 10,
          child_inventory: 'complete',
          weight: null,
        }),
        item({
          id: 'unknown-descendant',
          title: 'Unknown descendant parent',
          kind: 'workstream',
          child_inventory: 'complete',
          weight: 1,
        }),
        item({
          id: 'unknown-leaf',
          title: 'Unknown leaf',
          parent_id: 'unknown-descendant',
          child_inventory: 'unknown',
          weight: 1,
        }),
      ],
      sources: [],
      relationships: [],
    };
    const selection = selectProgramItems({
      program,
      projection: [],
      query: 'program.progress:20',
    });
    const reasons = new Map(
      [...selection.unknownReasons].map(([id, unknowns]) => [
        id,
        unknowns.map((entry) => (entry.kind === 'progress' ? entry.reason : entry.state)),
      ]),
    );

    expect(selection.unknownIds).toEqual(
      new Set([
        'unknown-inventory',
        'incomplete-inventory',
        'missing-weight',
        'unknown-descendant',
        'unknown-leaf',
      ]),
    );
    expect(reasons.get('unknown-inventory')).toContain('unknown_children');
    expect(reasons.get('incomplete-inventory')).toContain('incomplete_children');
    expect(reasons.get('missing-weight')).toContain('missing_weight');
    expect(reasons.get('unknown-descendant')).toContain('unknown_descendant');
    expect(reasons.get('unknown-leaf')).toContain('unknown_children');
    expect(
      selectProgramItems({
        program,
        projection: [],
        query: 'program.progress:20 program.kind:program',
      }).unknownIds,
    ).toEqual(new Set());
  });

  it('treats absent recorded progress as unknown while zero remains a known value', () => {
    const program: Program = {
      version: 1,
      items: [
        item({ id: 'absent', title: 'Absent progress', kind: 'task', child_inventory: 'complete' }),
        item({
          id: 'zero',
          title: 'Zero progress',
          kind: 'task',
          progress: 0,
          child_inventory: 'complete',
        }),
      ],
      sources: [],
      relationships: [],
    };
    const selection = selectProgramItems({
      program,
      projection: [],
      query: 'program.progress_recorded:0',
    });

    expect(selection.matches.map((entry) => entry.id)).toEqual(['zero']);
    expect(selection.unknownIds).toEqual(new Set(['absent']));
    expect(selection.unknownReasons.get('absent')).toEqual([
      { kind: 'progress', reason: 'missing_progress' },
    ]);
  });
});
