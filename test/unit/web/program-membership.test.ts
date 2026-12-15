import { describe, expect, it } from 'vitest';
import type { ProgramLinksForTickets } from '../../../library/program/projection.js';
import { membershipRows, programMembershipScope } from '../../../web/views/program/membership.js';

function batch(): ProgramLinksForTickets {
  const base = {
    ticket_archived: false,
    exists: true,
    board_key: 'PAY',
    board_identity_state: 'unbound',
    board_version: 'v1',
    portfolio_file_tag: 'p1',
    observed_at: '2026-12-15T00:00:00Z',
    items: [],
    total_matches: 0,
    returned: 0,
    omitted: 0,
  };
  return {
    board_key: 'PAY',
    board_version: 'v1',
    config_file_tag: 'c1',
    ticket_source_receipt: 'r1',
    portfolio_file_tag: 'p1',
    observed_at: base.observed_at,
    entries: [
      {
        ticket_id: 'PAY-1',
        answer: {
          kind: 'value',
          value: {
            ...base,
            ticket_id: 'PAY-1',
            total_matches: 2,
            returned: 1,
            omitted: 1,
            items: [{ item_id: 'work', program: { title: 'Work' } }],
          },
        },
      },
      { ticket_id: 'PAY-2', answer: { kind: 'value', value: { ...base, ticket_id: 'PAY-2' } } },
      {
        ticket_id: 'PAY-3',
        answer: { kind: 'value', value: { ...base, ticket_id: 'PAY-3', exists: false } },
      },
      {
        ticket_id: 'PAY-4',
        answer: { kind: 'error', error: { code: 'CONFLICT', message: 'changed', hint: 'retry' } },
      },
    ],
  } as unknown as ProgramLinksForTickets;
}

describe('selected-board membership rows', () => {
  it('bounds and orders the request without treating omitted IDs as unlinked', () => {
    const ids = Array.from({ length: 205 }, (_, n) => `PAY-${n + 1}`);
    const scope = programMembershipScope([...ids.reverse(), 'PAY-1']);
    expect(scope.requested).toHaveLength(200);
    expect(scope.omitted).toBe(5);
    expect(scope.requested).toEqual([...scope.requested].sort());
    expect(
      [...membershipRows(scope.ordered.slice(200), batch(), 'PAY', 'v1').values()].every(
        (row) => row.kind === 'unknown',
      ),
    ).toBe(true);
  });
  it('keeps missing portfolios, errors and absent answers unknown', () => {
    const rows = membershipRows(
      ['PAY-1', 'PAY-2', 'PAY-3', 'PAY-4', 'PAY-5'],
      batch(),
      'PAY',
      'v1',
    );
    expect(rows.get('PAY-1')).toEqual({
      kind: 'linked',
      items: [{ id: 'work', title: 'Work' }],
      total: 2,
    });
    expect(rows.get('PAY-2')).toEqual({ kind: 'unlinked' });
    expect(rows.get('PAY-3')?.kind).toBe('unknown');
    expect(rows.get('PAY-4')?.kind).toBe('unknown');
    expect(rows.get('PAY-5')?.kind).toBe('unknown');
  });

  it('does not use results from another board or version', () => {
    for (const [key, version] of [
      ['OTHER', 'v1'],
      ['PAY', 'v2'],
    ] as const) {
      expect(membershipRows(['PAY-1'], batch(), key, version).get('PAY-1')?.kind).toBe('unknown');
    }
  });
});
