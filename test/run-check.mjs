// Runs one check file with buffered output and a fixed per-check limit. The optional callbacks are for its focused checks.
import { spawn, spawnSync } from 'node:child_process';
import { constants } from 'node:os';
import { fileURLToPath } from 'node:url';

export const CHECK_TIMEOUT = 120_000;
const WINDOWS = process.platform === 'win32';
const GRACE = 1000;
const active = new Set();
let interruptCode;
let interruptTimer;

function killTree(child, signal = 'SIGKILL') {
  if (WINDOWS) {
    const result = spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', timeout: GRACE });
    return !result.error && result.status === 0;
  }
  try { process.kill(-child.pid, signal); return true; } catch { return false; }
}

// Detached POSIX checks do not receive the runner's foreground signals. Forward them, then bound the interrupt wait.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => {
  for (const child of active) killTree(child, signal);
  if (interruptCode) return;
  interruptCode = 128 + constants.signals[signal];
  if (!active.size) process.exit(interruptCode);
  interruptTimer = setTimeout(() => process.exit(interruptCode), GRACE);
});
// This handler is synchronous: no check may survive a runner exit with its timer and pipes abandoned.
process.on('exit', () => { for (const child of active) killTree(child); });

export function runCheck(file, {
  args = [], timeout = CHECK_TIMEOUT, grace = GRACE,
  log = (line) => console.log(line), write = (chunk) => process.stdout.write(chunk),
  start = spawn, kill = killTree,
} = {}) {
  return new Promise((done) => {
    const started = Date.now();
    const chunks = [];
    const child = start(process.execPath, [fileURLToPath(new URL(file, import.meta.url)), ...args], {
      stdio: ['ignore', 'pipe', 'pipe'], detached: !WINDOWS,
    });
    let timedOut = false, settled = false, exited = false, outEnd = false, errEnd = false;
    let graceExpired = false, incomplete = false, killSucceeded = true;
    let timer, graceTimer;
    if (child.pid) active.add(child);
    const finish = (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer); clearTimeout(graceTimer);
      if (timedOut && !killSucceeded) chunks.push(Buffer.from('\nThe check tree could not be killed; parent-exit cleanup will retry.\n'));
      if (incomplete) chunks.push(Buffer.from('\nThe check missed its close grace; completion waited for process and pipe closure.\n'));
      const failed = timedOut || code !== 0;
      const reason = timedOut ? `timeout after ${timeout / 1000}s` : signal ?? `exit ${code}`;
      log(`\n== ${file}: ${failed ? `FAILED (${reason})` : 'passed'} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
      write(Buffer.concat(chunks));
      done(failed ? file : null);
    };
    // After grace, finish only after the process and both pipes drain; otherwise wait for close/exit cleanup.
    const perhapsFinish = () => {
      if (graceExpired && exited && outEnd && errEnd) finish(null, 'SIGKILL');
    };
    child.stdout.on('data', (d) => chunks.push(d));
    child.stderr.on('data', (d) => chunks.push(d));
    child.stdout.once('end', () => { outEnd = true; perhapsFinish(); });
    child.stderr.once('end', () => { errEnd = true; perhapsFinish(); });
    child.on('error', (error) => chunks.push(Buffer.from(`${error.message}\n`)));
    child.on('exit', () => { exited = true; perhapsFinish(); });
    child.on('close', (code, signal) => {
      exited = outEnd = errEnd = true;
      finish(code, signal);
      if (!timedOut || killSucceeded) {
        active.delete(child);
        if (interruptCode && !active.size) { clearTimeout(interruptTimer); process.exit(interruptCode); }
      }
    });
    timer = setTimeout(() => {
      if (settled) return;
      timedOut = true;
      try { killSucceeded = kill(child); } catch { killSucceeded = false; }
      graceTimer = setTimeout(() => {
        graceExpired = true;
        if (!exited || !outEnd || !errEnd) incomplete = true;
        perhapsFinish();
      }, grace);
    }, timeout);
  });
}
