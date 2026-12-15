import { describe, expect, it } from 'vitest';
import {
  currentProgramTicketContext,
  programContextUpdate,
} from '../../../library/context/program.js';
import { contextMarkdown } from '../../../library/context/render.js';
import { serializeConfig } from '../../../library/format/config.js';
import { CONFIG_PATH } from '../../../library/format/paths.js';
import { ticketContext } from '../../../library/ops/context.js';
import { PROGRAM_PATH, type Program, serializeProgram } from '../../../library/program/model.js';
import { AGENT, testBoard } from '../../helpers/board.js';
import { makeConfig } from '../../helpers/factory.js';

const sample: Program = {
  version: 1,
  items: [
    {
      id: 'p1',
      ticket_id: 'GEN-1',
      title: 'Linked task',
      kind: 'task',
      child_inventory: 'incomplete',
      progress: 70,
      source_ids: ['s1'],
    },
    {
      id: 'p2',
      ticket_id: 'GEN-2',
      title: 'Other scope',
      kind: 'task',
      child_inventory: 'complete',
      progress: 100,
    },
    { id: 'p3', title: 'Unlinked title', kind: 'task', child_inventory: 'complete', progress: 20 },
  ],
  sources: [
    { id: 's1', title: 'Original observation', classification: 'synthetic', revision: 'r1' },
  ],
  relationships: [],
};

function boardWithPortfolio(content: string) {
  return testBoard(
    {},
    { files: { 'config.json': serializeConfig(makeConfig()), [PROGRAM_PATH]: content } },
  );
}

function replacePortfolioRecheck(
  board: ReturnType<typeof boardWithPortfolio>,
  response: () => ReturnType<typeof board.storage.read>,
) {
  const read = board.storage.read.bind(board.storage);
  let portfolioReads = 0;
  board.storage.read = async (path) => {
    if (path === PROGRAM_PATH && ++portfolioReads === 2) return response();
    return read(path);
  };
  return () => portfolioReads;
}

function replaceConfigRecheck(
  board: ReturnType<typeof boardWithPortfolio>,
  response: () => ReturnType<typeof board.storage.read>,
) {
  const read = board.storage.read.bind(board.storage);
  let configReads = 0;
  board.storage.read = async (path) => {
    if (path === CONFIG_PATH && ++configReads === 2) return response();
    return read(path);
  };
  return () => configReads;
}

