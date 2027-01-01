// `npm test`: runs the check files at once. Each one's output is printed whole when it ends or its fixed 120 s limit
// expires, under its name, with how long it took; a timeout kills its process tree and fails it everywhere. A failure
// stops no other file. The failed ones are named at the end, and the whole run's time is judged too (verdict.mjs).
import { runCheck } from './run-check.mjs';
import { verdict } from './verdict.mjs';

const FILES = ['check-git.mjs', 'check-browser.mjs', 'check-project.mjs', 'check-sync.mjs', 'check-watch-state.mjs', 'check-cleanup.mjs', 'check-vibe.mjs', 'check-time.mjs'];

const started = Date.now();
const failed = (await Promise.all(FILES.map((file) => runCheck(file)))).filter(Boolean);
const { lines, code } = verdict({ seconds: (Date.now() - started) / 1000, failed, env: process.env });
for (const line of lines) console.log(line);
process.exitCode = code;
