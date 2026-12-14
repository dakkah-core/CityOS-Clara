import { describe, expect, it } from 'vitest';
import type { Program, ProgramItem } from '../../../library/program/model.js';
import {
  type ProgramTicketSnapshot,
  previewTicketsToProgram,
} from '../../../library/program/tickets.js';

const portfolio = (): Program => ({
  version: 1,
  items: [],
  sources: [],
  relationships: [],
  custom: { keep: true },
});
const snapshot = (): ProgramTicketSnapshot => ({
  board_scope: 'engineering',
  board_version: 'board-v7',
  observed_at: '2026-12-14T08:00:00Z',
  tickets: [
    {
      id: 'GEN-1',
      title: 'Parent',
      type: 'task',
      status: 'in_progress',
      updated: '2026-12-13T08:00:00Z',
      assignee: 'agent:codex',
    },
    {
      id: 'GEN-2',
      title: 'Child',
      type: 'story',
      status: 'blocked',
      parent: 'GEN-1',
      epic: 'GEN-3',
    },
    { id: 'GEN-3', title: 'Epic', type: 'epic', status: 'todo' },
    { id: 'GEN-4', title: 'Epic association', type: 'task', status: 'todo', epic: 'GEN-3' },
  ],
});

describe('ticket-to-program proposal', () => {
  it('creates scoped observations and an explicit-parent hierarchy without inferring state', () => {
    const current = portfolio();
    const input = snapshot();
    const preview = previewTicketsToProgram(current, input);
    expect(preview.applicable).toBe(true);
    expect(preview.counts).toEqual({ tickets: 4, proposed: 4, skipped: 0, issues: 0 });
    expect(preview.candidate?.custom).toEqual({ keep: true });
    const first = preview.candidate?.items.find((item) => item.ticket_id === 'GEN-1');
    const child = preview.candidate?.items.find((item) => item.ticket_id === 'GEN-2');
    const epicOnly = preview.candidate?.items.find((item) => item.ticket_id === 'GEN-4');
    expect(first).toMatchObject({
      id: 'clara-ticket.engineering.GEN-1',
      child_inventory: 'unknown',
      progress: null,
      weight: 1,
      ticket_observation: {
        status: 'in_progress',
        board_scope: 'engineering',
        board_version: 'board-v7',
        observed_at: '2026-12-14T08:00:00Z',
        assignee: 'agent:codex',
      },
    });
    expect(first).not.toHaveProperty('status');
    expect(first).not.toHaveProperty('owner');
    expect(child?.parent_id).toBe(first?.id);
    expect(child?.ticket_observation).toMatchObject({
      parent_ticket_id: 'GEN-1',
      epic_ticket_id: 'GEN-3',
    });
    expect(epicOnly).not.toHaveProperty('parent_id');
    expect(preview.candidate?.sources[0]).toMatchObject({
      id: 'clara-source.engineering.GEN-1',
      uri: '.clara/tickets/GEN-1.md',
      revision: 'board-v7',
      revision_kind: 'clara_board_storage_version',
      classification: 'local_clara_ticket_observation',
    });
    expect(current.items).toEqual([]);
    expect(input.tickets[0]?.status).toBe('in_progress');
    if (preview.candidate === undefined) throw new Error('Missing candidate');
    preview.candidate.items[0] = {
      id: 'edited',
      title: 'Edited',
      kind: 'task',
      child_inventory: 'unknown',
    };
    expect(current.items).toEqual([]);
  });

  it('skips existing exact links without replacing their fields or inferring their board scope', () => {
    const current = portfolio();
    current.items.push({
      id: 'existing',
      ticket_id: 'GEN-1',
      title: 'Keep the owner title',
      kind: 'task',
      child_inventory: 'complete',
      progress: 42,
      extension: { a: 1 },
    });
    const input = snapshot();
    input.tickets = [input.tickets[0] as NonNullable<(typeof input.tickets)[0]>];
    const preview = previewTicketsToProgram(current, input);
    expect(preview.applicable).toBe(true);
    expect(preview.skipped).toEqual([
      { ticket_id: 'GEN-1', item_id: 'existing', reason: 'already_linked', scope: 'unverified' },
    ]);
    expect(preview.candidate).toEqual(current);
  });

  it('fails closed for duplicate existing links and mismatched recorded scopes', () => {
    const current = portfolio();
    current.items.push(
      { id: 'a', title: 'A', kind: 'task', ticket_id: 'GEN-1', child_inventory: 'unknown' },
      { id: 'b', title: 'B', kind: 'task', ticket_id: 'GEN-1', child_inventory: 'unknown' },
    );
    const only = snapshot();
    only.tickets = [only.tickets[0] as NonNullable<(typeof only.tickets)[0]>];
    let preview = previewTicketsToProgram(current, only);
    expect(preview.applicable).toBe(false);
    expect(preview.candidate).toBeUndefined();
    expect(preview.issues[0]?.code).toBe('ambiguous_link');
    current.items = [
      { ...(current.items[0] as ProgramItem), ticket_observation: { board_scope: 'other' } },
    ];
    preview = previewTicketsToProgram(current, only);
    expect(preview.candidate).toBeUndefined();
    expect(preview.issues[0]?.code).toBe('scope_mismatch');
  });

  it('rejects duplicate ticket observations rather than choosing a winner', () => {
    const input = snapshot();
    input.tickets = [
      input.tickets[0] as NonNullable<(typeof input.tickets)[0]>,
      input.tickets[0] as NonNullable<(typeof input.tickets)[0]>,
    ];
    const preview = previewTicketsToProgram(portfolio(), input);
    expect(preview.issues[0]?.code).toBe('duplicate_ticket_id');
    expect(preview.candidate).toBeUndefined();
  });

  it('reports item and source ID collisions and never overwrites either', () => {
    const input = snapshot();
    input.tickets = input.tickets.slice(0, 2);
    const current = portfolio();
    current.items.push({
      id: 'clara-ticket.engineering.GEN-1',
      title: 'Existing unrelated',
      kind: 'task',
      child_inventory: 'unknown',
    });
    current.sources.push({
      id: 'clara-source.engineering.GEN-2',
      title: 'Existing unrelated source',
    });
    const preview = previewTicketsToProgram(current, input);
    expect(preview.issues.map((issue) => issue.code)).toEqual([
      'item_id_collision',
      'source_id_collision',
    ]);
    expect(preview.candidate).toBeUndefined();
    expect(current.items[0]?.title).toBe('Existing unrelated');
  });

  it('requires an explicit parent to have an unambiguous scope-verified mapping', () => {
    const current = portfolio();
    current.items.push({
      id: 'parent',
      ticket_id: 'GEN-1',
      title: 'Parent',
      kind: 'task',
      child_inventory: 'unknown',
    });
    const input = snapshot();
    input.tickets = input.tickets.slice(1, 2);
    let preview = previewTicketsToProgram(current, input);
    expect(preview.issues[0]?.code).toBe('parent_scope_unverified');
    expect(preview.candidate).toBeUndefined();
    current.items[0] = {
      ...(current.items[0] as ProgramItem),
      ticket_observation: { board_scope: 'engineering' },
    };
    preview = previewTicketsToProgram(current, input);
    expect(preview.applicable).toBe(true);
    expect(preview.candidate?.items.find((item) => item.ticket_id === 'GEN-2')?.parent_id).toBe(
      'parent',
    );
    preview = previewTicketsToProgram(portfolio(), input);
    expect(preview.issues[0]?.code).toBe('parent_unmapped');
  });

  it('rejects hierarchy cycles and does not return a partially applicable candidate', () => {
    const input = snapshot();
    input.tickets = [
      { id: 'GEN-1', title: 'A', type: 'task', status: 'todo', parent: 'GEN-2' },
      { id: 'GEN-2', title: 'B', type: 'task', status: 'todo', parent: 'GEN-1' },
    ];
    const preview = previewTicketsToProgram(portfolio(), input);
    expect(preview.applicable).toBe(false);
    expect(preview.candidate).toBeUndefined();
    expect(preview.issues[0]?.code).toBe('invalid_union');
  });

  it('validates explicit scope, revision, time and ticket inputs', () => {
    expect(
      previewTicketsToProgram(portfolio(), { ...snapshot(), board_scope: '../unsafe' }).issues[0]
        ?.code,
    ).toBe('invalid_snapshot');
    expect(
      previewTicketsToProgram(portfolio(), { ...snapshot(), board_version: '' }).issues[0]?.code,
    ).toBe('invalid_snapshot');
    expect(
      previewTicketsToProgram(portfolio(), { ...snapshot(), observed_at: 'yesterday' }).issues[0]
        ?.code,
    ).toBe('invalid_snapshot');
    expect(
      previewTicketsToProgram(portfolio(), {
        ...snapshot(),
        tickets: [{ id: '../bad', title: 'Bad', type: 'task', status: 'todo' }],
      }).issues[0]?.code,
    ).toBe('invalid_snapshot');
  });

  it('is deterministic regardless of input ticket order', () => {
    const a = snapshot();
    const b = { ...snapshot(), tickets: [...snapshot().tickets].reverse() };
    expect(previewTicketsToProgram(portfolio(), a)).toEqual(
      previewTicketsToProgram(portfolio(), b),
    );
  });
});
