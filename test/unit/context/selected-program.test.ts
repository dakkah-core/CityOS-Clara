import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readSelectedProgramContext } from '../../../library/context/selected-program.js';
import { memoryStorage } from '../../../library/storage/memory.js';

const config = readFileSync('test/fixtures/program-demo/clara/config.json', 'utf8');
const portfolio = (title = 'Selected\u202e item') =>
  JSON.stringify({
    version: 1,
    items: [{ id: 'selected', title, kind: 'task', child_inventory: 'unknown', source_ids: ['s'] }],
    sources: [{ id: 's', title: 'Source\u200b label', uri: 'https://example.invalid/secret' }],
    relationships: [],
  });

async function fixture(content = portfolio()) {
  const storage = memoryStorage({ 'config.json': config, 'program/portfolio.json': content });
  const expected = {
    version: await storage.version(),
    key: 'DEM',
    configTag: (await storage.read('config.json'))?.tag,
  };
  return { storage, expected };
}

describe('explicit selected Program context', () => {
  it('fences visible data, excludes source URIs and leaves the board unchanged', async () => {
    const { storage, expected } = await fixture();
    const before = storage.snapshot();
    const selected = await readSelectedProgramContext(storage, 'selected', expected);
    expect(selected.prompt).toContain('<U+202E>');
    expect(selected.prompt).toContain('<U+200B>');
    expect(selected.prompt).not.toContain('example.invalid');
    expect(selected).toMatchObject({ item_id: 'selected', source_count: 1, omitted_sources: 0 });
    expect(storage.snapshot()).toEqual(before);
  });

  it('rejects missing, stale and oversized context', async () => {
    const { storage, expected } = await fixture();
    await expect(readSelectedProgramContext(storage, 'missing', expected)).rejects.toThrow();
    await expect(
      readSelectedProgramContext(storage, 'selected', { ...expected, version: 'stale' }),
    ).rejects.toThrow();
    const huge = JSON.parse(portfolio());
    huge.sources[0].title = '\u202e'.repeat(500);
    huge.sources[0].classification = '\u202e'.repeat(500);
    huge.sources[0].revision = '\u202e'.repeat(500);
    const oversized = await fixture(JSON.stringify(huge));
    await expect(
      readSelectedProgramContext(oversized.storage, 'selected', oversized.expected),
    ).rejects.toThrow();
  });

  it('rejects a portfolio changed during the read', async () => {
    const { storage, expected } = await fixture();
    const read = storage.read.bind(storage);
    let count = 0;
    storage.read = async (path) => {
      if (path === 'program/portfolio.json' && ++count === 2) {
        await storage.commit(
          [{ type: 'write', path, content: portfolio('Changed') }],
          'external edit',
        );
      }
      return read(path);
    };
    await expect(readSelectedProgramContext(storage, 'selected', expected)).rejects.toThrow();
  });
});
