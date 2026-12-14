import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseConfig } from '../../../library/format/config.js';
import { parseTicket } from '../../../library/format/ticket.js';
import { validateProgram } from '../../../library/program/model.js';

describe('synthetic Program review fixture', () => {
  it('keeps the manual visual-review portfolio valid and internally linked to DEM tickets', () => {
    const fixtureRoot = resolve(process.cwd(), 'test/fixtures/program-demo/clara');
    const config = parseConfig(readFileSync(resolve(fixtureRoot, 'config.json'), 'utf8'));
    const program = validateProgram(
      JSON.parse(readFileSync(resolve(fixtureRoot, 'program/portfolio.json'), 'utf8')),
    );
    const ticketRoot = resolve(fixtureRoot, 'tickets');
    const bundledTicketIds = readdirSync(ticketRoot)
      .filter((name) => name.endsWith('.md'))
      .map((name) => parseTicket(readFileSync(resolve(ticketRoot, name), 'utf8')).id)
      .sort();
    const linkedIds = program.items
      .flatMap((item) => (typeof item.ticket_id === 'string' ? [item.ticket_id] : []))
      .sort();

    expect(config.key).toBe('DEM');
    expect(program.items).toHaveLength(8);
    expect(linkedIds).toEqual(['DEM-1', 'DEM-2', 'DEM-3', 'DEM-99']);
    expect(bundledTicketIds).toEqual(['DEM-1', 'DEM-2', 'DEM-3']);
    expect(linkedIds.filter((id) => bundledTicketIds.includes(id))).toEqual(bundledTicketIds);
    expect(linkedIds.filter((id) => !bundledTicketIds.includes(id))).toEqual(['DEM-99']);
    expect(program.relationships.map((edge) => edge.kind).sort()).toEqual([
      'depends_on',
      'supports',
    ]);
  });
});
