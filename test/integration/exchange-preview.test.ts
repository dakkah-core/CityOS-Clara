import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join('test', 'fixtures', 'program-exchange');
const files = ['source.json', 'mapping.json', 'target.json'].map((name) => join(root, name));
const args = [
  '--import',
  'tsx',
  'scripts/program-tracker/preview-exchange.ts',
  '--source',
  join(root, 'source.json'),
  '--mapping',
  join(root, 'mapping.json'),
  '--target',
  join(root, 'target.json'),
  '--namespace',
  'synthetic',
  '--revision',
  'r1',
  '--observed-at',
  '2026-12-15T00:00:00Z',
];

describe('read-only exchange preview command', () => {
  it('reports a graph plan without changing the supplied files or exposing full bytes', () => {
    const before = files.map((file) => readFileSync(file));
    const result = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 30_000 });
    expect(result.status).toBe(0);
    const review = JSON.parse(result.stdout);
    expect(review).toMatchObject({ version: 2, applicable: true, source_namespace: 'synthetic' });
    expect(review.rows).toHaveLength(4);
    expect(review).not.toHaveProperty('pre_base64');
    expect(review).not.toHaveProperty('post_base64');
    expect(files.map((file) => readFileSync(file))).toEqual(before);
  });

  it('fails safely for an unreadable input', () => {
    const result = spawnSync(process.execPath, [...args, '--source', 'missing-private-file.json'], {
      encoding: 'utf8',
      timeout: 30_000,
    });
    expect(result.status).toBe(1);
    expect(result.stderr).not.toContain('missing-private-file');
  });
});
