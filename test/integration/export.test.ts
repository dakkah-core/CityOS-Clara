/**
 * `clara export --static` (D12, D-132) on a real board: the web app's build copied into a
 * folder of the repository, with the board written into its page. The page is compared with a
 * snapshot kept in the repository, so a change to what a public board shows is seen in review.
 *
 * The build here is a small stand-in with the shape of the real one, so the test does not
 * depend on `npm run build` having run; the browser tests open a real export.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SNAPSHOT_ELEMENT, type Snapshot } from '../../library/export/snapshot.js';
import { VERSION } from '../../library/version.js';
import { type CliSession, cliSession } from '../helpers/cli.js';
import { tempDir } from '../helpers/tmp.js';
import { webBuild } from '../helpers/web.js';

/** A small board with a sprint under way, some of it done and some of it stuck. */
async function board(options: { git?: boolean } = {}): Promise<CliSession> {
  const s = cliSession(options);
  // No agent CLIs on PATH, so the board kept is the same on every machine.
  await s.ok(['init', '--yes', '--key', 'APP', '--name', 'Ledger'], { env: { PATH: '' } });
  await s.ok(['sprint', 'create', 'Sign-in week', '--start', '2026-11-16', '--end', '2026-11-27']);
  await s.ok(['add', 'Send sign-in links by email', '--sprint', 'S1', '--points', '3']);
  await s.ok(['add', 'Expire sign-in links', '--sprint', 'S1', '--points', '2', '-l', 'auth']);
  await s.ok(['add', 'Rate-limit sign-in attempts', '--priority', 'p1']);
  await s.ok(['sprint', 'start', 'S1']);
  await s.ok(['move', '1', 'done']);
  await s.ok(['claim', '2']);
  await s.ok([
    'block',
    '2',
    'Waiting on the mail provider',
    '--question',
    'Keep links for 15 minutes or an hour?',
  ]);
  return s;
}

/** The snapshot written into an exported page. */
function snapshotIn(page: string): Snapshot {
  const open = `<script type="application/json" id="${SNAPSHOT_ELEMENT}">`;
  const start = page.indexOf(open) + open.length;
  return JSON.parse(page.slice(start, page.indexOf('</script>', start))) as Snapshot;
}

