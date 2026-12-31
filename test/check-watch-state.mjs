// Focused part-A checks: injected discoveries, durable cursors, commands, locks and fail-closed files.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openWatchState, resolveGitDir, statePaths, validateLegacy } from '../core/watch-state.mjs';
const KIT = fileURLToPath(new URL('..', import.meta.url));
const CLI = join(KIT, 'core/watch-cli.mjs');
const MODULE = join(KIT, 'core/watch-state.mjs');
const SINCE = '1970-01-01T00:00:00Z';
const root = mkdtempSync(join(tmpdir(), 'agent-kit-watch-state-'));
const url = (name) => `https://github.com/o/r/issues/1#issuecomment-${name}`;
const environment = { ...process.env };
const fakeBin = join(root, 'fake bin');
mkdirSync(fakeBin);
const marker = join(root, 'gh-called');
writeFileSync(join(fakeBin, process.platform === 'win32' ? 'gh.cmd' : 'gh'), process.platform === 'win32'
  ? '@echo called > "%MARKER%"\r\n' : '#!/bin/sh\nprintf called > "$MARKER"\n');
if (process.platform !== 'win32') chmodSync(join(fakeBin, 'gh'), 0o755);
environment.PATH = `${fakeBin}${delimiter}${process.env.PATH ?? ''}`;
environment.MARKER = marker;
const repo = (name) => {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  const done = spawnSync('git', ['init', '--quiet'], { cwd: dir, encoding: 'utf8' });
  assert.equal(done.status, 0, done.stderr);
  return dir;
};
const run = (dir, args, { env = {}, ...options } = {}) => spawnSync(process.execPath, [CLI, ...args],
  { cwd: dir, encoding: 'utf8', ...options, env: { ...environment, ...env } });
const shell = (command, cwd) => process.platform === 'win32'
  ? spawnSync(command, { shell: true, cwd, encoding: 'utf8', env: environment })
  : spawnSync('bash', ['-c', command], { cwd, encoding: 'utf8', env: environment });