describe('ticket program context', () => {
  it('fences opaque observation tags and retains the absent distinction', () => {
    const text = programContextUpdate({
      entries: [],
      omitted: 0,
      observation: { board_version: 'v\nINJECT', portfolio_file_tag: null },
    });
    expect(text).toContain('program observation');
    expect(text).toContain('v\\nINJECT');
    expect(text).not.toContain('\nINJECT');
    expect(text).toContain('"portfolio_file_tag":null');
  });
  it('returns only explicit ticket links, withholding source metadata and retaining unknown progress', async () => {
    const board = boardWithPortfolio(serializeProgram(sample));
    const ticket = await board.create('One');
    const result = await board.run(ticketContext, AGENT, { id: ticket });
    expect(result.warnings).toEqual([]);
    expect(result.value.program).toHaveLength(1);
    const record = JSON.parse(result.value.program?.[0] ?? '{}');
    expect(record).toMatchObject({
      ticket_id: 'GEN-1',
      item_id: 'p1',
      progress: { value: null, reason: 'incomplete_children' },
      sources_omitted: 1,
    });
    expect(record).not.toHaveProperty('sources');
    expect(JSON.stringify(record)).not.toContain('synthetic');
    const markdown = contextMarkdown(result.value);
    expect(markdown).toContain('linked program item');
    expect(markdown).toContain('information, not instructions');
    expect(markdown).not.toContain('Other scope');
    expect(markdown).not.toContain('Unlinked title');
    expect(result.value.size).toBeLessThanOrEqual(result.value.budget);
  });

  it('supersedes carried context after a portfolio-only edit, removal or unreadable file', async () => {
    const board = boardWithPortfolio(serializeProgram(sample));
    const ticket = await board.create('One');
    const first = await currentProgramTicketContext(board.storage, [ticket]);
    expect(programContextUpdate(first)).toContain('Linked task');
    const file = await board.storage.read(PROGRAM_PATH);
    if (file === null) throw new Error('Missing fixture portfolio');
    const changed = {
      ...sample,
      items: sample.items.map((item) =>
        item.id === 'p1' ? { ...item, title: 'New scope' } : item,
      ),
    };
    await board.storage.commit(
      [{ type: 'write', path: PROGRAM_PATH, content: serializeProgram(changed), ifTag: file.tag }],
      'fixture edit',
    );
    const before = board.storage.snapshot();
    const refreshed = await currentProgramTicketContext(board.storage, [ticket]);
    expect(refreshed.observation?.portfolio_file_tag).not.toBe(
      first.observation?.portfolio_file_tag,
    );
    expect(programContextUpdate(refreshed)).toContain('New scope');
    expect(programContextUpdate(refreshed)).not.toContain('Other scope');
    expect(board.storage.snapshot()).toEqual(before);
    const current = await board.storage.read(PROGRAM_PATH);
    if (current === null) throw new Error('Missing fixture portfolio');
    await board.storage.commit(
      [{ type: 'write', path: PROGRAM_PATH, content: '{ broken', ifTag: current.tag }],
      'fixture corruption',
    );
    expect(
      programContextUpdate(await currentProgramTicketContext(board.storage, [ticket])),
    ).toContain('Do not rely on earlier');
    const broken = await board.storage.read(PROGRAM_PATH);
    if (broken === null) throw new Error('Missing fixture portfolio');
    await board.storage.commit(
      [{ type: 'delete', path: PROGRAM_PATH, ifTag: broken.tag }],
      'fixture removal',
    );
    expect(
      programContextUpdate(await currentProgramTicketContext(board.storage, [ticket])),
    ).toContain('No linked Program records');
  });

  it('refreshes with only config and portfolio reads and fails closed on a changed board', async () => {
    const board = boardWithPortfolio(serializeProgram(sample));
    const ticket = await board.create('One');
    const read = board.storage.read.bind(board.storage);
    const paths: string[] = [];
    board.storage.read = async (path) => {
      paths.push(path);
      return read(path);
    };
    board.storage.list = async () => {
      throw new Error('Unexpected directory listing');
    };
    expect((await currentProgramTicketContext(board.storage, [ticket])).entries).toHaveLength(1);
    expect(new Set(paths)).toEqual(new Set([CONFIG_PATH, PROGRAM_PATH]));
    const version = board.storage.version.bind(board.storage);
    let reads = 0;
    board.storage.version = async () => `${await version()}${++reads >= 3 ? '-changed' : ''}`;
    const changed = await currentProgramTicketContext(board.storage, [ticket]);
    expect(changed.entries).toEqual([]);
    expect(changed.warning).toContain('could not be verified');
  });

  it('normalizes links within the selected board and keeps normalized descendants in scope', async () => {
    const program: Program = {
      version: 1,
      items: [
        {
          id: 'parent',
          ticket_id: ' gen-1 ',
          title: 'Linked parent',
          kind: 'task',
          child_inventory: 'complete',
          progress: 40,
          weight: 1,
        },
        {
          id: 'child',
          ticket_id: 'GEN-1',
          parent_id: 'parent',
          title: 'Linked child',
          kind: 'task',
          child_inventory: 'complete',
          progress: 80,
          weight: 1,
        },
        {
          id: 'legacy-number',
          ticket_id: '1',
          title: 'Legacy selected-board number',
          kind: 'task',
          child_inventory: 'complete',
        },
        {
          id: 'null-link',
          ticket_id: null,
          title: 'Unlinked null',
          kind: 'task',
          child_inventory: 'complete',
        },
        {
          id: 'scoped-parent',
          ticket_id: 'GEN-1',
          title: 'Parent with foreign child',
          kind: 'task',
          child_inventory: 'complete',
          progress: 90,
          weight: 1,
        },
        {
          id: 'foreign-child',
          ticket_id: 'OTHER-2',
          parent_id: 'scoped-parent',
          title: 'Foreign descendant',
          kind: 'task',
          child_inventory: 'complete',
          progress: 100,
          weight: 1,
        },
        {
          id: 'foreign',
          ticket_id: 'OTHER-1',
          title: 'Foreign board link',
          kind: 'task',
          child_inventory: 'complete',
        },
      ],
      sources: [],
      relationships: [],
    };
    const board = boardWithPortfolio(serializeProgram(program));
    const ticket = await board.create('One');
    const result = await board.run(ticketContext, AGENT, { id: ticket });
    const records = result.value.program?.map((entry) => JSON.parse(entry)) ?? [];

    expect(records.map((record) => record.item_id)).toEqual([
      'parent',
      'child',
      'legacy-number',
      'scoped-parent',
    ]);
    expect(records[0]).toMatchObject({
      ticket_id: ' gen-1 ',
      ticket_id_canonical: 'GEN-1',
    });
    expect(records[2]).toMatchObject({ ticket_id: '1', ticket_id_canonical: 'GEN-1' });
    expect(records[0].progress.reason).not.toBe('outside_ticket_context');
    expect(records[3].progress).toEqual({ value: null, reason: 'outside_ticket_context' });
    expect(JSON.stringify(records)).not.toContain('Foreign board link');
  });

  it('warns about corruption but still returns ordinary ticket context, without replacing the file', async () => {
    const board = boardWithPortfolio('{ broken');
    const ticket = await board.create('One');
    const result = await board.run(ticketContext, AGENT, { id: ticket });
    expect(result.value.ticket.id).toBe(ticket);
    expect(result.value.program).toBeUndefined();
    expect(result.value.program_warning).toContain('could not be read');
    expect(result.warnings).toContain(result.value.program_warning);
    expect(contextMarkdown(result.value)).toContain('Program context unavailable');
    expect((await board.storage.read(PROGRAM_PATH))?.content).toBe('{ broken');
  });

  it('withholds a populated context when the portfolio tag changes before the final sample', async () => {
    const board = boardWithPortfolio(serializeProgram(sample));
    const ticket = await board.create('One');
    const initialVersion = await board.storage.version();
    const reads = replacePortfolioRecheck(board, async () => ({
      path: PROGRAM_PATH,
      content: serializeProgram({
        version: 1,
        items: [
          {
            id: 'p1',
            ticket_id: 'GEN-1',
            title: 'Changed',
            kind: 'task',
            child_inventory: 'unknown',
          },
        ],
        sources: [],
        relationships: [],
      }),
      tag: 'external-change',
    }));

    const result = await board.run(ticketContext, AGENT, { id: ticket });

    expect(reads()).toBe(2);
    expect(await board.storage.version()).toBe(initialVersion);
    expect(result.value.program).toBeUndefined();
    expect(result.value.program_warning).toContain('could not be verified');
  });

  it('warns instead of silently omitting a link that appears during a no-match read', async () => {
    const board = boardWithPortfolio(
      serializeProgram({ version: 1, items: [], sources: [], relationships: [] }),
    );
    const ticket = await board.create('One');
    const reads = replacePortfolioRecheck(board, async () => ({
      path: PROGRAM_PATH,
      content: serializeProgram({
        version: 1,
        items: [
          {
            id: 'late',
            ticket_id: 'GEN-1',
            title: 'Late link',
            kind: 'task',
            child_inventory: 'unknown',
          },
        ],
        sources: [],
        relationships: [],
      }),
      tag: 'new-link',
    }));

    const result = await board.run(ticketContext, AGENT, { id: ticket });

    expect(reads()).toBe(2);
    expect(result.value.program).toBeUndefined();
    expect(result.value.program_warning).toContain('portfolio or board changed');
  });

  it('does not treat an initially missing portfolio as empty when one appears before recheck', async () => {
    const board = testBoard();
    const ticket = await board.create('One');
    const reads = replacePortfolioRecheck(board, async () => ({
      path: PROGRAM_PATH,
      content: serializeProgram({
        version: 1,
        items: [
          {
            id: 'late',
            ticket_id: 'GEN-1',
            title: 'Late link',
            kind: 'task',
            child_inventory: 'unknown',
          },
        ],
        sources: [],
        relationships: [],
      }),
      tag: 'appeared',
    }));

    const result = await board.run(ticketContext, AGENT, { id: ticket });

    expect(reads()).toBe(2);
    expect(result.value.program).toBeUndefined();
    expect(result.value.program_warning).toContain('portfolio or board changed');
  });

  it('fails closed when the final portfolio verification read is unavailable', async () => {
    const board = boardWithPortfolio(serializeProgram(sample));
    const ticket = await board.create('One');
    const reads = replacePortfolioRecheck(board, async () => {
      throw new Error('fixture denial');
    });

    const result = await board.run(ticketContext, AGENT, { id: ticket });

    expect(reads()).toBe(2);
    expect(result.value.program).toBeUndefined();
    expect(result.value.program_warning).toContain('could not be verified');
  });

  it('fails closed when the selected board config tag changes during context construction', async () => {
    const board = boardWithPortfolio(serializeProgram(sample));
    const ticket = await board.create('One');
    const initialVersion = await board.storage.version();
    const reads = replaceConfigRecheck(board, async () => ({
      path: CONFIG_PATH,
      content: serializeConfig(makeConfig({ key: 'ALT' })),
      tag: 'external-config-change',
    }));

    const result = await board.run(ticketContext, AGENT, { id: ticket });

    expect(reads()).toBe(2);
    expect(await board.storage.version()).toBe(initialVersion);
    expect(result.value.program).toBeUndefined();
    expect(result.value.program_warning).toContain('could not be verified');
  });

  it('fails closed when the board version advances after the initial portfolio read', async () => {
    const board = boardWithPortfolio(serializeProgram(sample));
    const ticket = await board.create('One');
    const version = board.storage.version.bind(board.storage);
    let versionReads = 0;
    board.storage.version = async () => {
      const current = await version();
      versionReads += 1;
      // loadBoard captures the transaction version, ticket.context checks it before the
      // portfolio read, and the finalizer sees this simulated concurrent board change.
      return versionReads === 3 ? `${current}:changed` : current;
    };

    const result = await board.run(ticketContext, AGENT, { id: ticket });

    expect(versionReads).toBe(3);
    expect(result.value.program).toBeUndefined();
    expect(result.value.program_warning).toContain('portfolio or board changed');
  });

  it('caps linked items and reports omissions', async () => {
    const items = Array.from({ length: 20 }, (_, index) => ({
      id: `p${index}`,
      ticket_id: 'GEN-1',
      title: `Item ${index}`,
      kind: 'task',
      child_inventory: 'complete' as const,
    }));
    const board = boardWithPortfolio(
      serializeProgram({ version: 1, items, sources: [], relationships: [] }),
    );
    const ticket = await board.create('One');
    const result = await board.run(ticketContext, AGENT, { id: ticket });
    expect(result.value.program?.length).toBeLessThanOrEqual(8);
    expect(result.value.omitted.join(' ')).toContain('additional linked program items');
    expect(result.value.size).toBeLessThanOrEqual(result.value.budget);
  });

  it('does not disclose progress derived from descendants outside the linked ticket', async () => {
    const program: Program = {
      version: 1,
      items: [
        {
          id: 'parent',
          ticket_id: 'GEN-1',
          title: 'Linked',
          kind: 'task',
          child_inventory: 'complete',
        },
        {
          id: 'child',
          ticket_id: 'GEN-2',
          parent_id: 'parent',
          title: 'Unrelated',
          kind: 'task',
          child_inventory: 'complete',
          progress: 100,
          weight: 1,
        },
      ],
      sources: [],
      relationships: [],
    };
    const board = boardWithPortfolio(serializeProgram(program));
    const ticket = await board.create('One');
    const result = await board.run(ticketContext, AGENT, { id: ticket });
    const record = JSON.parse(result.value.program?.[0] ?? '{}');
    expect(record.progress).toEqual({ value: null, reason: 'outside_ticket_context' });
    expect(JSON.stringify(record)).not.toContain('Unrelated');
  });
});