describe('clara export --static', () => {
  it('writes the board into the web app as a site, and the page matches the one kept', async () => {
    const s = await board();
    const build = webBuild();
    const out = await s.ok(['export', '--static', '--out', 'site'], { webBuild: build });
    const site = join(s.dir, 'site');
    const page = readFileSync(join(site, 'index.html'), 'utf8');
    const { at } = snapshotIn(page);
    expect(at).toMatch(/^2026-11-16T09:00:\d\d\.000Z$/u);
    expect(out.trim().split('\n')).toEqual([
      `Wrote the board to site: 3 tickets, as it stands at ${at}.`,
      'Publish the folder as it is: the page asks nothing of the network, and nobody can change the board from it.',
    ]);
    expect(readdirSync(site).sort()).toEqual(['assets', 'index.html']);
    expect(readdirSync(join(site, 'assets')).sort()).toEqual([
      'index-4f2a9c.js',
      'index-81be07.css',
    ]);

    // The version of Clara changes with every release, and the board's version ends in random
    // hex with every write; nothing else here changes by itself.
    const taken = snapshotIn(page);
    const { version } = taken.board as { version: string };
    expect(version).toMatch(/^\d+-[0-9a-f]{8}$/u);
    const kept = page
      .replaceAll(`"clara":"${VERSION}"`, '"clara":"<version>"')
      .replaceAll(`"version":"${version}"`, '"version":"<board version>"')
      // Program link answers also carry their selected-board version fence. Its digest includes
      // the fixture's generated event ids, so normalize it just like the top-level version.
      .replace(/"board_version":"[^"]+"/gu, '"board_version":"<board version>"');
    await expect(kept).toMatchFileSnapshot('../fixtures/export/index.html');
    // The same snapshot laid out, so a change to it reads in review.
    const snapshot = JSON.parse(
      JSON.stringify(taken).replace(
        /"board_version":"[^"]+"/gu,
        '"board_version":"<board version>"',
      ),
    ) as Snapshot;
    const snapshotWithVersion = {
      ...snapshot,
      clara: '<version>',
      board: { ...(snapshot.board as object), version: '<board version>' },
    };
    await expect(`${JSON.stringify(snapshotWithVersion, null, 2)}\n`).toMatchFileSnapshot(
      '../fixtures/export/snapshot.json',
    );
    expect(page).toContain('<title>Ledger · Clara</title>');
  });

  it('holds what the page needs and nothing kept only on this machine', async () => {
    const s = await board();
    await s.ok(['export', '--static', '--out', 'site'], { webBuild: webBuild() });
    const snapshot = snapshotIn(readFileSync(join(s.dir, 'site', 'index.html'), 'utf8'));
    expect(snapshot.commit).toBeUndefined();
    expect(Object.keys(snapshot.answers)).toEqual(
      expect.arrayContaining([
        'ticket.get {"id":"APP-1"}',
        'ticket.get {"id":"APP-3"}',
        'sprint.burndown {"id":"S1"}',
        'insights.flow {"days":28}',
        'knowledge.pages {}',
      ]),
    );
    expect(JSON.stringify(snapshot)).not.toContain(s.dir);
  });

  it('says which commit the board was at, but only when the board is committed', async () => {
    const s = await board({ git: true });
    const build = webBuild();
    const before = await s.ok(['export', '--static', '--out', 'site'], { webBuild: build });
    expect(before).toContain(', with changes not committed yet.');
    s.git('add', '.clara');
    s.git('commit', '-q', '-m', 'chore(board): plan the sign-in week');
    const head = s.git('rev-parse', 'HEAD').trim();

    const json = JSON.parse(
      await s.ok(['export', '--static', '--out', 'site', '--json'], { webBuild: build }),
    );
    const page = readFileSync(join(s.dir, 'site', 'index.html'), 'utf8');
    const snapshot = snapshotIn(page);
    expect(json).toEqual({
      folder: join(s.dir, 'site'),
      at: snapshot.at,
      commit: head,
      tickets: 3,
      events: snapshot.events.length,
    });
    expect(snapshot.commit).toBe(head);
    // The site itself is not the board, so writing it leaves the board committed.
    expect(await s.ok(['export', '--static', '--out', 'site'], { webBuild: build })).toContain(
      `, at commit ${head.slice(0, 7)}.`,
    );
  });

  it('replaces a board it wrote before, keeping files such as CNAME', async () => {
    const s = await board();
    const build = webBuild();
    await s.ok(['export', '--static', '--out', 'site'], { webBuild: build });
    writeFileSync(join(s.dir, 'site', 'CNAME'), 'roadmap.example.com\n');
    writeFileSync(join(s.dir, 'site', 'assets', 'index-old000.js'), 'export {};\n');
    await s.ok(['add', 'Show the sign-in history']);
    await s.ok(['export', '--static', '--out', 'site'], { webBuild: build });
    const site = join(s.dir, 'site');
    expect(readdirSync(site).sort()).toEqual(['CNAME', 'assets', 'index.html']);
    expect(readFileSync(join(site, 'CNAME'), 'utf8')).toBe('roadmap.example.com\n');
    expect(existsSync(join(site, 'assets', 'index-old000.js'))).toBe(false);
    expect(existsSync(join(site, '.vite'))).toBe(false);
    const page = readFileSync(join(site, 'index.html'), 'utf8');
    expect(page.match(/id="clara-snapshot"/gu)).toHaveLength(1);
    expect(snapshotIn(page).answers).toHaveProperty(['ticket.get {"id":"APP-4"}']);
  });

  it('writes only into a folder of its own inside the repository', async () => {
    const s = await board();
    const outside = tempDir('clara-outside-');
    const build = webBuild(join(s.dir, 'build'));
    symlinkSync(outside, join(s.dir, 'public'));
    writeFileSync(join(s.dir, 'notes.txt'), 'Ask about the mail provider.\n');
    mkdirSync(join(s.dir, 'docs'));
    writeFileSync(join(s.dir, 'docs', 'index.html'), '<p>Our own docs.</p>\n');
    const refusals: [string, string, string][] = [
      ['../site', 'INVALID_PATH', 'is outside the repository'],
      [join(outside, 'site'), 'INVALID_PATH', 'is outside the repository'],
      ['public', 'INVALID_PATH', 'is outside the repository'],
      ['public/site', 'INVALID_PATH', 'is outside the repository'],
      ['.', 'INVALID_PATH', 'is the repository itself'],
      ['.git/site', 'INVALID_PATH', 'is inside .git'],
      ['.clara/site', 'INVALID_PATH', 'is inside .clara'],
      ['build', 'INVALID_PATH', "holds the web app's build"],
      ['build/site', 'INVALID_PATH', "holds the web app's build"],
      ['notes.txt', 'INVALID_PATH', 'is a file'],
      ['docs', 'ALREADY_EXISTS', 'is not a board Clara exported'],
    ];
    for (const [out, code, said] of refusals) {
      const refused = await s.clara(['export', '--static', '--out', out, '--json'], {
        webBuild: build,
      });
      expect(refused.code, out).not.toBe(0);
      expect(JSON.parse(refused.err).error.code, out).toBe(code);
      expect(refused.err, out).toContain(said);
    }
    expect(readdirSync(outside)).toEqual([]);
    expect(readFileSync(join(s.dir, 'docs', 'index.html'), 'utf8')).toBe('<p>Our own docs.</p>\n');
    expect(readdirSync(join(s.dir, 'build')).sort()).toEqual(['.vite', 'assets', 'index.html']);
  });

  it('never writes through a link in a board it wrote before', async () => {
    const s = await board();
    const build = webBuild();
    const outside = tempDir('clara-outside-');
    const theirs = join(outside, 'profile');
    writeFileSync(theirs, 'export PATH=/usr/bin\n');
    // Written with `/`, as Clara names a path in a message on every system.
    const names = ['index.html', 'CNAME', 'assets/theirs.js'];
    for (const [n, name] of names.entries()) {
      const out = `site${n}`;
      await s.ok(['export', '--static', '--out', out], { webBuild: build });
      const link = join(s.dir, out, name);
      rmSync(link, { force: true });
      symlinkSync(theirs, link);
      const refused = await s.clara(['export', '--static', '--out', out, '--json'], {
        webBuild: build,
      });
      expect(refused.code, name).not.toBe(0);
      expect(JSON.parse(refused.err).error.code, name).toBe('INVALID_PATH');
      expect(refused.err, name).toContain(`${out}/${name} is a link`);
    }
    expect(readFileSync(theirs, 'utf8')).toBe('export PATH=/usr/bin\n');
  });

  it('says what it needs to write a site', async () => {
    const s = await board();
    const build = webBuild();
    const noStatic = await s.clara(['export', '--out', 'site', '--json'], { webBuild: build });
    expect(JSON.parse(noStatic.err).error).toMatchObject({
      code: 'INVALID_INPUT',
      hint: 'Run `clara export --static --out site`, or `clara export --format csv`.',
    });
    const noOut = await s.clara(['export', '--static', '--json'], { webBuild: build });
    expect(JSON.parse(noOut.err).error.code).toBe('INVALID_INPUT');
    expect(noOut.err).toContain('needs a folder to write the website into');
    const noBuild = await s.clara(['export', '--static', '--out', 'site', '--json']);
    expect(JSON.parse(noBuild.err).error).toMatchObject({ code: 'NOT_FOUND' });
    expect(noBuild.err).toContain('npm run build');
    expect(existsSync(join(s.dir, 'site'))).toBe(false);
  });
});
