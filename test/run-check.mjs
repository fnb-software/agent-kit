// Runs one check file with buffered output and a fixed per-check limit. The optional callbacks are for its focused checks.
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const CHECK_TIMEOUT = 120_000;
const WINDOWS = process.platform === 'win32';
const KILL_GRACE = 1000;

function killTree(child) {
  if (WINDOWS) {
    // /T includes descendants, which may otherwise keep the check's pipes open.
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', timeout: KILL_GRACE });
  } else {
    // detached makes the check's pid its process-group id, so this includes its descendants.
    try { process.kill(-child.pid, 'SIGKILL'); } catch { /* It may already have exited; close will finish it. */ }
  }
}

export function runCheck(file, {
  args = [], timeout = CHECK_TIMEOUT,
  log = (line) => console.log(line), write = (chunk) => process.stdout.write(chunk),
} = {}) {
  return new Promise((done) => {
    const started = Date.now();
    // Both streams, in the order their chunks come.
    const chunks = [];
    const child = spawn(process.execPath, [fileURLToPath(new URL(file, import.meta.url)), ...args], {
      stdio: ['ignore', 'pipe', 'pipe'], detached: !WINDOWS,
    });
    let timedOut = false;
    let settled = false;
    let timer;
    let grace;
    const finish = (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(grace);
      const failed = timedOut || code !== 0;
      const reason = timedOut ? `timeout after ${timeout / 1000}s` : signal ?? `exit ${code}`;
      log(`\n== ${file}: ${failed ? `FAILED (${reason})` : 'passed'} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
      write(Buffer.concat(chunks));
      done(failed ? file : null);
    };
    child.stdout.on('data', (d) => chunks.push(d));
    child.stderr.on('data', (d) => chunks.push(d));
    child.on('error', (error) => chunks.push(Buffer.from(`${error.message}\n`)));
    child.on('close', finish);
    timer = setTimeout(() => {
      if (settled) return;
      timedOut = true;
      killTree(child);
      // Usually close flushes the last chunks. Do not let a missing close event hang the whole run.
      grace = setTimeout(() => {
        chunks.push(Buffer.from('\nThe check did not close after the timeout kill; its process tree could not be confirmed closed.\n'));
        child.stdout.destroy();
        child.stderr.destroy();
        child.unref();
        finish(null, 'SIGKILL');
      }, KILL_GRACE);
    }, timeout);
  });
}