const gitDirs = new Map(), pathCache = new Map();
const gitDir = (dir) => gitDirs.get(dir) ?? gitDirs.set(dir, resolveGitDir(dir)).get(dir);
const paths = (dir) => pathCache.get(dir) ?? pathCache.set(dir, statePaths(gitDir(dir))).get(dir);
const open = (dir, options = {}) => openWatchState(dir, { gitDir: gitDir(dir), ...options });
const read = (dir) => readFileSync(paths(dir).statePath, 'utf8');
const stateOf = (dir) => JSON.parse(read(dir));
const line = (output, prefix) => output.split(/\r?\n/).find((text) => text.startsWith(prefix));
const payloads = (output) => output.split(/\r?\n/).filter((text) => ['first', 'second', 'issue', 'late', 'early', 'equal', 'ten', 'nine'].includes(text));
const ok = (done) => assert.equal(done.status, 0, done.stderr);
const bad = (done) => assert.notEqual(done.status, 0);
try {
  // Legacy validation, first-run initialization and no reset or repository switch.
  const project = repo('project with spaces');
  let done = run(project, ['o/r', SINCE, '0']);
  ok(done);
  const original = read(project);
  assert.deepEqual(stateOf(project).cursors, { comment: SINCE, issue: '0' });
  assert.deepEqual(stateOf(project).pending, []);
  for (const args of [['bad', SINCE, '0'], ['o/r', 'bad', '0'], ['o/r', SINCE, 'x']]) assert.throws(() => validateLegacy(...args), /usage/);
  done = run(project, ['bad', SINCE, '0']); bad(done); assert.match(done.stderr, /usage/); assert.equal(read(project), original);
  done = run(project, ['o/r', '2020-01-01T00:00:00Z', '99']); ok(done);
  assert.equal(read(project), original); assert.match(done.stdout, /Resume:/);
  done = run(project, ['other/r', SINCE, '0']); bad(done); assert.equal(read(project), original);
  // Injected discoveries deduplicate by exact URL and replay in discovery order.
  const a = url('a'), b = url('b'), issue = 'https://github.com/o/r/issues/8';
  const session = open(project);
  assert.equal(session.enqueue('comment', a, '2026-01-01T00:00:01Z', 'first'), true);
  assert.equal(session.enqueue('comments', b, '2026-01-01T00:00:02Z', 'second'), true);
  assert.equal(session.enqueue('issue', issue, '8', 'issue'), true);
  assert.equal(session.enqueue('comment', a, '2026-01-01T00:00:03Z', 'duplicate'), false);
  assert.deepEqual(session.replay().map((entry) => entry.payload), ['first', 'second', 'issue']);
  session.close();
  const beforeReplay = read(project);
  done = run(project, ['--resume']); ok(done);
  assert.deepEqual(payloads(done.stdout), ['first', 'second', 'issue']); assert.equal(read(project), beforeReplay);
  const elsewhere = join(root, 'another cwd'); mkdirSync(elsewhere);
  const resume = line(done.stdout, 'Resume: '); assert.ok(resume);
  done = shell(resume.slice('Resume: '.length), elsewhere); ok(done);
  assert.deepEqual(payloads(done.stdout), ['first', 'second', 'issue']);
  // Out-of-order acknowledgement cannot pass an earlier pending comment; repetition is idempotent.
  const ackB = line(done.stdout, `Acknowledge ${b}: `); assert.ok(ackB);
  done = shell(ackB.slice(`Acknowledge ${b}: `.length), elsewhere); ok(done);
  let state = stateOf(project);
  assert.deepEqual(state.pending.map((entry) => entry.url), [a, issue]);
  assert.equal(state.cursors.comment, SINCE); assert.equal(state.cursors.issue, '0');
  const afterAck = read(project);
  ok(run(project, ['--ack', b])); assert.equal(read(project), afterAck);
  bad(run(project, ['--ack', url('unknown')])); assert.equal(read(project), afterAck);
  const ackA = line(done.stdout, `Acknowledge ${a}: `); assert.ok(ackA);
  done = shell(ackA.slice(`Acknowledge ${a}: `.length), elsewhere); ok(done);
  state = stateOf(project);
  assert.equal(state.cursors.comment, '2026-01-01T00:00:02Z'); assert.equal(state.cursors.issue, '0');
  assert.deepEqual(state.pending.map((entry) => entry.url), [issue]);
  const dedup = open(project);
  assert.equal(dedup.enqueue('comment', a, '2026-01-01T00:00:04Z', 'again'), false); dedup.close();
  // Delivery without acknowledgement, including an interrupted process, is replayed again.
  const interrupted = spawnSync(process.execPath, ['--input-type=module', '-e',
    `import { openWatchState } from ${JSON.stringify(pathToFileURL(MODULE).href)}; const s = openWatchState(${JSON.stringify(project)}); console.log(s.replay().map((e) => e.payload).join('\\n')); process.exit(9);`],
  { cwd: project, encoding: 'utf8', env: environment });
  bad(interrupted); assert.match(interrupted.stdout, /issue/);
  done = run(project, ['--resume']); ok(done);
  assert.deepEqual(payloads(done.stdout), ['issue']); assert.equal(stateOf(project).cursors.comment, '2026-01-01T00:00:02Z');
  // Equal positions and out-of-order discoveries stop cursor advancement; issue cursors are independent.
  const ordering = repo('ordering');
  const ordered = open(ordering, { initialize: { repository: 'o/r', since: SINCE, seen: '0' } });
  const late = url('late'), early = url('early'), equal = url('equal');
  ordered.enqueue('comment', late, '2026-01-01T00:00:02Z', 'late');
  ordered.enqueue('comment', early, '2026-01-01T00:00:01Z', 'early');
  ordered.enqueue('comment', equal, '2026-01-01T00:00:01Z', 'equal');
  assert.deepEqual(ordered.replay().map((entry) => entry.payload), ['late', 'early', 'equal']);
  ordered.acknowledge(late); assert.equal(ordered.state.cursors.comment, SINCE);
  ordered.acknowledge(early); assert.equal(ordered.state.cursors.comment, SINCE);
  ordered.acknowledge(equal); assert.equal(ordered.state.cursors.comment, '2026-01-01T00:00:02Z');
  ordered.enqueue('issue', 'https://github.com/o/r/issues/10', '10', 'ten');
  ordered.enqueue('issue', 'https://github.com/o/r/issues/9', '9', 'nine');
  ordered.acknowledge('https://github.com/o/r/issues/10'); assert.equal(ordered.state.cursors.issue, '0');
  ordered.acknowledge('https://github.com/o/r/issues/9'); assert.equal(ordered.state.cursors.issue, '10');
  assert.equal(ordered.state.cursors.comment, '2026-01-01T00:00:02Z'); ordered.close();
  // A failed rename leaves the old state and no temporary file; malformed/unreadable state is never reset.
  const atomic = open(ordering, { rename: () => { throw new Error('interrupted rename'); } });
  const atomicBefore = readFileSync(atomic.statePath, 'utf8');
  assert.throws(() => atomic.enqueue('comment', url('atomic'), '2026-01-01T00:00:03Z', 'atomic'), /Cannot write/);
  assert.equal(readFileSync(atomic.statePath, 'utf8'), atomicBefore);
  assert.equal(readdirSync(dirname(atomic.statePath)).some((file) => file.endsWith('.tmp')), false); atomic.close();
  const broken = repo('broken');
  const brokenInit = open(broken, { initialize: { repository: 'o/r', since: SINCE, seen: '0' } }); brokenInit.close();
  const brokenPath = paths(broken).statePath;
  for (const content of ['{bad', '{"version":1}']) {
    writeFileSync(brokenPath, content); assert.throws(() => open(broken)); assert.equal(readFileSync(brokenPath, 'utf8'), content);
  }
  rmSync(brokenPath); mkdirSync(brokenPath); assert.throws(() => open(broken), /Cannot read/);
  // A second writer is refused with owner/path; normal close releases; stale and corrupt locks stay closed.
  const locked = repo('locked');
  const lockedInit = open(locked, { initialize: { repository: 'o/r', since: SINCE, seen: '0' } }); lockedInit.close();
  const held = open(locked);
  const owner = JSON.parse(readFileSync(held.lockPath, 'utf8')).pid;
  done = run(locked, ['--resume']); bad(done);
  assert.match(done.stderr, new RegExp(held.lockPath.replaceAll('\\', '\\\\'))); assert.match(done.stderr, new RegExp(String(owner)));
  held.close(); ok(run(locked, ['--resume']));
  const stale = JSON.stringify({ pid: 99999999, token: 'stale' }); writeFileSync(held.lockPath, stale);
  assert.throws(() => open(locked)); assert.equal(readFileSync(held.lockPath, 'utf8'), stale);
  writeFileSync(held.lockPath, 'not json'); assert.throws(() => open(locked), /unreadable lock/);
  rmSync(held.lockPath);
  // Git-dir resolution is relative to the root, accepts absolute paths, and never falls back on failure.
  const calls = [];
  assert.equal(resolveGitDir(project, (program, args, options) => { calls.push([program, args, options.cwd]); return '.git\n'; }), join(project, '.git'));
  const absolute = join(root, 'absolute git dir');
  assert.equal(resolveGitDir(project, () => ({ stdout: `${absolute}\n` })), absolute);
  assert.throws(() => resolveGitDir(project, () => { throw new Error('no git'); }), /Cannot resolve Git metadata/);
  assert.deepEqual(calls, [['git', ['rev-parse', '--git-dir'], project]]);
  const beforeNoGit = read(project); done = run(project, ['--resume'], { env: { PATH: '' } }); bad(done);
  assert.match(done.stderr, /Git metadata/); assert.equal(read(project), beforeNoGit);
  // Linked worktrees have distinct --git-dir state, removable with their metadata.
  const main = repo('worktree-main');
  ok(spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--allow-empty', '-m', 'init'], { cwd: main }));
  const linked = join(root, 'linked worktree');
  ok(spawnSync('git', ['worktree', 'add', '--detach', linked], { cwd: main, encoding: 'utf8' }));
  assert.notEqual(paths(main).statePath, paths(linked).statePath);
  const mainState = open(main, { initialize: { repository: 'o/r', since: SINCE, seen: '0' } });
  mainState.enqueue('issue', issue, '8', 'issue'); mainState.close();
  const linkedState = open(linked, { initialize: { repository: 'o/r', since: SINCE, seen: '0' } });
  assert.deepEqual(linkedState.replay(), []); linkedState.close();
  assert.equal(JSON.parse(readFileSync(paths(main).statePath, 'utf8')).pending.length, 1);
  assert.equal(existsSync(marker), false, 'the CLI must not invoke gh or write GitHub');
  console.log('Watch state: focused checks passed.');
} finally {
  rmSync(root, { recursive: true, force: true });
}
