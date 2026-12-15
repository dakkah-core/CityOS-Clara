/** File rehearsal only: fixed names in a new test-owned temporary directory. */
import { lstatSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  applyExchange,
  applyGraphExchange,
  captureExchange,
  type GraphExchangeMapping,
  planExchange,
  planGraphExchange,
  rollbackExchange,
  rollbackGraphExchange,
} from '../../library/program/exchange-candidate.js';
import { byteHash } from '../../library/program/exchange-json.js';
import { tempDir } from '../helpers/tmp.js';

const source = Buffer.from('{"records":[{"id":"s1","fields":{"date":"2026-12-20"}}]}\n');
const original = Buffer.from(
  '{ "version":1,"items":[{"id":"p1","title":"Original","kind":"task","child_inventory":"complete"}],"sources":[],"relationships":[] }\r\n',
);

function fixture() {
  const root = realpathSync(tempDir('clara-exchange-rehearsal-'));
  const path = (name: 'source.json' | 'target.json' | 'prepared.json' | 'next.json') => {
    const file = join(root, name);
    if (dirname(file) !== root || realpathSync(dirname(file)) !== root)
      throw new Error('Unsafe fixture');
    return file;
  };
  writeFileSync(path('source.json'), source, { flag: 'wx' });
  writeFileSync(path('target.json'), original, { flag: 'wx' });
  const readTarget = () => {
    const file = path('target.json');
    if (!lstatSync(file).isFile() || realpathSync(file) !== file) throw new Error('Unsafe fixture');
    return readFileSync(file);
  };
  const envelope = captureExchange(readFileSync(path('source.json')), {
    namespace: 'synthetic',
    revision: 'r1',
    observed_at: '2026-12-15T00:00:00Z',
  });
  const plan = planExchange(
    envelope,
    {
      version: 1,
      records: [
        {
          source_id: 's1',
          target_id: 'p1',
          disposition: 'map',
          fields: { date: { target: 'due_date' } },
        },
      ],
    },
    readTarget(),
  );
  return { path, readTarget, envelope, plan };
}

describe('disposable file exchange rehearsal', () => {
  it('reads back a prepared write after a lost receipt and restores exact bytes only if unchanged', () => {
    const { path, readTarget, envelope, plan } = fixture();
    const applied = applyExchange(plan, plan.digest, envelope, readTarget());
    if (applied.receipt === null) throw new Error('Expected a new application');
    // Record the intended receipt before replacing the target. Simulate losing the caller's
    // response after the rename; the stored preparation and readback establish the outcome.
    writeFileSync(path('prepared.json'), JSON.stringify(applied.receipt), { flag: 'wx' });
    writeFileSync(path('next.json'), applied.bytes, { flag: 'wx' });
    expect(byteHash(readTarget())).toBe(plan.target_sha256);
    renameSync(path('next.json'), path('target.json'));
    const stored = JSON.parse(
      readFileSync(path('prepared.json'), 'utf8'),
    ) as typeof applied.receipt;
    expect(byteHash(readTarget())).toBe(stored.after_sha256);
    expect(applyExchange(plan, plan.digest, envelope, readTarget()).replay).toBe(true);
    const restored = rollbackExchange(stored, readTarget(), plan, plan.digest, envelope);
    writeFileSync(path('next.json'), restored, { flag: 'wx' });
    renameSync(path('next.json'), path('target.json'));
    expect(readTarget()).toEqual(original);
    expect(readFileSync(path('source.json'))).toEqual(source);
  });

  it('refuses a changed target before apply or rollback without overwriting it', () => {
    const { path, readTarget, envelope, plan } = fixture();
    const applied = applyExchange(plan, plan.digest, envelope, readTarget());
    if (applied.receipt === null) throw new Error('Expected a new application');
    const concurrent = Buffer.from('{"concurrent":true}\n');
    writeFileSync(path('target.json'), concurrent);
    expect(() => applyExchange(plan, plan.digest, envelope, readTarget())).toThrow(
      'Target changed',
    );
    expect(() =>
      rollbackExchange(applied.receipt, readTarget(), plan, plan.digest, envelope),
    ).toThrow();
    expect(readTarget()).toEqual(concurrent);
  });

  it('reads back and rolls back a graph proposal on an isolated copy', () => {
    const root = tempDir('clara-graph-rehearsal-');
    const fixtureRoot = join('test', 'fixtures', 'program-exchange');
    const before = readFileSync(join(fixtureRoot, 'target.json'));
    const targetPath = join(root, 'target.json');
    const nextPath = join(root, 'next.json');
    writeFileSync(targetPath, before, { flag: 'wx' });
    const envelope = captureExchange(readFileSync(join(fixtureRoot, 'source.json')), {
      namespace: 'synthetic',
      revision: 'r1',
      observed_at: '2026-12-15T00:00:00Z',
    });
    const mapping = JSON.parse(
      readFileSync(join(fixtureRoot, 'mapping.json'), 'utf8'),
    ) as GraphExchangeMapping;
    const plan = planGraphExchange(envelope, mapping, before);
    const applied = applyGraphExchange(plan, plan.digest, envelope, readFileSync(targetPath));
    if (!applied.receipt) throw new Error('Expected a new application');
    writeFileSync(nextPath, applied.bytes, { flag: 'wx' });
    expect(byteHash(readFileSync(targetPath))).toBe(plan.target_sha256);
    renameSync(nextPath, targetPath);
    const observed = readFileSync(targetPath);
    expect(byteHash(observed)).toBe(plan.post_sha256);
    expect(applyGraphExchange(plan, plan.digest, envelope, observed).replay).toBe(true);
    const restored = rollbackGraphExchange(applied.receipt, observed, plan, plan.digest, envelope);
    writeFileSync(nextPath, restored, { flag: 'wx' });
    renameSync(nextPath, targetPath);
    expect(readFileSync(targetPath)).toEqual(before);
  });
});
