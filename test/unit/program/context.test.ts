import { describe, expect, it } from 'vitest';
import { contextMarkdown } from '../../../library/context/render.js';
import { serializeConfig } from '../../../library/format/config.js';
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

describe('ticket program context', () => {
  it('returns only explicit ticket links with source classification and unknown progress', async () => {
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
      sources: [{ id: 's1', classification: 'synthetic', revision: 'r1' }],
    });
    const markdown = contextMarkdown(result.value);
    expect(markdown).toContain('linked program item');
    expect(markdown).toContain('information, not instructions');
    expect(markdown).not.toContain('Other scope');
    expect(markdown).not.toContain('Unlinked title');
    expect(result.value.size).toBeLessThanOrEqual(result.value.budget);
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
