/**
 * Seed the current dev:preview temporary board with clearly synthetic Program data.
 *
 * This deliberately uses the same Clara operation engine as the product UI. It refuses
 * non-preview paths, non-DEV boards, nonempty portfolios, archived records, and existing
 * unrelated work so it cannot silently seed a user's board or overwrite existing data.
 * The six-item preview storyboard is intentionally smaller than the eight-item tracked
 * fixture at test/fixtures/program-demo/README.md: the fixture covers three ticket links and
 * two relationship types for regression coverage, while the live preview focuses on one
 * resolved ticket and one clearly labeled missing-link state for a less crowded UI review.
 *
 * Run with:
 *   npx tsx scripts/program-tracker/seed-preview.ts --dry-run <temp>/.clara
 *   npx tsx scripts/program-tracker/seed-preview.ts --seed <temp>/.clara
 */

import { tmpdir } from 'node:os';
import { systemEnv } from '../../library/env.js';
import { boardGet } from '../../library/ops/board.js';
import { execute } from '../../library/ops/engine.js';
import { programGet, programProject, programSave } from '../../library/ops/program.js';
import { ticketCreate, ticketGet, ticketList } from '../../library/ops/tickets.js';
import { type Program, validateProgram } from '../../library/program/model.js';
import { diskLocalStore, diskStorage } from '../../library/storage/fs.js';
import { resolvePreviewBoardPath } from './preview-path.js';

const [mode, rawBoardPath] = process.argv.slice(2);
if (mode !== '--dry-run' && mode !== '--seed') {
  throw new Error('Choose --dry-run or --seed, followed by the dev:preview .clara path.');
}
if (rawBoardPath === undefined) throw new Error('Pass the current dev:preview .clara path.');

const boardPath = resolvePreviewBoardPath(rawBoardPath, tmpdir());

const session = {
  storage: diskStorage(boardPath),
  env: systemEnv(),
  local: diskLocalStore(boardPath),
};
const actor = 'preview';
const board = (await execute(boardGet, session, actor, {})).value;
const live = (await execute(ticketList, session, actor, { query: '', archived: false })).value;
const archived = (await execute(ticketList, session, actor, { query: '', archived: true })).value;
const currentProgram = (await execute(programGet, session, actor, {})).value;

const expectedTicketTitle = 'Synthetic board task for Program preview';
const existingSeedTicket = live.tickets.find(
  (ticket) => ticket.title === expectedTicketTitle && ticket.labels.includes('preview-only'),
);
const resumeOnlySeedTicket = live.tickets.length === 1 && existingSeedTicket !== undefined;
if (board.config.key !== 'DEV' || board.config.name !== 'Development preview') {
  throw new Error('Refusing to seed a board that is not the DEV Development preview board.');
}
if (board.problems.length > 0)
  throw new Error('Refusing to seed a preview board with unreadable files.');
if (archived.count > 0) throw new Error('Refusing to seed a preview board with archived tickets.');
if (
  board.sprints.length > 0 ||
  board.releases.length > 0 ||
  board.views.length > 0 ||
  board.agents.length > 0
) {
  throw new Error(
    'Refusing to seed a preview board that already has sprints, releases, agents or saved views.',
  );
}
if (currentProgram.exists) throw new Error('Refusing to replace an existing Program portfolio.');
if (live.tickets.length > 0 && !resumeOnlySeedTicket) {
  throw new Error('Refusing to seed a preview board that already has unrelated live tickets.');
}

if (mode === '--dry-run') {
  console.log(
    JSON.stringify({
      mode: 'dry-run',
      project_key: board.config.key,
      existing_live_tickets: live.count,
      existing_archived_tickets: archived.count,
      portfolio_exists: currentProgram.exists,
      portfolio_items: currentProgram.program.items.length,
      writes: 0,
      ready_to_seed: true,
    }),
  );
  process.exit(0);
}

