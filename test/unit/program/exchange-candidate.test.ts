import { describe, expect, it } from 'vitest';
import {
  applyExchange,
  captureExchange,
  type ExchangeMapping,
  originalExchangeBytes,
  planExchange,
  rollbackExchange,
} from '../../../library/program/exchange-candidate.js';
import { parseExchangeJson } from '../../../library/program/exchange-json.js';

const bytes = (text: string) => new TextEncoder().encode(text);
const metadata = { namespace: 'synthetic', revision: 'r1', observed_at: '2026-12-15T00:00:00Z' };
const target = bytes(
  '{ "version": 1, "items": [{"id":"p1","title":"Original","kind":"task","ticket_id":"GEN-1","child_inventory":"complete","extra":{"keep":[1,null]}}], "sources":[], "relationships":[] }\r\n',
);
const source = bytes(
  '\uFEFF{"records":[{"id":"s1","fields":{"date":"2026-12-20","private":{"nested":true}}}]}\r\n',
);
const mapping: ExchangeMapping = {
  version: 1,
  records: [
    {
      source_id: 's1',
      target_id: 'p1',
      disposition: 'map',
      fields: {
        date: { target: 'due_date' },
        private: { target: null, reason: 'Outside approved scope' },
      },
    },
  ],
};

describe('isolated exchange candidate', () => {
  it('preserves exact original bytes and applies only the reviewed plan with conditional rollback', () => {
    const envelope = captureExchange(source, metadata);
    expect(Buffer.from(originalExchangeBytes(envelope))).toEqual(Buffer.from(source));
    const plan = planExchange(envelope, mapping, target);
    expect(plan.applicable).toBe(true);
    expect(plan.rows).toMatchObject([
      {
        id: 's1',
        action: 'update',
        reasons: [],
        changes: ['due_date'],
        fields: [
          { source: 'date', disposition: 'change' },
          { source: 'private', disposition: 'skip' },
        ],
      },
    ]);
    expect(() => applyExchange(plan, 'wrong', envelope, target)).toThrow();
    const result = applyExchange(plan, plan.digest, envelope, target);
    expect(result.receipt).not.toBeNull();
    expect(JSON.parse(new TextDecoder().decode(result.bytes)).items[0]).toMatchObject({
      title: 'Original',
      ticket_id: 'GEN-1',
      due_date: '2026-12-20',
      extra: { keep: [1, null] },
    });
    expect(applyExchange(plan, plan.digest, envelope, result.bytes).replay).toBe(true);
    const receipt = result.receipt;
    if (receipt === null) throw new Error('Missing receipt');
    expect(
      Buffer.from(rollbackExchange(receipt, result.bytes, plan, plan.digest, envelope)),
    ).toEqual(Buffer.from(target));
    expect(() => rollbackExchange(receipt, bytes('{}'), plan, plan.digest, envelope)).toThrow();
    expect(() =>
      rollbackExchange(
        { ...receipt, before_base64: 'e30=' },
        result.bytes,
        plan,
        plan.digest,
        envelope,
      ),
    ).toThrow();
    expect(() => applyExchange(plan, plan.digest, envelope, bytes('{}'))).toThrow();
    expect(() =>
      applyExchange({ ...plan, applicable: false }, plan.digest, envelope, target),
    ).toThrow();
    expect(() =>
      applyExchange(plan, plan.digest, { ...envelope, revision: 'r2' }, target),
    ).toThrow();
  });
  it('requires explicit field disposition and refuses ticket-owned, duplicate and missing targets', () => {
    const envelope = captureExchange(source, metadata);
    const incomplete: ExchangeMapping = {
      version: 1,
      records: [
        {
          source_id: 's1',
          target_id: 'p1',
          disposition: 'map',
          fields: { date: { target: 'title', replace: true } },
        },
      ],
    };
    const plan = planExchange(envelope, incomplete, target);
    expect(plan.applicable).toBe(false);
    expect(plan.rows[0]?.reasons).toEqual(
      expect.arrayContaining(['ticket_owned_field', 'unreviewed_field']),
    );
    expect(() => applyExchange(plan, plan.digest, envelope, target)).toThrow();
    const duplicate = captureExchange(
      bytes('{"records":[{"id":"x","fields":{}},{"id":"x","fields":{}}]}'),
      metadata,
    );
    expect(() => planExchange(duplicate, { version: 1, records: [] }, target)).toThrow();
    const skipped = planExchange(
      envelope,
      {
        version: 1,
        records: [
          { source_id: 's1', disposition: 'skip', reason: 'Outside approved scope', fields: {} },
        ],
      },
      target,
    );
    expect(skipped.post_sha256).toBe(skipped.target_sha256);
    expect(skipped.rows[0]?.action).toBe('skip');
    expect(skipped.rows[0]?.fields.map((field) => field.disposition)).toEqual(['skip', 'skip']);
    const contradictory = planExchange(
      envelope,
      {
        version: 1,
        records: [
          { source_id: 's1', disposition: 'skip', reason: 'Excluded', target_id: 'p1', fields: {} },
        ],
      },
      target,
    );
    expect(contradictory.applicable).toBe(false);
    expect(contradictory.rows[0]?.reasons).toContain('contradictory_skip_mapping');
    expect(
      planExchange(
        envelope,
        { version: 1, records: [{ source_id: 's1', disposition: 'skip', fields: {} }] },
        target,
      ).applicable,
    ).toBe(false);
  });
  it('rejects duplicate keys, unsafe numbers, unsafe keys and malformed encodings', () => {
    for (const value of [
      '{"a":1,"a":2}',
      '1000000000000000100',
      '9007199254740992',
      '-9007199254740992',
      '0.1234567890123456789',
      '{"__proto__":{}}',
      '{"constructor":1}',
      '1'.repeat(129),
    ])
      expect(() => parseExchangeJson(bytes(value))).toThrow();
    expect(() => parseExchangeJson(new Uint8Array([0xff]))).toThrow();
    expect(parseExchangeJson(bytes('{"a":0.125,"b":1e3}'))).toEqual({ a: 0.125, b: 1000 });
  });
});
