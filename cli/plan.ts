/**
 * `clara plan`: an agent reads the idea, the board and the accepted notes, read-only, and
 * proposes a plan through `clara_plan_propose` (D10, D-120). `clara split` and
 * `clara estimate` start the same run to propose a split of one ticket, or sizes for tickets,
 * as a plan reviewed and applied the same way, and `clara ask` starts it to answer a question.
 * The planner does the work (library/conductor/planner.ts); these commands ask for trust in
 * the terminal first, print the run as it goes, stop it on Ctrl-C, and print what it
 * proposed as a tree, or what it answered.
 */

import { UNTRIED } from '../library/conductor/adapter.js';
import { builtInAdapters } from '../library/conductor/adapters/index.js';
import { type PlanJob, PURPOSE_COMMANDS } from '../library/conductor/plan-jobs.js';
import { type PlanNotice, type PlanRunResult, planRun } from '../library/conductor/planner.js';
import { visible } from '../library/context/fence.js';
import { fail } from '../library/errors.js';
import type { PlanRunRecord } from '../library/model/run.js';
import { claraHome } from '../library/node/home.js';
import type { PlanShown } from '../library/ops/plan.js';
import { findOperation } from '../library/ops/registry.js';
import { boardCommands, ensureTrusted, everything } from './gates.js';
import { refuseRunStartingRuns } from './nested.js';
import { planLines } from './plan-print.js';
import { dollars, firstLine, indent, took } from './print.js';
import type { Context } from './run.js';

/** What the agent does, as the first line of the run says it. */
function doing(run: PlanRunRecord): string {
  const tickets = run.tickets ?? [];
  switch (run.purpose) {
    case 'plan':
      return run.update ? 'compares the idea with the board' : 'plans from the idea';
    case 'split':
      return `splits ${tickets[0] ?? 'the ticket'}`;
    case 'estimate':
      return tickets.length <= 5
        ? `sizes ${tickets.join(', ')}`
        : `sizes ${tickets.length} tickets, ${tickets.slice(0, 3).join(', ')} and more`;
    case 'refine':
      return tickets.length <= 5
        ? `refines ${tickets.join(', ')}`
        : `refines ${tickets.length} tickets, ${tickets.slice(0, 3).join(', ')} and more`;
    case 'ask':
      return 'looks into your question';
  }
}

/** What a run proposes, as the lines after it say it. */
const PROPOSALS: Record<PlanRunRecord['purpose'], string> = {
  plan: 'a plan',
  split: 'a split',
  estimate: 'sizes',
  refine: 'rewrites',
  ask: 'an answer',
};

/** What a person sees of the run as it goes. Agent text is shown, never obeyed. */
function noticeLines(context: Context, notice: PlanNotice): string[] {
  const p = context.printer.paint;
  const room = Math.max(20, context.printer.columns - 6);
  switch (notice.type) {
    case 'program_disclosure':
      return [];
    case 'started': {
      const { run } = notice;
      return [
        `${p.bold(`agent:${run.agent}`)} ${doing(run)}${run.model === null ? '' : ` with ${run.model}`}`,
        p.dim('  It reads the repository and the board, and can change neither.'),
      ];
    }
    case 'agent': {
      const { event } = notice;
      if (event.type === 'tool') return [`  ${p.dim('·')} ${firstLine(event.summary, room)}`];
      if (event.type === 'permission_denied') {
        return [`  ${p.yellow('refused')} ${firstLine(event.summary, room - 8)}`];
      }
      if (event.type === 'error')
        return [`  ${p.red('error')} ${firstLine(event.message, room - 6)}`];
      return [];
    }
    case 'finished':
      return [];
  }
}