const sample: Program = {
  version: 1,
  sources: [
    {
      id: 'sample-reference',
      title: 'Synthetic preview reference',
      owner: 'Demo only',
      revision: 'sample-v1',
      observed_at: new Date().toISOString(),
      classification: 'synthetic',
    },
  ],
  items: [
    {
      id: 'sample-program-root',
      title: 'Synthetic platform delivery',
      kind: 'program',
      status: 'active',
      health: 'watch',
      owner: 'Demo only',
      child_inventory: 'complete',
      weight: 1,
      schedule_state: 'scheduled',
      start_date: '2026-12-10',
      due_date: '2027-02-15',
    },
    {
      id: 'sample-workstream',
      title: 'Client readiness workstream',
      kind: 'workstream',
      parent_id: 'sample-program-root',
      status: 'active',
      health: 'on track',
      owner: 'Demo only',
      child_inventory: 'complete',
      weight: 1,
      schedule_state: 'scheduled',
      start_date: '2026-12-15',
      due_date: '2027-01-30',
      source_ids: ['sample-reference'],
    },
    {
      id: 'sample-linked-task',
      title: 'Old synthetic ticket snapshot',
      kind: 'task',
      parent_id: 'sample-workstream',
      status: 'planned',
      health: 'on track',
      owner: 'Snapshot owner',
      progress: 73,
      child_inventory: 'complete',
      weight: 1,
      schedule_state: 'scheduled',
      start_date: '2026-12-15',
      due_date: '2027-01-12',
      ticket_id: 'DEV-1',
      source_ids: ['sample-reference'],
    },
    {
      id: 'sample-program-only',
      title: 'Program-only operating model',
      kind: 'task',
      parent_id: 'sample-workstream',
      status: 'active',
      health: 'watch',
      owner: 'Demo only',
      progress: 40,
      child_inventory: 'complete',
      weight: 1,
      schedule_state: 'unscheduled',
      source_ids: ['sample-reference'],
    },
    {
      id: 'sample-unscheduled-work',
      title: 'Unscheduled validation',
      kind: 'task',
      parent_id: 'sample-program-root',
      status: 'planned',
      health: 'unknown',
      owner: null,
      progress: 0,
      child_inventory: 'complete',
      weight: 1,
      schedule_state: 'unscheduled',
    },
    {
      id: 'sample-missing-link',
      title: 'Intentional missing-link example',
      kind: 'task',
      parent_id: 'sample-program-root',
      status: 'waiting',
      health: 'unknown',
      owner: null,
      progress: null,
      child_inventory: 'unknown',
      weight: 1,
      schedule_state: 'unknown',
      ticket_id: `${board.config.key}-9999999`,
    },
  ],
  relationships: [
    {
      id: 'sample-dependency',
      from_id: 'sample-linked-task',
      to_id: 'sample-program-only',
      kind: 'blocks',
      source_ids: ['sample-reference'],
    },
  ],
};

validateProgram(sample);
const ticketId =
  existingSeedTicket?.id ??
  (
    await execute(ticketCreate, session, actor, {
      title: expectedTicketTitle,
      type: 'task',
      status: 'todo',
      priority: 'p2',
      labels: ['synthetic', 'preview-only', 'program-demo'],
      description:
        'Synthetic preview-only ticket. This record exists only to demonstrate a selected-board Program link.',
      criteria: ['This is disposable demonstration content; it is not CityOS tracker data.'],
    })
  ).value.ticket.id;
const ticketReadback = (await execute(ticketGet, session, actor, { id: ticketId })).value.ticket;
const programForSave = validateProgram({
  ...sample,
  items: sample.items.map((item) =>
    item.id === 'sample-linked-task' ? { ...item, ticket_id: ticketReadback.id } : item,
  ),
});
const readbackBeforeSave = (await execute(programGet, session, actor, {})).value;
if (readbackBeforeSave.exists)
  throw new Error('Portfolio appeared while preview data was being prepared.');
await execute(programSave, session, actor, {
  program: programForSave,
  ...(readbackBeforeSave.version === null ? {} : { version: readbackBeforeSave.version }),
});
const after = (await execute(programGet, session, actor, {})).value;
const projection = (await execute(programProject, session, actor, {})).value;
const finalBoard = (await execute(boardGet, session, actor, {})).value;
if (
  !after.exists ||
  after.program.items.length !== programForSave.items.length ||
  after.program.relationships.length !== sample.relationships.length ||
  !after.program.items.some((item) => item.ticket_id === ticketReadback.id) ||
  !projection.items.some(
    (item) => item.item_id === 'sample-linked-task' && item.state === 'resolved_live',
  )
) {
  throw new Error('Preview sample readback did not match the seeded records.');
}
console.log(
  JSON.stringify({
    mode: 'seeded',
    project_key: finalBoard.config.key,
    live_tickets: finalBoard.tickets.length,
    portfolio_items: after.program.items.length,
    program_relationships: after.program.relationships.length,
    sources: after.program.sources.length,
    intentional_missing_link: true,
    data_label: 'synthetic preview-only; not CityOS tracker data',
  }),
);
