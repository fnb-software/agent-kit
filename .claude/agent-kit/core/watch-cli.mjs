#!/usr/bin/env node
// The standalone watch command (#130), not yet the lead's: the legacy arguments (which only initialize an absent state)
// and --resume wait until there is something to deliver; --ack acknowledges one item and does not call GitHub.
import { execFile } from 'node:child_process';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { waitForItems } from './watch-poll.mjs';
import { openWatchState, validateLegacy } from './watch-state.mjs';
const args = process.argv.slice(2);
const cliPath = fileURLToPath(import.meta.url);
let shell = process.platform === 'win32' ? 'cmd' : 'posix';
let session;
const gh = (command) => new Promise((done, failed) => {
  // The timeout makes a `gh` that hangs a failure, which does not hold up the other category for good.
  execFile('gh', command, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 120_000 }, (error, stdout, stderr) => {
    process.stderr.write(stderr);
    if (error) failed(error);
    else done(stdout);
  });
});
const printCommands = () => {
  console.log(`Resume: ${session.resumeCommand()}`);
  for (const entry of session.replay()) console.log(`Acknowledge ${entry.url}: ${session.ackCommand(entry.url)}`);
};
const payload = (value) => console.log(typeof value === 'string' ? value : JSON.stringify(value));
try {
  if (args[0] === '--shell') {
    if (args.length < 2 || !['cmd', 'powershell', 'posix'].includes(args[1])) throw new Error('usage: --shell <cmd|powershell|posix>');
    shell = args[1];
    args.splice(0, 2);
  }
  let initialize = null;
  let acknowledgement = null;
  if (args.length === 2 && args[0] === '--ack' && args[1]) acknowledgement = args[1];
  else if (args.length === 3 && !args[0].startsWith('--')) {
    const valid = validateLegacy(args[0], args[1], args[2]);
    initialize = { repository: valid.repository, since: valid.since, seen: valid.seen };
  } else if (args.length !== 1 || args[0] !== '--resume') throw new Error('usage: watch-cli.mjs [--shell <cmd|powershell|posix>] <owner>/<name> <since> <seen> | --resume | --ack <exact-html_url>');
  if (acknowledgement !== null) {
    session = openWatchState(process.cwd(), { cliPath, shell });
    session.acknowledge(acknowledgement);
  } else {
    session = await waitForItems({ initialize, cliPath, shell, gh, pause: (ms = 60_000) => setTimeout(ms) });
    for (const entry of session.replay()) payload(entry.payload);
  }
  printCommands();
} catch (error) {
  console.error(`watch-state: ${error.message}`);
  process.exitCode = 1;
} finally {
  if (session) {
    try { session.close(); }
    catch (error) {
      console.error(`watch-state: ${error.message}`);
      process.exitCode = 1;
    }
  }
}
