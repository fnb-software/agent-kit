// Focused watch checks: injected discoveries, durable cursors, commands, locks, fail-closed files and polling.
import assert from 'node:assert/strict';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ghRunner, waitForItems } from '../core/watch-poll.mjs';
import { openWatchState, resolveGitDir, statePaths, validateLegacy } from '../core/watch-state.mjs';
const KIT = fileURLToPath(new URL('..', import.meta.url));
const CLI = join(KIT, 'core/watch-cli.mjs');
const MODULE = join(KIT, 'core/watch-state.mjs');
const SINCE = '1970-01-01T00:00:00Z';
const INVALID_TIMES = ['2026-02-29T00:00:00Z', '2026-02-30T00:00:00Z', '2026-01-01T24:00:00Z', '2026-01-01T23:60:00Z'];
const INVALID_LEGACY = [['bad', SINCE, '0'], ['o/r?x', SINCE, '0'], ['o/r', 'x" or true', '0'], ['o/r', SINCE, '1)'], ['o/r', 'bad', '0'], ['o/r', SINCE, 'x'], ...INVALID_TIMES.map((at) => ['o/r', at, '0'])];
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
environment.IMPORTANT = 'DELAYED';
const repo = (name) => {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  const done = spawnSync('git', ['init', '--quiet'], { cwd: dir, encoding: 'utf8' });
  assert.equal(done.status, 0, done.stderr);
  return dir;
};
const run = (dir, args, { env = {}, ...options } = {}) => spawnSync(process.execPath, [CLI, ...args],
  { cwd: dir, encoding: 'utf8', ...options, env: { ...environment, ...env } });
