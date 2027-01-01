// Checks what `npm test` makes of its own duration, failed check files and per-check timeouts, with made-up times.
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCheck, CHECK_TIMEOUT } from './run-check.mjs';
import { verdict } from './verdict.mjs';

let failures = 0;
let checks = 0;
const check = (ok, text) => { checks++; if (!ok) { failures++; console.log(`FAIL ${text}`); } };

const WINDOWS = process.platform === 'win32';
const HERE = {};
const CI = { CI: 'true' };
const ACTIONS = { CI: 'true', GITHUB_ACTIONS: 'true' };
for (const [seconds, env, failed, code, warned, annotated] of [
  [59, HERE, [], 0, false, false], [60, ACTIONS, [], 0, false, false],
  [61, HERE, [], 0, true, false], [61, CI, [], 0, true, false], [61, ACTIONS, [], 0, true, true],
  [120, ACTIONS, [], 0, true, true], [121, CI, [], 1, true, false], [121, ACTIONS, [], 1, true, true],
  // Elsewhere than CI, time never fails a run.
  [121, HERE, [], 0, true, false], [3600, { CI: '' }, [], 0, true, false],
  // A failed check file fails the run, whatever its time.
  [1, HERE, ['check-git.mjs'], 1, false, false], [1, CI, ['check-git.mjs'], 1, false, false], [121, HERE, ['check-git.mjs'], 1, true, false],
]) {
  const got = verdict({ seconds, failed, env });
  const said = got.lines.join('\n');
  const of = `${seconds}s, ${JSON.stringify(env)}, failed: ${failed}`;
  check(got.code === code, `${of}: should exit ${code}, not ${got.code}`);
  check(said.includes('WARNING: ') === warned, `${of}: should ${warned ? '' : 'not '}warn: ${said}`);
  check(said.includes('::warning::') === annotated, `${of}: should ${annotated ? '' : 'not '}annotate: ${said}`);
  check(said.includes('a CI run may take') === (Boolean(env.CI) && seconds > 120), `${of}: should say why it fails on time: ${said}`);
  for (const file of failed) check(said.includes(`Failed: ${file}`), `${of}: should name ${file}: ${said}`);
}
// An environment that tries to move the limits does not.
check(verdict({ seconds: 121, failed: [], env: { CI: 'true', WARN_OVER: '999', FAIL_IN_CI_OVER: '999' } }).code === 1, 'the limits should not come from the environment');

const FILE = 'fixture-check.mjs';
const runFixture = (mode, timeout = 1000, extra = []) => {
  const lines = [];
  const chunks = [];
  return runCheck(FILE, {
    args: [mode, ...extra], timeout,
    log: (line) => lines.push(line), write: (chunk) => chunks.push(String(chunk)),
  }).then((failed) => ({ failed, lines, writes: chunks, output: chunks.join('') }));
};
check(CHECK_TIMEOUT === 120_000, 'the per-check limit should be fixed at 120 seconds');

const normal = await runFixture('pass');
check(normal.failed === null && normal.lines.length === 1 && normal.writes.length === 1
  && normal.lines[0]?.includes('passed') && normal.output.includes('fixture stdout') && normal.output.includes('fixture stderr'),
  `a normal exit should keep its buffered output: ${normal.lines}${normal.output}`);

const failedExit = await runFixture('fail');
check(failedExit.failed === FILE && failedExit.lines[0]?.includes('FAILED (exit 7)')
  && failedExit.output.includes('fixture failure'), `a failed exit should still report its output: ${failedExit.lines}${failedExit.output}`);

const [timed, other] = await Promise.all([runFixture('hang', 750), runFixture('delayed', 3000)]);
check(timed.failed === FILE && timed.lines[0]?.includes('FAILED (timeout after 0.75s)')
  && timed.output.includes('before timeout') && timed.output.includes('before timeout error'),
  `a timeout should fail with its captured output: ${timed.lines}${timed.output}`);
check(other.failed === null && other.output.includes('delayed started') && other.output.includes('delayed pass'),
  'a check still running at the timeout should finish');

