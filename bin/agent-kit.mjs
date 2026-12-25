#!/usr/bin/env node
import { resolve } from 'node:path';
import { sync } from '../adapters/claude/sync.mjs';

const [command, dir = '.', ...more] = process.argv.slice(2);
if (command !== 'sync' || more.length || dir.startsWith('-')) {
  process.stderr.write('usage: npx --no agent-kit sync [project folder, default the current one]\n');
  process.exit(1);
}
try {
  const { lines, problems } = sync(resolve(dir));
  console.log(lines.join('\n'));
  for (const problem of problems) process.stderr.write(`agent-kit: ${problem}\n`);
  if (problems.length) process.exitCode = 1;
} catch (error) {
  process.stderr.write(`agent-kit: ${error.message}\n`);
  process.exitCode = 1;
}