const shell = (command, cwd, name = process.platform === 'win32' ? 'cmd' : 'posix') => {
  if (name === 'powershell') return spawnSync('powershell.exe', ['-NoProfile', '-Command', command], { cwd, encoding: 'utf8', env: environment });
  if (name === 'cmd') return spawnSync(command, { shell: process.env.ComSpec ?? 'cmd.exe', cwd, encoding: 'utf8', env: environment });
  return spawnSync('bash', ['-c', command], { cwd, encoding: 'utf8', env: environment });
};
const interactive = (program, args, input, cwd) => new Promise((resolve, reject) => {
  const child = spawn(program, args, { cwd, env: environment, stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk; }); child.stderr.on('data', (chunk) => { stderr += chunk; });
  child.on('error', reject); child.on('close', (status) => resolve({ status, stdout, stderr }));
  child.stdin.end(input);
});
const interactivePowerShell = (command, cwd) => interactive('powershell.exe', ['-NoProfile'], `${command}\nWrite-Output 'HOST-ALIVE'\n`, cwd);
const interactiveCmd = (command, cwd) => interactive(process.env.ComSpec ?? 'cmd.exe', ['/v:on', '/d', '/q'], `${command}\r\nexit\r\n`, cwd);
const gitDirs = new Map(), pathCache = new Map();
const gitDir = (dir) => gitDirs.get(dir) ?? gitDirs.set(dir, resolveGitDir(dir)).get(dir);
const paths = (dir) => pathCache.get(dir) ?? pathCache.set(dir, statePaths(gitDir(dir))).get(dir);
const open = (dir, options = {}) => openWatchState(dir, { gitDir: gitDir(dir), ...options });
const read = (dir) => readFileSync(paths(dir).statePath, 'utf8');
const stateOf = (dir) => JSON.parse(read(dir));
const line = (output, prefix) => output.split(/\r?\n/).find((text) => text.startsWith(prefix));
const payloads = (output) => output.split(/\r?\n/).map((text) => text.replace(/^.*>/, '')).filter((text) => ['first', 'second', 'issue', 'late', 'early', 'equal', 'ten', 'nine'].includes(text));
const ok = (done) => assert.equal(done.status, 0, done.stderr);
const bad = (done) => assert.notEqual(done.status, 0);
try {
  // Legacy validation, first-run initialization and no reset or repository switch.
  const project = repo("project with spaces % $ & ^ # ; ' !IMPORTANT!");
  open(project, { initialize: { repository: 'o/r', since: SINCE, seen: '0' } }).close();
  let done;
  const original = read(project);
  assert.deepEqual(stateOf(project).cursors, { comment: SINCE, issue: '0' });
  assert.deepEqual(stateOf(project).pending, []);
  for (const args of INVALID_LEGACY) assert.throws(() => validateLegacy(...args), /usage/);
  for (const args of INVALID_LEGACY) {
    done = run(project, args); bad(done); assert.match(done.stderr, /usage/); assert.equal(read(project), original);
  }
  open(project, { initialize: { repository: 'o/r', since: '2020-01-01T00:00:00Z', seen: '99' } }).close();
  assert.equal(read(project), original);
  done = run(project, ['other/r', SINCE, '0']); bad(done); assert.equal(read(project), original);
  // Injected discoveries deduplicate by exact URL and replay in discovery order.
  const a = 'https://github.com/o/r/issues/1?next=%24&cost=$&x=1!IMPORTANT!#issuecomment-a', b = url('b'), issue = 'https://github.com/o/r/issues/8';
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
  // Capture every shell's commands before the first acknowledgement; cmd/PowerShell run on Windows, POSIX everywhere.
  const shellNames = process.platform === 'win32' ? ['cmd', 'powershell', 'posix'] : ['posix'];
  const commands = new Map();
  for (const name of shellNames) {
    done = run(project, ['--shell', name, '--resume']); ok(done);
    const resume = line(done.stdout, 'Resume: ');
    const ackB = line(done.stdout, `Acknowledge ${b}: `);
    const ackA = line(done.stdout, `Acknowledge ${a}: `);
    assert.ok(resume && ackB && ackA);
    commands.set(name, { resume: resume.slice('Resume: '.length), ackB: ackB.slice(`Acknowledge ${b}: `.length), ackA: ackA.slice(`Acknowledge ${a}: `.length) });
    const replayed = shell(commands.get(name).resume, elsewhere, name); ok(replayed);
    assert.deepEqual(payloads(replayed.stdout), ['first', 'second', 'issue']);
    if (name === 'cmd') {
      done = await interactiveCmd(commands.get(name).resume, elsewhere); ok(done);
      assert.deepEqual(payloads(done.stdout), ['first', 'second', 'issue']);
    }
    if (name === 'powershell') {
      const interactive = await interactivePowerShell(commands.get(name).resume, elsewhere);
      ok(interactive); assert.match(interactive.stdout, /HOST-ALIVE/);
      assert.deepEqual(payloads(interactive.stdout), ['first', 'second', 'issue']);
    }
  }
  // Every shell executes both acknowledgement commands; later shells repeat them idempotently.
  for (const [index, name] of shellNames.entries()) {
    const command = commands.get(name);
    done = shell(command.ackB, elsewhere, name); ok(done);
    if (name === 'cmd') { done = await interactiveCmd(command.ackB, elsewhere); ok(done); }
    if (index === 0) {
      const state = stateOf(project);
      assert.deepEqual(state.pending.map((entry) => entry.url), [a, issue]);
      assert.equal(state.cursors.comment, SINCE); assert.equal(state.cursors.issue, '0');
    }
    done = shell(command.ackA, elsewhere, name); ok(done);
    if (name === 'cmd') { done = await interactiveCmd(command.ackA, elsewhere); ok(done); assert.ok(done.stdout.includes('Resume: ') && done.stdout.includes(`Acknowledge ${issue}: `)); }
  }
  if (process.platform === 'win32') {
    const commandSession = open(project, { shell: 'powershell' });
    const unknown = commandSession.ackCommand(url('unknown')); commandSession.close();
    done = shell(unknown, elsewhere, 'powershell'); bad(done);
    const interactive = await interactivePowerShell(unknown, elsewhere);
    assert.match(interactive.stdout, /HOST-ALIVE/); assert.match(interactive.stderr, /watch-state command failed/);
    const cmdSession = open(project, { shell: 'cmd' });
    const unknownCmd = cmdSession.ackCommand(url('unknown')); cmdSession.close();
    done = shell(unknownCmd, elsewhere, 'cmd'); bad(done);
  }
  let state = stateOf(project);
  assert.equal(state.cursors.comment, '2026-01-01T00:00:02Z'); assert.equal(state.cursors.issue, '0');
  assert.deepEqual(state.pending.map((entry) => entry.url), [issue]);
  const afterAck = read(project);
  ok(run(project, ['--ack', b])); assert.equal(read(project), afterAck);
  bad(run(project, ['--ack', url('unknown')])); assert.equal(read(project), afterAck);
  const dedup = open(project);
  assert.equal(dedup.enqueue('comment', a, '2026-01-01T00:00:04Z', 'again'), false); dedup.close();
  // A replaced lock makes the old live owner fail closed and cannot remove the new owner's lock.
  const older = open(project);
  const olderToken = JSON.parse(readFileSync(older.lockPath, 'utf8')).token;
  rmSync(older.lockPath);
  const newer = open(project);
  const newerToken = JSON.parse(readFileSync(newer.lockPath, 'utf8')).token;
  assert.notEqual(newerToken, olderToken);
  assert.throws(() => older.replay(), /owns its lock/);
  assert.throws(() => older.enqueue('comment', url('stale-live'), '2026-01-01T00:00:05Z', 'stale'), /owns its lock/);
  assert.throws(() => older.acknowledge(issue), /owns its lock/);
  older.close();
  assert.equal(JSON.parse(readFileSync(newer.lockPath, 'utf8')).token, newerToken); newer.close();
  // A closed session cannot overwrite a newer session's state.
  const closedSession = open(project); closedSession.close();
  const current = open(project);
  current.enqueue('issue', 'https://github.com/o/r/issues/9', '9', 'nine');
  assert.throws(() => closedSession.enqueue('comment', url('stale'), '2026-01-01T00:00:05Z', 'stale'), /closed/);
  assert.throws(() => closedSession.acknowledge(issue), /closed/);
  assert.deepEqual(current.replay().map((entry) => entry.payload), ['issue', 'nine']); current.close();
  // SIGKILL skips exit handlers: verify stale-lock refusal, then remove only the confirmed-dead owner's lock manually.
  const interrupted = spawnSync(process.execPath, ['--input-type=module', '-e',
    `import { openWatchState } from ${JSON.stringify(pathToFileURL(MODULE).href)}; const s = openWatchState(${JSON.stringify(project)}); console.log(s.replay().map((e) => e.payload).join('\\n')); process.kill(process.pid, 'SIGKILL');`],
  { cwd: project, encoding: 'utf8', env: environment });
  assert.notEqual(interrupted.status, 0); assert.match(interrupted.stdout, /nine/);
  const staleLock = paths(project).lockPath;
  assert.ok(existsSync(staleLock));
  done = run(project, ['--resume']); bad(done); assert.match(done.stderr, /lock/);
  const crashedOwner = JSON.parse(readFileSync(staleLock, 'utf8')).pid;
  assert.throws(() => process.kill(crashedOwner, 0));
  rmSync(staleLock);
  done = run(project, ['--resume']); ok(done);
  assert.deepEqual(payloads(done.stdout), ['issue', 'nine']); assert.equal(stateOf(project).cursors.comment, '2026-01-01T00:00:02Z');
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
  assert.equal(ordered.state.cursors.comment, '2026-01-01T00:00:02Z');
  assert.throws(() => ordered.enqueue('issue', url('bad'), 'abc', 'bad'), /invalid issue/);
  for (const at of ['123', ...INVALID_TIMES]) assert.throws(() => ordered.enqueue('comment', url('bad'), at, 'bad'), /invalid comment/);
  ordered.close();
  // A failed rename leaves the old state and no temporary file; malformed/unreadable state is never reset.
  const atomic = open(ordering, { rename: () => { throw new Error('interrupted rename'); } });
  const atomicBefore = readFileSync(atomic.statePath, 'utf8');
  assert.throws(() => atomic.enqueue('comment', url('atomic'), '2026-01-01T00:00:03Z', 'atomic'), /Cannot write/);
  assert.equal(readFileSync(atomic.statePath, 'utf8'), atomicBefore);
  assert.equal(readdirSync(dirname(atomic.statePath)).some((file) => file.endsWith('.tmp')), false); atomic.close();
  const broken = repo('broken'); open(broken, { initialize: { repository: 'o/r', since: SINCE, seen: '0' } }).close();
  const brokenPath = paths(broken).statePath;
  const validBroken = JSON.parse(readFileSync(brokenPath, 'utf8'));
  for (const content of ['{bad', '{"version":1}']) {
    writeFileSync(brokenPath, content); assert.throws(() => open(broken));
    done = run(broken, ['--resume']); bad(done); assert.equal(readFileSync(brokenPath, 'utf8'), content);
  }
  for (const [kind, value] of [['comment', 'garbage'], ['issue', 'abc'], ...INVALID_TIMES.map((at) => ['comment', at])]) {
    const state = structuredClone(validBroken); state.cursors[kind] = value;
    writeFileSync(brokenPath, JSON.stringify(state)); bad(run(broken, ['--resume']));
  }
  for (const [kind, at] of [['issue', 'abc'], ['comment', '123'], ...INVALID_TIMES.map((at) => ['comment', at])]) {
    const state = structuredClone(validBroken); state.pending = [{ kind, url: 'u', orderedPosition: at, order: 0, payload: 'x' }];
    writeFileSync(brokenPath, JSON.stringify(state)); bad(run(broken, ['--resume']));
  }
  rmSync(brokenPath); mkdirSync(brokenPath); assert.throws(() => open(broken), /Cannot read/); bad(run(broken, ['--resume']));
  // A second writer is refused with owner/path; normal close releases; stale and corrupt locks stay closed.
  const locked = repo('locked');
  const lockedInit = open(locked, { initialize: { repository: 'o/r', since: SINCE, seen: '0' } }); lockedInit.close();
  const held = open(locked);
  const owner = JSON.parse(readFileSync(held.lockPath, 'utf8')).pid;
  done = run(locked, ['--resume']); bad(done);
  assert.match(done.stderr, new RegExp(held.lockPath.replaceAll('\\', '\\\\'))); assert.match(done.stderr, new RegExp(String(owner)));
  held.close(); open(locked).close();
  const stale = JSON.stringify({ pid: 99999999, token: 'stale' }); writeFileSync(held.lockPath, stale);
  assert.throws(() => open(locked)); done = run(locked, ['--resume']); bad(done); assert.equal(readFileSync(held.lockPath, 'utf8'), stale);
  writeFileSync(held.lockPath, 'not json'); assert.throws(() => open(locked), /unreadable lock/);
  done = run(locked, ['--resume']); bad(done); assert.match(done.stderr, /unreadable lock/); rmSync(held.lockPath);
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
  const mainState = openWatchState(main, { initialize: { repository: 'o/r', since: SINCE, seen: '0' } });
  mainState.enqueue('issue', issue, '8', 'issue'); mainState.close();
  const linkedState = openWatchState(linked, { initialize: { repository: 'o/r', since: SINCE, seen: '0' } });
  assert.deepEqual(linkedState.replay(), []); linkedState.close();
  assert.equal(JSON.parse(readFileSync(paths(main).statePath, 'utf8')).pending.length, 1);
  assert.equal(existsSync(marker), false, 'acknowledging and replaying pending items must not invoke gh');
  // Part B1: polling into the outbox, with an injected gh and pause. Nothing here reaches GitHub.
  const polled = repo('polled');
  const at = (second) => `2026-02-01T00:00:0${second}Z`;
  const comment = (name, second, body = 'answer', login = 'me') => ({ html_url: url(name), created_at: at(second), body, user: { login } });
  const opened = (number, extra) => ({ html_url: `https://github.com/o/r/issues/${number}`, number, title: `T${number}`, body: null, user: { login: 'me' }, ...extra });
  const github = { comments: [], issues: [] };
  const noLock = () => assert.equal(existsSync(paths(polled).lockPath), false, 'no lock while the watch waits or calls gh');
  const answer = async (args) => {
    noLock();
    if (args[1] === 'user') return 'me\n';
    assert.equal(args[1], '--paginate');
    const list = github[args[2].includes('/issues/comments?') ? 'comments' : 'issues'];
    // `gh` fails as a whole when a later page does.
    if (!list) throw new Error('HTTP 502 on page 3');
    return list.map((item) => `${JSON.stringify(item)}\n`).join('');
  };
  const stopped = new Error('still waiting');
  // Waits at most `turns` pauses; returns the delivered payloads, or null when there is still nothing.
  const wait = async ({ turns = 2, during = () => {}, gh = answer } = {}) => {
    let session;
    try {
      session = await waitForItems({ root: polled, gitDir: gitDir(polled), gh, initialize: { repository: 'o/r', since: at(0), seen: '0' },
        pause: async () => { during(); if (!turns--) throw stopped; } });
    } catch (error) {
      if (error === stopped) return null;
      throw error;
    }
    const delivered = session.replay().map((entry) => entry.payload);
    session.close();
    return delivered;
  };
  const acknowledge = (...urls) => { const s = open(polled); for (const each of urls) s.acknowledge(each); s.close(); };
  const pendingUrls = () => stateOf(polled).pending.map((entry) => entry.url);
  const text = (name, second) => `${at(second)} ${url(name)}\nanswer`;

  // An earlier user comment survives a newer agent comment; others' comments, marked issues and pull requests are left.
  github.comments = [comment('A', 1), comment('C', 2, '<!-- agent -->\nreply'), comment('x', 3, 'answer', 'other')];
  github.issues = [opened(5, { body: '<!-- agent -->' }), opened(6, { pull_request: {} })];
  // A `gh` that fails on the first call is tried again.
  let offline = 1;
  assert.deepEqual(await wait({ gh: async (args) => { if (offline-- > 0) throw new Error('offline'); return answer(args); } }), [text('A', 1)]);
  // Unacknowledged items are delivered again, even without GitHub, and acknowledged ones are not.
  let unwanted = 0;
  assert.deepEqual(await wait({ gh: async () => { unwanted++; return ''; } }), [text('A', 1)]);
  assert.equal(unwanted, 0, 'pending items need no gh');
  acknowledge(url('A'));
  assert.equal(stateOf(polled).cursors.comment, at(1));
  assert.equal(await wait({ during: noLock }), null);
  // The same time as the cursor: the new comment is delivered, the known one is dropped.
  github.comments = [comment('older', 0), comment('A', 1), comment('equal', 1)];
  assert.deepEqual(await wait(), [text('equal', 1)]);
  acknowledge(url('equal'));

  // Comments down for long: issues are delivered, the comment cursor stays, and nothing is lost on recovery.
  github.comments = null;
  github.issues = [opened(8)];
  assert.deepEqual(await wait(), ['new issue #8: T8']);
  acknowledge(opened(8).html_url);
  assert.equal(await wait({ turns: 5 }), null);
  assert.deepEqual(stateOf(polled).cursors, { comment: at(1), issue: '8' });
  github.comments = [comment('late', 4), comment('early', 3)];
  assert.deepEqual(await wait(), [text('early', 3), text('late', 4)]);
  acknowledge(url('early'), url('late'));
  // Issues down (a later page fails): comments are delivered and the issue cursor stays.
  github.issues = null;
  github.comments = [comment('during', 5)];
  assert.deepEqual(await wait(), [text('during', 5)]);
  acknowledge(url('during'));
  assert.equal(await wait({ turns: 5 }), null);
  assert.equal(stateOf(polled).cursors.issue, '8');
  // Recovery, over several pages listed newest first: all are stored oldest first, and an unacknowledged one holds the cursor.
  github.issues = Array.from({ length: 250 }, (_, index) => opened(258 - index));
  assert.equal((await wait()).length, 250);
  assert.deepEqual(pendingUrls().slice(0, 2), [opened(9).html_url, opened(10).html_url]);
  acknowledge(opened(258).html_url);
  assert.equal(stateOf(polled).cursors.issue, '8');
  acknowledge(...pendingUrls());
  assert.equal(stateOf(polled).cursors.issue, '258');

  // Acknowledging works while the watch waits, from another process.
  let acknowledged = null;
  assert.equal(await wait({ during: () => { acknowledged ??= run(polled, ['--ack', url('during')]); } }), null);
  ok(acknowledged);
  // One category hanging does not hold up the other, and its `gh` is stopped, in both orderings.
  for (const [hanging, found, expected] of [['issues', { comments: [comment('prompt', 6)] }, text('prompt', 6)],
    ['comments', { issues: [opened(300)] }, 'new issue #300: T300']]) {
    Object.assign(github, { comments: [], issues: [] }, found);
    let signal;
    const gh = (args, given) => (args[1] !== 'user' && args[2].includes('/issues/comments?') === (hanging === 'comments')
      ? new Promise((_, failed) => { signal = given; given.addEventListener('abort', () => failed(new Error('stopped'))); }) : answer(args));
    assert.deepEqual(await wait({ gh }), [expected]);
    assert.equal(signal.aborted, true);
    acknowledge(...pendingUrls());
  }
  github.issues = [];
  // A `gh` that fails without a word is reported; a stopped one is not, and its process ends.
  const reports = [];
  const report = (said) => reports.push(said);
  await assert.rejects(ghRunner((program, args, options, done) => done(new Error('spawn gh ENOENT'), '', ''), report)([]));
  await assert.rejects(ghRunner((program, args, options, done) => done(Object.assign(new Error(), { killed: true }), '', ''), report)([]));
  assert.match(reports.join(''), /spawn gh ENOENT[^]*timed out/);
  const stop = new AbortController();
  let child;
  const hung = ghRunner((program, args, options, done) => { child = execFile(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], options, done); },
    () => assert.fail('a stopped gh is not reported'))([], stop.signal);
  const ended = new Promise((done) => child.on('exit', done));
  stop.abort();
  await assert.rejects(hung);
  await ended;
  // A lock that is briefly busy is tried again; one that stays busy is reported.
  github.comments = [comment('after', 6)];
  let holder = open(polled);
  assert.deepEqual(await wait({ during: () => holder.close() }), [text('after', 6)]);
  holder = open(polled);
  await assert.rejects(wait({ turns: 9 }), /already held/);
  // --ack tries a busy lock again as the watch does: two half-second pauses before it gives up.
  const started = Date.now();
  done = run(polled, ['--ack', url('after')]); bad(done); assert.match(done.stderr, /already held/);
  assert.ok(Date.now() - started >= 900);
  holder.close();
  // The command itself, with a `gh` on PATH (Windows would pass over a script for the real gh.exe): the comments are
  // delivered and it exits, without the issues, whose `gh` hangs after some output.
  if (process.platform !== 'win32') {
    const command = repo('command');
    const bin = join(root, 'polling bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'gh'), `#!/bin/sh
case "$*" in
  *"api user"*) echo me ;;
  *issues/comments*) echo '${JSON.stringify(comment('cli', 1))}' ;;
  *) echo '${JSON.stringify(opened(3))}'; exec sleep 60 ;;
esac
`, { mode: 0o755 });
    done = spawnSync(process.execPath, [CLI, 'o/r', SINCE, '0'], { cwd: command, encoding: 'utf8', timeout: 30_000,
      env: { ...environment, PATH: `${bin}${delimiter}${environment.PATH}` } });
    ok(done);
    assert.ok(done.stdout.includes(text('cli', 1)) && done.stdout.includes('Resume: ') && !done.stdout.includes('new issue'));
  }
  console.log('Watch state: focused checks passed.');
} finally {
  rmSync(root, { recursive: true, force: true });
}
