import { describe, expect, it } from 'vitest';
import {
  PROGRAM_VIEW_FILE_LIMIT,
  parseProgramView,
  programViewByteLength,
  serializeProgramView,
} from '../../../library/program/view.js';

describe('versioned Program saved view files', () => {
  it('round-trips a query, optional Table sort and unknown extension fields', () => {
    const parsed = parseProgramView(
      JSON.stringify({
        v: 1,
        name: 'payments',
        query: 'ticket.status:in_progress',
        sort: { key: 'progress', direction: 'desc' },
        extension: { owner: 'a newer Clara', retained: true },
      }),
      'payments',
    );
    expect(parsed).toMatchObject({
      v: 1,
      name: 'payments',
      query: 'ticket.status:in_progress',
      sort: { key: 'progress', direction: 'desc' },
      extra: { extension: { owner: 'a newer Clara', retained: true } },
    });
    expect(parseProgramView(serializeProgramView(parsed), 'payments')).toEqual(parsed);
  });

  it('allows an empty query as all recorded items and keeps raw whitespace', () => {
    const parsed = parseProgramView(
      JSON.stringify({
        v: 1,
        name: 'all-work',
        query: '',
        sort: { key: 'title', direction: 'asc' },
      }),
      'all-work',
    );
    expect(parsed.query).toBe('');
    expect(parsed.sort).toEqual({ key: 'title', direction: 'asc' });
    const spaced = parseProgramView(
      JSON.stringify({ v: 1, name: 'spaced', query: '  program.kind:work  ' }),
    );
    expect(spaced.query).toBe('  program.kind:work  ');
  });

  it('rejects malformed, wrong-version, mismatched-name and invalid-query files', () => {
    expect(() => parseProgramView('{broken')).toThrow(/valid JSON/u);
    expect(() => parseProgramView(JSON.stringify({ v: 2, name: 'future', query: '' }))).toThrow(
      /version 2/u,
    );
    expect(() =>
      parseProgramView(JSON.stringify({ v: 1, name: 'different', query: '' }), 'expected'),
    ).toThrow(/does not match/u);
    expect(() =>
      parseProgramView(JSON.stringify({ v: 1, name: 'bad', query: 'ticket.mystery:value' })),
    ).toThrow(/Unknown Program search field/u);
    expect(() => parseProgramView('{"v":1,"name":"bad","query":"","__proto__":{}}')).toThrow(
      /__proto__/u,
    );
  });

  it('bounds serialized UTF-8 bytes rather than JavaScript character count', () => {
    const within = JSON.stringify({ v: 1, name: 'small', query: '', extra: '界'.repeat(10_000) });
    expect(within.length).toBeLessThan(PROGRAM_VIEW_FILE_LIMIT);
    expect(programViewByteLength(within)).toBeGreaterThan(within.length);
    expect(() => parseProgramView(within)).not.toThrow();

    const over = JSON.stringify({ v: 1, name: 'large', query: '', extra: '界'.repeat(11_000) });
    expect(over.length).toBeLessThan(PROGRAM_VIEW_FILE_LIMIT);
    expect(programViewByteLength(over)).toBeGreaterThan(PROGRAM_VIEW_FILE_LIMIT);
    expect(() => parseProgramView(over)).toThrow(/too large/u);
  });
});
