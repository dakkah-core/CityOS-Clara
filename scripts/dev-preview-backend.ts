// A disposable preview server. Only scripts/dev-preview.mjs supplies these settings.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { systemEnv } from '../library/env.js';
import { fail } from '../library/errors.js';
import { execute } from '../library/ops/engine.js';
import { projectInit } from '../library/ops/project.js';
import { diskLocalStore, diskStorage } from '../library/storage/fs.js';
import { startServer } from '../server/index.js';

const board = process.env.CLARA_PREVIEW_BOARD;
const key = process.env.CLARA_PREVIEW_KEY;
const port = Number(process.env.CLARA_PREVIEW_BACKEND_PORT ?? '0');
if (!board || !key || !Number.isInteger(port) || port < 0 || port > 65535) {
  throw new Error('The development preview must be started through npm run dev:preview.');
}

const storage = diskStorage(board);
const session = { storage, env: systemEnv(), local: diskLocalStore(board) };
if (!existsSync(join(board, 'config.json'))) {
  await execute(projectInit, session, 'preview', { key: 'DEV', name: 'Development preview' });
}
const server = await startServer({
  session,
  actor: 'preview',
  port,
  key,
  simulation: 'Development preview: an isolated temporary board, not CityOS data.',
  approve: async () => {
    throw fail(
      'LAND_BLOCKED',
      'This development preview cannot approve and land work.',
      'Use a normal Clara board with a configured checkout and landing policy.',
    );
  },
  onBug: (error) => console.error('Preview backend error:', error),
});
process.stdout.write(`CLARA_PREVIEW_READY ${server.port}\n`);

async function stop(): Promise<void> {
  await server.close();
  process.exit(0);
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
