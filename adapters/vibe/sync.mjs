// What a project that lists "vibe" under "tools" in .claude/agent-kit.json gets besides Claude Code's files. Managed,
// rewritten on every run: the adapter's code under .claude/agent-kit/ (VIBE_FILES), the hook entry files under
// .vibe/hooks/, one marked block at the end of .vibe/hooks.toml and the agent files under .vibe/agents/ (agents.mjs; one
// the project wrote itself is left and reported). All else of that file and of .vibe/ is the project's.
// .vibe/config.toml is not touched: nothing the guards need can be set there.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { agentFiles, isManaged } from './agents.mjs';

export const VIBE_FILES = ['adapters/vibe/context.mjs', 'adapters/vibe/guard-browser.mjs', 'adapters/vibe/guard-git.mjs', 'adapters/vibe/guard-project.mjs', 'adapters/vibe/guard-role.mjs',
  'adapters/vibe/hook.mjs', 'adapters/vibe/plan.mjs', 'adapters/vibe/role.mjs', 'adapters/vibe/watch.mjs', 'adapters/vibe/worktree-files.mjs', 'core/watch.mjs'];
/** The hooks: the three guards of the tool calls, and the one that records the role of who makes them. */
const HOOKS = [
  ...['guard-git', 'guard-browser', 'guard-project'].map((guard) => ({ guard, type: 'pre_tool', args: ' "$BASH_VERSION"' })),
  { guard: 'guard-role', type: 'pre_agent', args: '' },
];
const GUARDS = HOOKS.map((h) => h.guard);
const START = '# >>> agent-kit >>>';
const END = '# <<< agent-kit <<<';
const MANAGED = '// Written by `npx --no agent-kit sync`, which overwrites it: change the kit, not this file.\n';

const entryPath = (guard) => `.vibe/hooks/agent-kit-${guard}.mjs`;
const entry = (guard) => `${MANAGED}// A guard that cannot load blocks (exit 2: the hook is \`strict\`).
await import('../../.claude/agent-kit/adapters/vibe/${guard}.mjs').catch((error) => {
  process.stderr.write(\`Blocked: ${guard} could not load (\${error.message}). Run \\\`npm install\\\`, then \\\`npx --no agent-kit sync\\\`, in your own terminal.\\n\`);
  process.exit(2);
});
`;
// No `match`: every tool is judged, and every agent recorded. "$BASH_VERSION" tells the guard which shell it runs in (hook.mjs).
const BLOCK = [
  `${START} written by \`npx --no agent-kit sync\`, which rewrites this block: change the kit, not it.`,
  ...HOOKS.flatMap(({ guard, type, args }) => [
    '[[hooks]]',
    `name = "agent-kit-${guard}"`,
    `type = "${type}"`,
    `command = 'node ${entryPath(guard)}${args}'`,
    'strict = true',
    'timeout = 60',
    '',
  ]).slice(0, -1),
  END,
];

/**
 * The lines of a TOML text with what each one opens: `header` for a table's header, `code` without comment. Just enough
 * of TOML to find where tables start; it throws on a string or a bracket left open.
 */