for (const [where, env] of [['locally', HERE], ['in CI', CI]]) {
  const got = verdict({ seconds: 0, failed: timed.failed ? [timed.failed] : [], env });
  check(got.code === 1 && got.lines.join('\n').includes(`Failed: ${FILE}`), `a timeout should fail the run ${where}: ${got.lines}`);
}

const fakeChild = () => {
  const child = new EventEmitter();
  child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
  child.unref = () => { child.unrefCalled = true; };
  for (const stream of [child.stdout, child.stderr]) stream.destroy = () => { stream.destroyCalled = true; };
  return child;
};
const fakeRun = (child, kill) => {
  const lines = [], writes = [];
  const result = runCheck(FILE, { start: () => child, timeout: 10, grace: 0, kill,
    log: (line) => lines.push(line), write: (chunk) => writes.push(String(chunk)) });
  return { lines, writes, result };
};

const late = fakeChild();
const lateRun = fakeRun(late, () => {
  late.stdout.emit('data', Buffer.from('late output'));
  late.stdout.emit('end'); late.stderr.emit('end'); late.emit('exit', 0, null);
  return true;
});
const lateFailed = await lateRun.result;
late.emit('close', 0, null);
check(lateFailed === FILE && lateRun.lines.length === 1 && lateRun.writes.length === 1
  && lateRun.writes[0]?.includes('late output') && !late.unrefCalled
  && !late.stdout.destroyCalled && !late.stderr.destroyCalled,
  'late close should drain output and complete exactly once without destroy/unref');

const failedKill = fakeChild();
let markKill;
const killed = new Promise((resolve) => { markKill = resolve; });
const killRun = fakeRun(failedKill, () => { markKill(); return false; });
await killed;
await new Promise((resolve) => setTimeout(resolve, 20));
check(killRun.lines.length === 0 && killRun.writes.length === 0 && !failedKill.unrefCalled
  && !failedKill.stdout.destroyCalled && !failedKill.stderr.destroyCalled,
  'kill failure must not force-close or unref a live check');
failedKill.stdout.emit('data', Buffer.from('drained output'));
failedKill.stdout.emit('end'); failedKill.stderr.emit('end'); failedKill.emit('exit', 0, null); failedKill.emit('close', 0, null);
check((await killRun.result) === FILE && killRun.lines.length === 1 && killRun.writes.length === 1
  && killRun.writes[0]?.includes('drained output') && killRun.writes[0]?.includes('could not be killed'),
  'kill failure should wait for draining and then fail once');

const temporary = mkdtempSync(join(fileURLToPath(new URL('.', import.meta.url)), '.check-time-'));
try {
  const marker = join(temporary, 'grandchild-heartbeat');
  const tree = await runFixture('tree', 2000, [marker]);
  await new Promise((resolve) => setTimeout(resolve, 100));
  const before = existsSync(marker) ? readFileSync(marker, 'utf8') : null;
  await new Promise((resolve) => setTimeout(resolve, 200));
  const after = existsSync(marker) ? readFileSync(marker, 'utf8') : null;
  check(tree.failed === FILE && tree.output.includes('grandchild ready') && before !== null && before === after,
    `timeout should kill the child tree, not just its direct child: ${tree.lines}${tree.output}; heartbeat ${before} -> ${after}`);
  if (!WINDOWS) {
    const interruptMarker = join(temporary, 'interrupt-marker');
    const interrupted = spawnSync(process.execPath, [fileURLToPath(new URL(FILE, import.meta.url)), 'interrupt-runner', interruptMarker],
      { encoding: 'utf8', timeout: 5000 });
    check(interrupted.status === 130 && existsSync(interruptMarker) && readFileSync(interruptMarker, 'utf8') === 'interrupted',
      `POSIX interrupt should reach the check group: ${interrupted.stdout}${interrupted.stderr}`);
  }
} finally {
  rmSync(temporary, { recursive: true, force: true });
}

console.log(failures ? `${failures} failure(s)` : `Test duration: ${checks} checks passed.`);
process.exit(failures ? 1 : 0);
