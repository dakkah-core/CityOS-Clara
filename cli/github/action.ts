/**
 * `clara github action <mode>` (D12, D-133): what Clara's GitHub Action runs. Each mode is code
 * here, run in the same process as any other command and through the same operations; the
 * composite action in `action/` only sets up Node and calls this.
 */
import { closest, fail } from '../../library/errors.js';
import type { Context } from '../run.js';
import { type ActionsRun, actionsRun, CREDENTIAL_VARIABLES } from './actions.js';

type Mode = (context: Context, run: ActionsRun, input: Record<string, unknown>) => Promise<number>;

const MODES: Record<string, () => Promise<Mode>> = {
  validate: async () => (await import('./validate.js')).validate,
  sync: async () => (await import('./sync.js')).syncMode,
  routines: async () => (await import('./routines.js')).routinesMode,
  publish: async () => (await import('./publish.js')).publish,
  digest: async () => (await import('./digest.js')).digest,
  work: async () => (await import('./work.js')).workMode,
};

/** The modes there are, in the order the help lists them. */
export const ACTION_MODES = Object.keys(MODES);

export async function githubAction(
  context: Context,
  input: Record<string, unknown>,
): Promise<number> {
  const mode = typeof input.mode === 'string' ? input.mode : '';
  const load = Object.hasOwn(MODES, mode) ? MODES[mode] : undefined;
  if (load === undefined) {
    const near = closest(mode, ACTION_MODES);
    throw fail(
      'INVALID_INPUT',
      `"${mode.slice(0, 40)}" is not a mode of Clara's GitHub Action.`,
      `${near === undefined ? '' : `Did you mean ${near}? `}The modes are ${ACTION_MODES.join(', ')}.`,
    );
  }
  const run = actionsRun(context.io.env);
  forgetCredentials(context.io.env);
  return (await load())(context, run, input);
}

/**
 * Takes the token and the runner's other credentials out of this process's environment once
 * `run` holds the token. Everything Clara starts, git and the hooks git runs among them, would
 * inherit them otherwise; now only the calls that reach GitHub get the token, each in its own
 * environment.
 */
function forgetCredentials(env: Record<string, string | undefined>): void {
  for (const name of CREDENTIAL_VARIABLES) {
    delete env[name];
    delete process.env[name];
  }
  // Git can also take Authorization headers directly from indexed environment config. Those
  // inherited values must not reach the Action's commit hooks; the pull and push receive their
  // own explicit, one-command credentials from `gitCredentials` instead.
  const gitConfig = /^GIT_CONFIG_(?:COUNT|PARAMETERS|KEY_\d+|VALUE_\d+)$/u;
  for (const name of new Set([...Object.keys(env), ...Object.keys(process.env)])) {
    if (!gitConfig.test(name)) continue;
    delete env[name];
    delete process.env[name];
  }
}
