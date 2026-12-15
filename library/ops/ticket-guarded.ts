/** Person-only, selected-board ticket edits. This operation does not establish Program membership. */
import { z } from 'zod';
import { fail } from '../errors.js';
import { archivePath, CONFIG_PATH, ticketPath } from '../format/paths.js';
import { assigneeSchema, titleSchema, whySchema } from '../model/schemas.js';
import { STATUSES } from '../model/types.js';
import { idIn, ticketResult } from './common.js';
import { defineOperation } from './define.js';
import { ticketAssign, ticketUpdate } from './tickets.js';
import { ticketMove } from './workflow.js';

export const ticketEditGuarded = defineOperation({
  name: 'ticket.edit_guarded',
  title: 'Edit a ticket with its observed file tag',
  description:
    'Applies one title, status or assignee change using the existing ticket policy. Requires the selected board key and the live ticket file tag observed by the caller. Does not validate Program membership or write the portfolio. On a stale tag, reload and review the change again.',
  input: z.strictObject({
    board_key: z
      .string()
      .min(1)
      .max(100)
      .describe('Key of the selected board when the edit was reviewed.'),
    id: idIn.describe('Ticket ID on the selected board.'),
    expected_tag: z
      .string()
      .min(1)
      .max(1024)
      .describe('Live ticket file tag observed before review.'),
    change: z
      .discriminatedUnion('kind', [
        z.strictObject({ kind: z.literal('title'), title: titleSchema }),
        z.strictObject({
          kind: z.literal('status'),
          to: z.enum(STATUSES),
          why: whySchema.optional(),
        }),
        z.strictObject({ kind: z.literal('assignee'), assignee: assigneeSchema.nullable() }),
      ])
      .describe('One reviewed title, status or assignee change.'),
  }),
  output: ticketResult,
  callers: ['person'],
  doors: ['rest', 'sdk'],
  readOnly: false,
  async run(tx, input) {
    const id = tx.ticketId(input.id);
    const path = ticketPath(id);
    const archived = archivePath(id);
    const stale = () =>
      fail(
        'STALE_EDIT',
        `${id} or the selected board changed since this edit was reviewed.`,
        'Reload the ticket and review the change again. No automatic rebase is performed.',
        { ticket: id },
      );
    if (input.board_key !== tx.config.key) throw stale();
    // Never prefer a live file over a conflicting archived or unreadable file.
    if (tx.board.tags.has(archived)) throw stale();
    const ticket = tx.ticket(id);
    if (tx.board.tags.get(path) !== input.expected_tag) throw stale();
    const check = async () => {
      const [live, archive, config, version] = await Promise.all([
        tx.storage.read(path),
        tx.storage.read(archived),
        tx.storage.read(CONFIG_PATH),
        tx.storage.version(),
      ]);
      if (
        live?.tag !== input.expected_tag ||
        archive !== null ||
        config?.tag !== tx.board.tags.get(CONFIG_PATH) ||
        version !== tx.board.version
      )
        throw stale();
    };
    await check();
    let result: { ticket: typeof ticket };
    switch (input.change.kind) {
      case 'title':
        result = await ticketUpdate.run(
          tx,
          ticketUpdate.input.parse({ id, title: input.change.title }),
        );
        break;
      case 'status':
        result = await ticketMove.run(
          tx,
          ticketMove.input.parse({ id, to: input.change.to, why: input.change.why }),
        );
        break;
      case 'assignee':
        result = await ticketAssign.run(
          tx,
          ticketAssign.input.parse({ id, assignee: input.change.assignee }),
        );
        break;
    }
    // Also verify no-op edits: there may be no conditional commit to check their tag.
    await check();
    return result;
  },
});
