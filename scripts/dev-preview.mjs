// Local-only, disposable Vite + source backend preview. It never opens a browser.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const temp = mkdtempSync(join(tmpdir(), 'clara-dev-preview-'));
const board = join(temp, '.clara');
const key = randomBytes(32).toString('base64url');
const backendScript = join(root, 'scripts', 'dev-preview-backend.ts');
let child;
let backendPort = 0;
let vite;
let stopped = false;
let restarting = false;
let pending = false;
let debounce;
const stopRequested = new Promise((done) => {
  process.once('SIGINT', done);
  process.once('SIGTERM', done);
  process.stdin.on('data', (data) => {
    if (String(data).trim().toLowerCase() === 'q') done(undefined);
  });
});

/** Only the exact child this process started is stopped. */
async function stopBackend() {
  const old = child;
  child = undefined;
  if (!old || old.exitCode !== null || old.signalCode !== null) return;
  await new Promise((done) => {
    const timer = setTimeout(() => {
      if (old.exitCode === null && old.signalCode === null) old.kill('SIGKILL');
    }, 5000);
    old.once('exit', () => {
      clearTimeout(timer);
      done(undefined);
    });
    old.kill('SIGTERM');
  });
}

async function startBackend() {
  const started = spawn(process.execPath, ['--import', 'tsx', backendScript], {
    cwd: root,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      CLARA_PREVIEW_BOARD: board,
      CLARA_PREVIEW_KEY: key,
      CLARA_PREVIEW_BACKEND_PORT: String(backendPort),
      CLARA_HOME: join(temp, 'clara-home'),
    },
  });
  child = started;
  await new Promise((resolveReady, rejectReady) => {
    let output = '';
    let ready = false;
    const timer = setTimeout(() => rejectReady(new Error('Preview backend did not start.')), 45000);
    started.once('error', (error) => {
      clearTimeout(timer);
      rejectReady(error);
    });
    started.once('exit', (code, signal) => {
      if (ready) {
        if (!stopped && child === started) console.error('Preview backend stopped unexpectedly.');
        return;
      }
      clearTimeout(timer);
      rejectReady(new Error(`Preview backend exited before starting (${code ?? signal}).`));
    });
    started.stderr.on('data', (data) => process.stderr.write(data));
    started.stdout.on('data', (data) => {
      output += String(data);
      const match = /CLARA_PREVIEW_READY (\d+)/.exec(output);
      if (match && !ready) {
        ready = true;
        backendPort = Number(match[1]);
        clearTimeout(timer);
        resolveReady(undefined);
      }
      if (output.length > 8192) output = output.slice(-8192);
    });
  });
}

async function restartBackend() {
  if (restarting) {
    pending = true;
    return;
  }
  restarting = true;
  do {
    pending = false;
    await stopBackend();
    if (stopped) break;
    try {
      await startBackend();
      console.log('Preview backend reloaded.');
    } catch (error) {
      console.error('Preview backend could not reload:', error.message);
    }
  } while (pending && !stopped);
  restarting = false;
}

function inside(path, folder) {
  const absolute = resolve(path);
  return absolute === folder || absolute.startsWith(`${folder}${sep}`);
}

try {
  await startBackend();
  const backendOrigin = `http://127.0.0.1:${backendPort}`;
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  let frontendPort = 0;
  vite = await createServer({
    root: join(root, 'web'),
    base: '/',
    configFile: false,
    publicDir: false,
    cacheDir: join(temp, 'vite-cache'),
    oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
    define: { __CLARA_PACKAGE__: JSON.stringify(pkg.name) },
    plugins: [
      {
        name: 'clara-preview-origin-check',
        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            const host = `127.0.0.1:${frontendPort}`;
            const origin = req.headers.origin;
            const site = req.headers['sec-fetch-site'];
            const write = !['GET', 'HEAD', 'OPTIONS'].includes((req.method ?? '').toUpperCase());
            if (
              req.headers.host !== host ||
              (origin !== undefined && origin !== `http://${host}`) ||
              (write &&
                (origin !== `http://${host}` || (site !== undefined && site !== 'same-origin')))
            ) {
              res.statusCode = 403;
              res.end('Preview accepts only same-origin requests on its loopback address.');
              return;
            }
            next();
          });
        },
      },
    ],
    server: {
      host: '127.0.0.1',
      port: 0,
      cors: false,
      open: false,
      fs: { strict: true, allow: [root] },
      proxy: {
        '/api': {
          target: backendOrigin,
          changeOrigin: true,
          configure(proxy) {
            proxy.on('proxyReq', (proxyRequest, request) => {
              // The middleware already checked the original Origin. Clara checks its own
              // backend origin, so translate only a present, previously validated header.
              if (request.headers.origin !== undefined)
                proxyRequest.setHeader('origin', backendOrigin);
            });
          },
        },
      },
    },
  });
  await vite.listen();
  const address = vite.httpServer?.address();
  if (!address || typeof address === 'string') throw new Error('Vite did not bind a TCP port.');
  frontendPort = address.port;

  const watched = [join(root, 'library'), join(root, 'server')].map((path) => resolve(path));
  vite.watcher.add([...watched, backendScript]);
  vite.watcher.on('all', (_event, path) => {
    if (stopped || !/\.(?:ts|tsx|js|mjs)$/.test(path)) return;
    if (resolve(path) !== backendScript && !watched.some((dir) => inside(path, dir))) return;
    clearTimeout(debounce);
    debounce = setTimeout(() => void restartBackend(), 250);
  });

  console.log(`Clara local development preview: http://127.0.0.1:${frontendPort}/#key=${key}`);
  console.log(`Temporary board: ${board}`);
  console.log(
    'Changes remain in this temporary folder. No browser is opened; Ctrl-C or q stops this preview.',
  );
  await stopRequested;
} finally {
  stopped = true;
  clearTimeout(debounce);
  await stopBackend();
  await vite?.close();
  process.stdin.pause();
  console.log(`Temporary preview data retained at ${temp}`);
}
