#!/usr/bin/env node
// Standalone part-A CLI. There is deliberately no discovery, polling or GitHub command here.
import { fileURLToPath } from 'node:url';
import { openWatchState, validateLegacy } from './watch-state.mjs';
const args = process.argv.slice(2);
const cliPath = fileURLToPath(import.meta.url);
let shell = process.platform === 'win32' ? 'cmd' : 'posix';
let session;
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
  let resume = false;
  let acknowledgement = null;
  if (args.length === 1 && args[0] === '--resume') resume = true;
  else if (args.length === 2 && args[0] === '--ack' && args[1]) acknowledgement = args[1];
  else if (args.length === 3 && !args[0].startsWith('--')) {
    const valid = validateLegacy(args[0], args[1], args[2]);
    initialize = { repository: valid.repository, since: valid.since, seen: valid.seen };
  } else throw new Error('usage: watch-cli.mjs [--shell <cmd|powershell|posix>] <owner>/<name> <since> <seen> | --resume | --ack <exact-html_url>');
  session = openWatchState(process.cwd(), { initialize, cliPath, shell });
  if (resume) for (const entry of session.replay()) payload(entry.payload);
  else if (acknowledgement !== null) session.acknowledge(acknowledgement);
  // Legacy arguments initialize only an absent state; an existing state is never reset or replayed by this command.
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