function scan(lines) {
  let string = null; // the multi-line string the line starts in
  let depth = 0;
  const found = lines.map((line) => {
    const top = !string && !depth;
    let code = '';
    let quote = string;
    for (let n = 0; n < line.length; n++) {
      const c = line[n];
      if (quote) {
        if (c === '\\' && quote[0] === '"') n++;
        else if (line.startsWith(quote, n)) { n += quote.length - 1; quote = null; }
        continue;
      }
      if (c === '#') break;
      code += c;
      if (c === '"' || c === "'") {
        quote = line.startsWith(c.repeat(3), n) ? c.repeat(3) : c;
        const start = n;
        n += quote.length - 1;
        // A key or a table's name in quotes stays readable.
        const end = quote.length === 1 ? line.indexOf(c, start + 1) : -1;
        if (end > 0 && /^\s*[\w-]*\s*$/.test(line.slice(start + 1, end))) { code += line.slice(start + 1, end + 1); n = end; quote = null; }
      } else if (c === '[' || c === '{') depth++;
      else if (c === ']' || c === '}') depth--;
    }
    if (quote?.length === 1) throw new Error('a string is left open');
    string = quote;
    return { line, code, header: top && /^\s*\[/.test(code), top };
  });
  if (string || depth) throw new Error('a string or a bracket is left open');
  return found;
}

/** The text of a hooks.toml without the kit's hooks, however they got edited. */
function withoutOurs(text) {
  const lines = text.split(/\r?\n/);
  const starts = lines.flatMap((l, n) => (l.startsWith(START) ? [n] : []));
  for (const start of starts.reverse()) {
    const end = lines.findIndex((l, n) => n > start && l.startsWith(END));
    // Without its end, the block's own tables are dropped below.
    lines.splice(start, end < 0 || lines.slice(start + 1, end).some((l) => l.startsWith(START)) ? 1 : end - start + 1);
  }
  const found = scan(lines);
  const drop = new Set(found.flatMap((l, n) => (l.line.startsWith(END) ? [n] : [])));
  found.forEach((l, start) => {
    if (!l.header) return;
    let end = found.findIndex((o, n) => n > start && o.header);
    if (end < 0) end = found.length;
    const table = found.slice(start, end);
    if (!table.some((o) => /^\s*name\s*=\s*["']agent-kit-guard-[\w-]*["']/.test(o.line))) return;
    // The comments and blank lines after it describe what follows.
    const last = table.findLastIndex((o) => o.code.trim() !== '');
    for (let n = start; n <= start + last; n++) drop.add(n);
  });
  return lines.filter((_, n) => !drop.has(n));
}

/** The project's hooks.toml with the kit's block last, so that these guards judge what its own hooks rewrote. */
export function withBlock(text) {
  const rest = withoutOurs(text);
  const found = scan(rest);
  let entries = false;
  let tables = false;
  for (const { code, header, top } of found) {
    if (header) {
      tables = true;
      if (/^\s*\[\[\s*["']?hooks["']?\s*\]\]/.test(code)) entries = true;
      else if (/^\s*\[\s*["']?hooks["']?\s*\]/.test(code) || (!entries && /^\s*\[\[?\s*["']?hooks["']?\s*\./.test(code))) {
        throw new Error('"hooks" is a table there, and must be a list of [[hooks]]');
      }
    } else if (!tables && top && /^\s*["']?hooks["']?\s*[=.]/.test(code)) {
      throw new Error('"hooks" is assigned there: write its entries as [[hooks]] tables');
    }
  }
  while (rest.length && !rest.at(-1).trim()) rest.pop();
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  return [...rest, ...(rest.length ? [''] : []), ...BLOCK, ''].join(newline);
}

const hasOurs = (text) => text.includes(START) || /^\s*name\s*=\s*["']agent-kit-guard-/m.test(text);
const read = (path) => (existsSync(path) ? readFileSync(path, 'utf8') : '');

/** Whether the project has the Vibe hooks already, whatever its config says. */
export const installed = (target) => hasOurs(read(join(target, '.vibe', 'hooks.toml')));

/**
 * What to do to `.vibe/`, worked out before anything is written: throws when the project's files cannot take the hooks.
 * `wanted`: whether the project's config lists Vibe. Returns a function that does it and returns the lines to print and
 * the `problems` the user still has to put right.
 */
export function plan(target, wanted) {
  const hooksPath = join(target, '.vibe', 'hooks.toml');
  const before = read(hooksPath);
  const entries = GUARDS.map((guard) => ({ guard, path: join(target, entryPath(guard)) }));
  // Composed before anything is written, as Claude Code's are. The removal needs the paths only.
  const agents = agentFiles().map((file) => ({ ...file, path: join(target, file.path) }));
  const hooked = hasOurs(before);
  // Without the hooks' block, a file of the kit's left behind is still removed: an agent would run unguarded.
  const had = hooked || entries.some(({ path }) => read(path).startsWith(MANAGED.trimEnd())) || agents.some(({ path }) => isManaged(read(path)));
  if (!wanted && !had) return () => ({ lines: [], problems: [] });
  let after = before;
  try {
    const bom = before.startsWith('\uFEFF') ? '\uFEFF' : '';
    const body = before.slice(bom.length);
    if (wanted) after = bom + withBlock(body);
    else if (hooked) {
      const rest = withoutOurs(body);
      while (rest.length && !rest.at(-1).trim()) rest.pop();
      after = rest.length ? bom + [...rest, ''].join(body.includes('\r\n') ? '\r\n' : '\n') : '';
    }
  } catch (error) {
    throw new Error(`${hooksPath} cannot be updated (${error.message}): nothing was written`);
  }
  const theirs = entries.find(({ path }) => existsSync(path) && !read(path).startsWith(MANAGED.trimEnd()));
  if (wanted && theirs) throw new Error(`${theirs.path} is not the kit's, and its name is: rename it. Nothing was written`);

  return () => {
    const problems = [];
    for (const { path, content } of agents) {
      const own = existsSync(path) && !isManaged(read(path));
      if (!wanted) {
        if (!own) rmSync(path, { force: true });
      } else if (own) {
        problems.push(`${path} is the project's own and was left as it is, so the kit's version is not in use. To take the kit's: move what is particular to this project into .claude/rules/agent-kit-project.md, delete or rename the file, and run sync again.`);
      } else {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, content);
      }
    }
    for (const { guard, path } of entries) {
      if (wanted) {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, entry(guard));
      } else if (read(path).startsWith(MANAGED.trimEnd())) rmSync(path);
    }
    if (after !== before) {
      if (after) {
        mkdirSync(dirname(hooksPath), { recursive: true });
        writeFileSync(hooksPath, after);
      } else rmSync(hooksPath);
    }
    const line = wanted ? 'Vibe: the guards run only in a session started in this folder, with the folder trusted in Vibe. Otherwise Vibe runs none of them and refuses nothing. Commit .vibe/ too.'
      : '"tools" in .claude/agent-kit.json no longer lists "vibe": the kit\'s Vibe hooks and agents were removed. Vibe runs unguarded in this project.';
    return { lines: [line], problems };
  };
}