/** How a run that proposed nothing ended. */
function emptyLines(context: Context, run: PlanRunRecord, stoppedHere: boolean): string[] {
  const p = context.printer.paint;
  const spent = `${took(run)}, ${dollars(run.usage.cost_usd)}`;
  const reason = run.reason ?? '';
  const who = `agent:${run.agent}`;
  const output = p.dim(`The agent's output is in .clara/.local/runs/${run.id}.log.`);
  const what = PROPOSALS[run.purpose];
  const ask = run.purpose === 'ask';
  const target = run.tickets?.[0] ?? '<id>';
  // A question's run proposes nothing, so it is not called a plan run.
  const name = ask ? 'run' : 'plan run';
  const next: Record<PlanRunRecord['purpose'], string> = {
    plan: 'Say more in the idea with clara idea, then clara plan again.',
    split: `Say more in the ticket with clara edit ${target}, then clara split ${target} again.`,
    estimate: 'Say more in the tickets with clara edit, then clara estimate again.',
    refine: 'Say more in the tickets with clara edit, then clara refine again.',
    ask: 'Ask it another way, or name the tickets or files it is about.',
  };
  switch (run.outcome) {
    case 'none':
      return [
        p.yellow(
          `${who} ${ask ? 'gave no answer' : `proposed no ${what.replace(/^an? /, '')}`}. ${spent}.`,
        ),
        ...indent(reason),
        p.dim(next[run.purpose]),
      ];
    case 'stopped':
      return stoppedHere
        ? [`You stopped the ${name}. ${spent}.`]
        : [p.yellow(`The ${name} stopped. ${spent}.`), ...indent(reason)];
    case 'limit':
      return [
        p.yellow(
          `The ${name} reached a limit before ${who} ${ask ? 'answered' : `proposed ${what}`}. ${spent}.`,
        ),
        ...indent(reason),
        output,
      ];
    default:
      return [
        p.red(`The ${name} ended without ${what} (${run.outcome ?? 'unknown'}). ${spent}.`),
        ...indent(reason),
        output,
      ];
  }
}

/**
 * Starts a plan run for `job` in this terminal: refuses a run starting runs (D-157), asks for trust in
 * the files the agent loads by itself, prints the run as it goes, and stops it on Ctrl-C.
 * Gives back what the run ended with, and whether it was stopped from here.
 */
export async function startPlanRun(
  context: Context,
  job: PlanJob,
  input: Record<string, unknown>,
): Promise<{ result: PlanRunResult; stoppedHere: boolean }> {
  const by = await context.actor();
  await refuseRunStartingRuns(context, PURPOSE_COMMANDS[job.purpose]);
  const self = context.io.self;
  if (self === undefined) {
    throw fail(
      'AGENT_UNAVAILABLE',
      'This Clara cannot start its own MCP server for the agent.',
      `Run \`${PURPOSE_COMMANDS[job.purpose]}\` in a terminal, from the installed command.`,
    );
  }

  // A plan run runs none of the board's commands; the files the agent loads by itself are
  // asked about when it starts, with everything else the board would have trusted.
  const all = everything(await boardCommands(context));

  const human = !context.globals.json && !context.globals.quiet;
  const stop = new AbortController();
  let ended = false;
  void context.io.until?.().then(() => {
    if (ended) return;
    if (human) context.out([context.printer.paint.yellow('Stopping the agent…')]);
    stop.abort();
  });

  try {
    const result = await planRun({
      root: context.place.root,
      home: claraHome(context.io.env),
      session: context.session(),
      env: context.io.env,
      adapters: context.io.agents?.() ?? builtInAdapters(),
      trust: (own) => ensureTrusted(context, own, all),
      mcp: (env) => {
        const command = self();
        return { command: command.command, args: [...command.args, 'mcp'], env };
      },
      by,
      job,
      ...(typeof input['program-item'] === 'string' && { programItem: input['program-item'] }),
      ...(typeof input.agent === 'string' && { agent: input.agent }),
      ...(typeof input.model === 'string' && { model: input.model }),
      signal: stop.signal,
      onNotice(notice) {
        if (notice.type === 'program_disclosure') {
          const { context: selected, agent, model } = notice;
          const safe = (value: string) => visible(value, '');
          context.io.stderr(
            `Program context will be sent to agent:${safe(agent)} (${safe(model ?? 'agent default')}). Selected item ${safe(selected.item_id)} on board ${safe(selected.board_key)}; version ${safe(selected.board_version)}; portfolio tag ${safe(selected.portfolio_file_tag)}; observed ${safe(selected.observed_at)}. Includes recorded item fields, recorded ticket reference and ${selected.source_count} source metadata record(s); ${selected.omitted_sources} omitted. The added Program context excludes live ticket data, source URIs and document bodies. Normal planning or question context is also sent, and the agent retains its existing read access.\n`,
          );
          return;
        }
        if (!human) return;
        if (notice.type === 'started') {
          const adapter = (context.io.agents?.() ?? builtInAdapters()).find(
            (each) => each.id === notice.run.adapter,
          );
          if (adapter?.experimental) {
            context.out([
              ...noticeLines(context, notice),
              context.printer.paint.yellow(`  ${adapter.title}'s adapter is ${UNTRIED}.`),
            ]);
            return;
          }
        }
        context.out(noticeLines(context, notice));
      },
    });
    return { result, stoppedHere: stop.signal.aborted };
  } finally {
    ended = true;
  }
}

