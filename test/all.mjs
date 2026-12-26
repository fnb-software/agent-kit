// `npm test`: runs the check files at once. Each one's output is printed whole when it ends, under its name, with how long
// it took, and the failed ones are named at the end. A failure stops no other file.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const FILES = ['check-git.mjs', 'check-browser.mjs', 'check-project.mjs', 'check-sync.mjs', 'check-vibe.mjs'];

const run = (file) => new Promise((done) => {
  const started = Date.now();
  // Both streams, in the order their chunks come.
  const chunks = [];
  const child = spawn(process.execPath, [fileURLToPath(new URL(file, import.meta.url))], { stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (d) => chunks.push(d));
  child.stderr.on('data', (d) => chunks.push(d));
  child.on('close', (code, signal) => {
    const failed = code !== 0;
    console.log(`\n== ${file}: ${failed ? `FAILED (${signal ?? `exit ${code}`})` : 'passed'} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
    process.stdout.write(Buffer.concat(chunks));
    done(failed ? file : null);
  });
});

const failed = (await Promise.all(FILES.map(run))).filter(Boolean);
if (failed.length) {
  console.log(`\nFailed: ${failed.join(', ')}`);
  process.exitCode = 1;
}
