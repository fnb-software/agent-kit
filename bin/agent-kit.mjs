#!/usr/bin/env node
import { resolve } from 'node:path';
import { sync } from '../adapters/claude/sync.mjs';

const [command, dir = '.', ...more] = process.argv.slice(2);
const overwrite = more.length === 1 && more[0] === '--overwrite';
if (command !== 'sync' || dir === '' || (more.length > 0 && !overwrite) || dir.startsWith('-')) {
  process.stderr.write('usage: npx --no agent-kit sync [project folder, default the current one]\n'
    + '       npx --no agent-kit sync <project folder> --overwrite\n');
  process.exit(1);
}
try {
  const { lines, problems } = sync(resolve(dir), { overwrite });
  if (lines.length) console.log(lines.join('\n'));
  for (const problem of problems) process.stderr.write(`agent-kit: ${problem}\n`);
  if (problems.length) process.exitCode = 1;
} catch (error) {
  process.stderr.write(`agent-kit: ${error.message}\n`);
  process.exitCode = 1;
}