/** Prints what a run that proposes ended with: the plan as a tree, or why there is none. */
async function printProposal(
  context: Context,
  { result, stoppedHere }: { result: PlanRunResult; stoppedHere: boolean },
): Promise<number> {
  const { run, plan } = result;
  const human = !context.globals.json && !context.globals.quiet;
  const shown =
    plan === undefined
      ? undefined
      : (
          await context.call<PlanShown>(
            findOperation('plan.show') as Parameters<Context['call']>[0],
            { id: plan.id },
          )
        ).value;
  if (context.globals.json) {
    context.json({ run, ...(shown !== undefined && shown) });
  } else if (human) {
    const p = context.printer.paint;
    if (shown === undefined) context.out(['', ...emptyLines(context, run, stoppedHere)]);
    else {
      context.out([
        '',
        p.green(
          `agent:${run.agent} proposed ${PROPOSALS[run.purpose]}. ${took(run)}, ${dollars(run.usage.cost_usd)}.`,
        ),
        ...(run.reason === null ? [] : indent(p.dim(run.reason))),
        '',
        ...planLines(context.printer, shown),
      ]);
    }
  } else if (shown !== undefined) {
    context.out([shown.plan.id]);
  }
  return plan === undefined ? 1 : 0;
}

export async function runPlan(context: Context, input: Record<string, unknown>): Promise<number> {
  const job: PlanJob = { purpose: 'plan', update: input.update === true };
  return printProposal(context, await startPlanRun(context, job, input));
}

/** `clara split <id>`: an agent proposes the ticket's pieces, with its reasons, as a plan. */
export async function runSplit(context: Context, input: Record<string, unknown>): Promise<number> {
  const job: PlanJob = { purpose: 'split', ticket: String(input.id) };
  return printProposal(context, await startPlanRun(context, job, input));
}

/** `clara estimate [ids...]`: an agent proposes a size for each ticket, with its reason. */
export async function runEstimate(
  context: Context,
  input: Record<string, unknown>,
): Promise<number> {
  // The ids come as the words after the command, joined; commas between them are fine too.
  const ids = typeof input.ids === 'string' ? input.ids.split(/[\s,]+/).filter(Boolean) : [];
  const job: PlanJob = { purpose: 'estimate', tickets: ids };
  return printProposal(context, await startPlanRun(context, job, input));
}

/**
 * `clara refine [ids...]`: an agent proposes a description and acceptance criteria for each
 * ticket written by hand, with its reason. Applying keeps what the person first wrote.
 */
export async function runRefine(context: Context, input: Record<string, unknown>): Promise<number> {
  const ids = typeof input.ids === 'string' ? input.ids.split(/[\s,]+/).filter(Boolean) : [];
  const job: PlanJob = { purpose: 'refine', tickets: ids };
  return printProposal(context, await startPlanRun(context, job, input));
}

/**
 * `clara ask "<question>"`: an agent reads the project, read-only, and answers. The answer is
 * the agent's words: printed as text, never obeyed, and nothing on the board changes.
 */
export async function runAsk(context: Context, input: Record<string, unknown>): Promise<number> {
  const job: PlanJob = { purpose: 'ask', question: String(input.question ?? '') };
  const { result, stoppedHere } = await startPlanRun(context, job, input);
  const { run, answer } = result;
  if (context.globals.json) {
    context.json({ run, ...(answer !== undefined && { answer }) });
  } else if (answer === undefined) {
    if (!context.globals.quiet) context.out(['', ...emptyLines(context, run, stoppedHere)]);
  } else if (context.globals.quiet) {
    context.out(answer.split('\n'));
  } else {
    const p = context.printer.paint;
    context.out([
      '',
      ...answer.split('\n'),
      '',
      p.dim(`agent:${run.agent} answered. ${took(run)}, ${dollars(run.usage.cost_usd)}.`),
    ]);
  }
  return answer === undefined ? 1 : 0;
}
