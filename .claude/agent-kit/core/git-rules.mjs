// The git and gh guard, two rules. In every session, a commit, merge, push or gh write that agent-gh.mjs can run must go
// through it, so that it shows as the agents' GitHub App (the script itself falls back to the user's account without the app).
// And subagents may not write with git or gh beyond a short list, the lead-only scripts included (the kit's clean-up and
// the project's), which write to git or GitHub themselves. A tool adapter calls `configure` once, then `refusal` for each command. Tested by `npm test`.
// It reads the command text to catch mistakes. It is not a sandbox: a script, an alias, a variable holding the command,
// `curl` on the GitHub API or an edit of this file all get past it. So does another script named agent-gh.mjs.
// A lead-only script is only seen run by npm, `node --run`, node or its own name: pnpm, yarn, bun, npx and other
// runners or interpreters get past.
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { enter, KEYWORDS, name, parse, WRAPPERS } from './shell.mjs';

const MARKER = '<!-- agent -->';
const WRAPPER = 'agent-gh.mjs'; // runs a git or gh command as the agents' GitHub App
const APP_WRITES = ['commit', 'merge', 'push']; // the git writes that carry an author or a login
const COMMENTERS = ['implementer', 'code-reviewer', 'consistency-reviewer'];
// The kit's own lead-only script, whatever the project lists: the clean-up, which deletes branches (agent-cleanup.mjs).
const CLEANUP = { file: 'agent-cleanup.mjs', name: "the lead's clean-up" };
const UNREADABLE = 'the command cannot be read';
const UNREADABLE_HINT = 'Simplify its quoting, or pass the text with --body-file - (git commit: -F -) and a quoted heredoc.';

let AS_APP; // how an agent is told to run the wrapper, e.g. `node .claude/agent-gh.mjs`
let LEAD_ONLY; // the project's scripts that write to GitHub from inside: a subagent may only --dry-run them
let RULES;
let MAIN_RULE;

/** `config`: see config.mjs. `asApp` and `script`: the wrapper's usual command and its full path. `tool`: the agent tool's name. */
export function configure({ config, asApp, script, tool }) {
  AS_APP = asApp;
  LEAD_ONLY = [CLEANUP, ...config.leadOnlyScripts.map((s) => ({ npm: s.npmScript, file: name(s.file), name: s.name ?? s.npmScript }))];
  RULES = {
    implementer: `You may: git switch <branch the lead created>, add, commit, merge origin/<base>, push [-u] origin <that branch>, and gh pr comment (body starting "${MARKER}"). Commit, merge, push and comment as the app: ${AS_APP} <git|gh> ... The lead does the rest: report what is needed.`,
    reviewer: `You may only read, and post your report with ${AS_APP} gh pr comment <number> --body-file - (first line "${MARKER}").`,
    other: 'You may only read: the lead does every git and gh write.',
  };
  // The refusal has to be enough to get unblocked, from any tree: hence the script's full path.
  MAIN_RULE = `In every ${tool} session, a commit, merge, push or gh write runs as the agents' GitHub App: put ${AS_APP} in front (${AS_APP} git push ..., ${AS_APP} gh pr merge ...), or in a tree without the script, node "${script.replaceAll('\\', '/')}". Only -C <dir> may come between git and its subcommand, and gh takes its area first (gh pr close 7 -R owner/repo). If GitHub refuses the app a permission, the user runs the command, outside ${tool}. The script uses the user's account by itself, and says so, when the app is unavailable.`;
}

const leadOnly = (entry) => `${entry.name} is run by the lead (only --dry-run is open to you, after -- with npm)`;

// ---- Git state ---------------------------------------------------------------------------------------------------

const real = (p) => { try { return realpathSync.native(p).toLowerCase(); } catch { return resolve(p).toLowerCase(); } };
function git(dir, ...args) {
  try { return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; }
}
/** The tree a command runs in, and the branches no subagent may write to: the main tree's one (the base), master, main and the remote's default. */
function repository(dir) {
  const top = git(dir, 'rev-parse', '--show-toplevel');
  if (!top) return null;
  const [main] = (git(dir, 'worktree', 'list', '--porcelain') ?? '').split(/\r?\n\r?\n/);
  const protectedBranches = new Set(['master', 'main']);
  const base = /^branch refs\/heads\/(.+)$/m.exec(main)?.[1];
  if (base) protectedBranches.add(base.trim());
  const remote = git(dir, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD');
  if (remote) protectedBranches.add(remote.replace(/^origin\//, ''));
  return {
    mainTree: real(top) === real(/^worktree (.+)$/m.exec(main)?.[1].trim() ?? top),
    branch: git(dir, 'branch', '--show-current') || null,
    protected: protectedBranches,
  };
}

// ---- git ---------------------------------------------------------------------------------------------------------

const READS = new Set(['status', 'log', 'diff', 'show', 'rev-parse', 'rev-list', 'merge-base', 'merge-tree', 'ls-files', 'ls-tree', 'ls-remote',
  'cat-file', 'blame', 'grep', 'describe', 'shortlog', 'for-each-ref', 'show-ref', 'name-rev', 'check-ignore', 'check-attr', 'diff-tree',
  'diff-index', 'diff-files', 'range-diff', 'cherry', 'show-branch', 'var', 'version', 'help', 'whatchanged', 'count-objects']);
export const positionals = (args, valued = []) => args.filter((a, n) => !a.startsWith('-') && !valued.includes(args[n - 1]));

/** Whether a git command only reads. */
export function reads(sub, args) {
  const words = positionals(args);
  const listing = (values, input = args) => input.some((a) => a === '-l' || a === '--list') || positionals(input, values).length === 0;
  const onlyFlags = (allowed, input = args) => input.every((a) => !a.startsWith('-') || allowed.test(a));
  if (READS.has(sub)) return true;
  if (sub === 'fetch') return words.every((w) => !w.includes(':'));
  if (sub === 'branch') {
    // These options consume a separate value, even when it starts with '-'. Filters also force list mode;
    // `--color` only takes an attached value.
    const filters = new Set(['--contains', '--no-contains', '--merged', '--no-merged', '--points-at']);
    const valued = new Set([...filters, '--sort', '--format']);
    const options = [];
    const branchPositionals = [];
    for (let n = 0; n < args.length; n++) {
      const arg = args[n];
      if (valued.has(arg)) {
        options.push(arg);
        if (n + 1 < args.length) n++; // The value is neither an option nor a positional.
      } else if (arg.startsWith('-')) {
        const combined = /^-([arvl]{2,})$/.exec(arg);
        if (combined) options.push(...[...combined[1]].map((flag) => `-${flag}`));
        else options.push(arg);
      } else branchPositionals.push(arg);
    }
    return onlyFlags(/^(-a|-r|-v|-vv|-l|--all|--remotes|--list|--verbose|--show-current|--no-color|--color(=.*)?|--(no-)?contains|--(no-)?merged|--points-at|--sort(=.*)?|--format(=.*)?)$/, options)
      && (options.includes('-l') || options.includes('--list') || options.some((option) => filters.has(option)) || branchPositionals.length === 0);
  }
  if (sub === 'tag') return onlyFlags(/^(-l|-n\d*|--list|--contains|--merged|--points-at|--sort(=.*)?|--format(=.*)?)$/)
    && listing(['--contains', '--merged', '--points-at', '--sort', '--format']);
  if (sub === 'remote') return words.length === 0 || words[0] === 'show' || words[0] === 'get-url';
  if (sub === 'config') {
    if (args.some((a) => /^(--add|--unset.*|--replace-all|--rename-section|--remove-section|--edit|-e)$/.test(a))) return false;
    if (args.some((a) => /^(--get.*|--list|-l)$/.test(a)) || words[0] === 'get' || words[0] === 'list') return true;
    return words.length === 1;
  }
  if (sub === 'worktree') return words[0] === 'list';
  if (sub === 'notes') return [undefined, 'list', 'show'].includes(positionals(args, ['--ref'])[0]);
  if (sub === 'stash') return words[0] === 'list' || words[0] === 'show';
  if (sub === 'reflog') return words[0] !== 'expire' && words[0] !== 'delete';
  if (sub === 'symbolic-ref') return words.length <= 1 && !args.includes('-d') && !args.includes('--delete');
  if (sub === 'submodule') return words[0] === 'status';
  return false;
}

/** The few writes of the implementer: on its branch, in its worktree. Returns why not, or null. */
function implementerWrite(sub, args, state, elsewhere) {
  if (!['add', 'rm', 'mv', 'restore', 'commit', 'push', 'merge', 'switch', 'checkout'].includes(sub)) return `git ${sub} is not allowed`;
  const repo = state.dir && !elsewhere ? repository(state.dir) : null;
  if (!repo) return `cannot tell which tree git ${sub} would write to: run it plainly in your worktree`;
  if (repo.mainTree) return `git ${sub} would write to the main checkout: stay in your worktree`;
  const branch = state.branch ?? repo.branch;

  if (sub === 'switch' || sub === 'checkout') {
    if (sub === 'checkout' && (args.includes('--') || args.includes('--ours') || args.includes('--theirs'))) {
      return args.some((a) => /^-[bBf]|^--(force|orphan|detach)/.test(a)) ? 'git checkout may only restore files here' : null;
    }
    const [target, ...more] = positionals(args);
    if (!target || more.length || args.some((a) => a.startsWith('-') && !/^(-q|--quiet|--no-guess|--progress)$/.test(a))) {
      return `git ${sub} may only move to the branch the lead created (git switch <branch>); for files, git restore`;
    }
    if (repo.protected.has(target)) return `${target} is a base branch`;
    if (git(state.dir, 'rev-parse', '--verify', '--quiet', `refs/heads/${target}`) === null) return `${target} is not a local branch: the lead creates it; for files, git restore`;
    state.branch = target;
    return null;
  }
  if (!['commit', 'push', 'merge'].includes(sub)) return null;

  if (!branch) return `git ${sub} on a detached HEAD: git switch to the branch the lead created`;
  if (repo.protected.has(branch)) return `git ${sub} on the base branch ${branch}`;
  if (branch.startsWith('worktree-agent-')) return `git ${sub} on ${branch}: first git switch to the branch the lead created`;

  if (sub === 'commit') return args.some((a) => a.startsWith('--am')) ? 'git commit --amend rewrites history: add a new commit' : null;
  if (sub === 'merge') {
    if (args.some((a) => /^--(abort|continue|quit)$/.test(a))) return null;
    const refs = positionals(args, ['-m', '--message', '-F', '--file', '-X', '-s', '--strategy']);
    const base = (r) => repo.protected.has(r.replace(/^origin\//, ''));
    return refs.length && refs.every(base) ? null : 'git merge may only bring the base branch in (git merge origin/<base>)';
  }
  const flag = args.find((a) => a.startsWith('-') && !/^(-u|--set-upstream|-n|--dry-run|-q|--quiet|-v|--verbose|--progress|--porcelain)$/.test(a));
  if (flag) return `git push ${flag} is not allowed`;
  const [remote, refspec, ...more] = positionals(args);
  const own = [branch, `refs/heads/${branch}`];
  const [from, to = from === 'HEAD' ? branch : from] = (refspec ?? '').split(':');
  return remote === 'origin' && !more.length && [...own, 'HEAD'].includes(from) && own.includes(to)
    ? null : `only git push [-u] origin ${branch} is allowed`;
}

function judgeGit(args, type, state, asApp) {
  let dir = state.dir;
  let elsewhere = false;
  let n = 0;
  for (; args[n]?.startsWith('-'); n++) {
    if (args[n] === '-C') { dir = enter(dir, args[++n]); elsewhere ||= !dir; }
    else if (args[n] === '-c') { if (/^alias\./i.test(args[++n] ?? '') && type) return 'git -c alias.* is not allowed'; }
    else if (/^--(git-dir|work-tree|namespace)/.test(args[n])) { elsewhere = true; if (!args[n].includes('=')) n++; }
  }
  const sub = args[n];
  const rest = args.slice(n + 1);
  if (!sub || rest.includes('--help') || reads(sub, rest)) return null;
  const unwrapped = `git ${sub} must go through the agents' GitHub App: ${AS_APP} git ${sub} ...`;
  if (!type) return asApp || !APP_WRITES.includes(sub) ? null : unwrapped;
  if (type !== 'implementer') return `git ${sub} is a write`;
  const local = { dir, branch: state.branch };
  const reason = implementerWrite(sub, rest, local, elsewhere || state.elsewhere);
  state.branch = local.branch;
  if (reason || asApp || !APP_WRITES.includes(sub)) return reason;
  return unwrapped;
}

// ---- gh ----------------------------------------------------------------------------------------------------------

export const GH_READS = {
  pr: ['view', 'list', 'diff', 'checks', 'status'], issue: ['view', 'list', 'status'], repo: ['view', 'list'], run: ['view', 'list', 'watch'],
  workflow: ['view', 'list'], release: ['view', 'list'], label: ['list'], auth: ['status'],
};
/** Actions that change nothing on GitHub but are not in the reads above: left to the main session, without the script. */
export const GH_LOCAL = { pr: ['checkout'], repo: ['clone', 'set-default'], run: ['download'], release: ['download'] };

/** Whether `gh api` with these words writes: a method that is not GET, or fields without one. */
export function apiWrites(args) {
  let method = null;
  let fields = false;
  args.forEach((a, i) => {
    const m = /^(?:-X|--method)(?:=)?(.*)$/.exec(a);
    if (m) method = (m[1] || args[i + 1] || '').toUpperCase();
    if (/^(-f|-F|--field|--raw-field|--input)/.test(a)) fields = true;
  });
  return method ? method !== 'GET' : fields;
}

/** Why a subagent's `gh pr comment` is refused: it must carry the marker, or it would read as the user's own word. */
function judgeComment(args, cmd, state) {
  if (args.some((a) => /^(--edit-last|--delete-last|--create-if-none|--web|-w|--editor|-e|-R|--repo(=.*)?)$/.test(a))) return 'only a new comment on this repository is allowed';
  let body = null;
  for (let n = 0; n < args.length; n++) {
    const [, flag, attached] = /^(--body-file|--body|-F|-b)(?:=(.*))?$/s.exec(args[n]) ?? [];
    if (!flag) continue;
    const value = attached ?? args[++n] ?? '';
    if (flag === '--body' || flag === '-b') body = value;
    else if (value === '-') body = cmd.heredocs.at(-1) ?? null;
    else { try { body = readFileSync(enter(state.dir, value), 'utf8'); } catch { body = null; } }
  }
  return body?.replace(/^\uFEFF/, '').startsWith(MARKER) ? null
    : `the comment must start with the line ${MARKER}; pass it as ${AS_APP} gh pr comment <number> --body-file - <<'REPORT'`;
}

function judgeGh(args, type, cmd, state, asApp) {
  let n = 0;
  while (args[n]?.startsWith('-')) n += args[n] === '-R' || args[n] === '--repo' ? 2 : 1;
  const [area, ...rest] = args.slice(n);
  if (!area || args.includes('--help') || ['help', 'version', 'status', 'search'].includes(area) || (!type && asApp)) return null;
  if (area === 'api') {
    if (!apiWrites(rest)) return null;
    return type ? 'gh api may only read (GET)' : 'gh api with this method or these fields is a write';
  }
  const action = positionals(rest, ['-R', '--repo'])[0];
  if (GH_READS[area]?.includes(action)) return null;
  if (!type) {
    // Only the areas the script runs: elsewhere (gh auth, config, gist, secret...) there is no way through it to point to.
    const runs = area !== 'auth' && Object.hasOwn(GH_READS, area);
    return runs && action && !GH_LOCAL[area]?.includes(action) ? `gh ${area} ${action} is a write` : null;
  }
  if (area === 'pr' && action === 'comment' && COMMENTERS.includes(type)) {
    const reason = judgeComment(args.slice(args.indexOf('comment') + 1), cmd, state);
    if (reason || asApp) return reason;
    return `gh pr comment must go through the agents' GitHub App: ${AS_APP} gh pr comment <number> --body-file - <<'REPORT'`;
  }
  return `gh ${area}${action ? ` ${action}` : ''} is a write`;
}

// ---- Archive stdout reads ----------------------------------------------------------------------------------------

// `archive` is not in READS: the own-project guard has its own output-file rule, and a read here must also see the
// whole command. These helpers recognise only a sole local, built-in-tar archive with no shell operator or redirection.
// The transparent wrappers below execute one command and do not open an output file themselves. Other wrappers are
// still inspected so that an archive behind them is refused rather than accidentally made readable by this exception.
const ARCHIVE_TRANSPARENT = new Set(['env', 'timeout', 'nice', 'command', 'builtin', 'setsid', 'winpty', 'stdbuf', 'exec']);
const WRAPPER_WORD = /^-|^\d+(\.\d+)?[smhd]?$|^\{\}$/;
const DURATION = /^\d+(\.\d+)?[smhd]?$/;

/** Quote a word when it is appended to an env -S string without losing its argument boundaries. */
function quoteWord(word, ps) {
  return ps ? `'${word.replaceAll("'", "''")}'`
    : `'${word.replaceAll("'", "'\\''")}'`;
}

/** Whether shell text contains a redirection, pipeline, chain, group or command substitution outside quotes. */
function shellBoundary(text, ps) {
  const src = text.replace(/[ \t\r\n]+$/, '');
  let quote = null;
  let ansi = false;
  let word = false;
  let comment = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (comment) {
      if (c === '\n') {
        if (src.slice(i + 1).trim()) return true;
        comment = false;
        word = false;
      }
      continue;
    }
    if (quote === "'") {
      if (ps && c === "'" && src[i + 1] === "'") { i++; continue; }
      if (!ps && ansi && c === '\\') { i++; continue; }
      if (c === "'") { quote = null; ansi = false; }
      continue;
    }
    if (quote === '"') {
      if (ps && c === '`') { i++; continue; }
      if (!ps && c === '\\') { i++; continue; }
      if (c === '"') quote = null;
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n') {
      if (c === '\n' && src.slice(i + 1).trim()) return true;
      word = false;
      continue;
    }
    if (c === '#' && !word) { comment = true; continue; }
    if (!ps && c === '\\') { word = true; i++; continue; }
    if (ps && c === '`') { word = true; i++; continue; }
    if (!ps && c === '$' && src[i + 1] === '{') {
      const close = src.indexOf('}', i + 2);
      if (close >= 0) { i = close; word = true; continue; }
    }
    if (!ps && c === '$' && src[i + 1] === "'") { quote = "'"; ansi = true; word = true; i++; continue; }
    if (c === '@' && (src[i + 1] === "'" || src[i + 1] === '"') && /^\r?\n/.test(src.slice(i + 2))) return true;
    if (c === "'" || c === '"') { quote = c; ansi = false; word = true; continue; }
    if ('<>|&;(){}'.includes(c)) return true;
    word = true;
  }
  return false;
}

// Before `--`, expansion can turn one word into options or several words. After `--`, expanded words remain
// pathspecs, so they do not reopen the option region.
const EXPANDABLE = /[$`"'*?\[\]{}!]|^@/;
const ENV_S_UNSAFE = new Set(['\\', "'", '"', '`', '$', '@', '*', '?', '[', ']', '{', '}', '!']);
const hasUnsafeEnvS = (text) => [...text].some((c) => ENV_S_UNSAFE.has(c));

/** Lex env -S just far enough to find a literal option terminator and unsafe pre-option constructs. */
function envSAnalysis(text) {
  const tokens = [];
  let token = null;
  let quote = null;
  let i = 0;
  const begin = (at) => { if (!token) token = { text: '', dynamic: false, escaped: false, start: at }; };
  const add = (s, dynamic = false, escaped = false) => {
    begin(i);
    token.text += s;
    token.dynamic ||= dynamic;
    token.escaped ||= escaped;
  };
  const end = () => { if (token) { tokens.push(token); token = null; } };
  for (; i < text.length; i++) {
    const c = text[i];
    if (quote === "'") {
      if (c === "'") quote = null;
      else add(c);
      continue;
    }
    if (quote === '"') {
      if (c === '"') { quote = null; continue; }
      if (c === '\\') {
        if (i + 1 < text.length) { add(text[i + 1], false, true); i++; }
        else add(c, false, true);
        continue;
      }
      if (c === '$' || c === '`') {
        add('x', true);
        if (c === '$' && text[i + 1] === '{') {
          const close = text.indexOf('}', i + 2);
          i = close < 0 ? text.length : close;
        } else if (c === '$' && text[i + 1] === '(') {
          const close = text.indexOf(')', i + 2);
          i = close < 0 ? text.length : close;
        } else if (c === '`') {
          const close = text.indexOf('`', i + 1);
          i = close < 0 ? text.length : close;
        } else if (c === '$') {
          while (i + 1 < text.length && /[\w:@]/.test(text[i + 1])) i++;
        }
        continue;
      }
      add(c, c === '!');
      continue;
    }
    if (c === "'" || c === '"') { begin(i); quote = c; continue; }
    if (c === '\\') {
      if (i + 1 < text.length) { add(text[i + 1], false, true); i++; }
      else add(c, false, true);
      continue;
    }
    if (c === '$' || c === '`') {
      add('x', true);
      if (c === '$' && text[i + 1] === '{') {
        const close = text.indexOf('}', i + 2);
        i = close < 0 ? text.length : close;
      } else if (c === '$' && text[i + 1] === '(') {
        const close = text.indexOf(')', i + 2);
        i = close < 0 ? text.length : close;
      } else if (c === '`') {
        const close = text.indexOf('`', i + 1);
        i = close < 0 ? text.length : close;
      } else if (c === '$') {
        while (i + 1 < text.length && /[\w:@]/.test(text[i + 1])) i++;
      }
      continue;
    }
    if (/\s/.test(c)) { end(); continue; }
    const dynamic = c === '!' || c === '*' || c === '?' || c === '[' || c === ']' || c === '{' || c === '}'
      || (c === '@' && (token === null || token.text === ''));
    add(c, dynamic);
  }
  end();
  const boundary = tokens.findIndex((t) => t.text === '--' && !t.dynamic && !t.escaped);
  const prefix = boundary < 0 ? tokens : tokens.slice(0, boundary);
  return {
    unsafe: prefix.some((t) => t.dynamic || t.escaped),
    head: tokens[0]?.text ?? '',
    headDynamic: !!(tokens[0]?.dynamic || tokens[0]?.escaped),
  };
}

const PS_TARGET = /^(?:\[[^\]\r\n]+\])?\$[\w:]+(?:(?:\[[^\]\r\n]+\])|(?:\.[\w]+))*$/i;
const PS_ATTACHED = /^(?:\[[^\]\r\n]+\])?\$[\w:]+(?:(?:\[[^\]\r\n]+\])|(?:\.[\w]+))*[-+*\/%]?=/i;
const PS_VARIABLE = /^(?:\[[^\r\n]+\]\s*)*\$(?:[\w:]+|\{[^}\r\n]+\})(?:\s*(?:(?:\[[^\]\r\n]*\])|(?:\.\s*[\w]+)))*$/i;
const PS_ASSIGNMENT_CHARS = '+-*/%';

/** The minimal archive options: default/tar, list, and positionals (including option-like pathspecs after `--`). */
function archiveArgs(args, dynamic = [], ps = false, commas = []) {
  let options = true;
  let list = false;
  let words = 0;
  for (let n = 0; n < args.length; n++) {
    const arg = args[n];
    if (options && arg === '--') { options = false; continue; }
    // PowerShell argument mode can turn an unquoted comma into another native argument. Quoted commas stay literal.
    if (options && ps && commas[n]) return false;
    if (options && EXPANDABLE.test(arg) && dynamic[n] !== false) return false;
    if (options && arg === '--format') {
      if (args[n + 1] !== 'tar') return false;
      n++;
      continue;
    }
    if (options && arg === '--format=tar') continue;
    if (options && (arg === '--list' || arg === '-l')) { list = true; continue; }
    if (options && arg.startsWith('-')) return false;
    words++;
  }
  return words > 0 || list;
}

/** Find `archive` after git's global options. Only `-C` is part of the approved local-read form. */
function gitArchive(args, dynamic = [], ps = false, commas = []) {
  let local = true;
  let n = 0;
  for (; n < args.length; n++) {
    const arg = args[n];
    if (arg === 'archive') {
      const expanded = args.slice(0, n).some((word, i) => (EXPANDABLE.test(word) && dynamic[i] !== false) || (ps && commas[i]));
      return { found: true, safe: local && !expanded && archiveArgs(args.slice(n + 1), dynamic.slice(n + 1), ps, commas.slice(n + 1)) };
    }
    if (!arg.startsWith('-')) {
      // An expandable subcommand can itself become `archive`; a later literal `archive` is not required.
      if ((EXPANDABLE.test(arg) && dynamic[n] !== false) || (ps && commas[n])) return { found: true, safe: false };
      return { found: false, safe: false };
    }
    if (arg === '-C') {
      if (n + 1 >= args.length) return { found: false, safe: false };
      n++;
    } else if (['-c', '--git-dir', '--work-tree', '--namespace'].includes(arg)) {
      local = false;
      if (n + 1 >= args.length) return { found: false, safe: false };
      n++;
    } else local = false;
  }
  return { found: false, safe: false };
}

/** Whether a PowerShell assignment captures an archive command, including targets the word reader splits. */
function psAssignedArchive(text) {
  let segmentStart = 0;
  let quote = null;
  let brackets = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote === "'") {
      if (c === "'" && text[i + 1] === "'") i++;
      else if (c === "'") quote = null;
      continue;
    }
    if (quote === '"') {
      if (c === '`') i++;
      else if (c === '"') quote = null;
      continue;
    }
    if (c === "'" || c === '"') { quote = c; continue; }
    if (c === '`') { i++; continue; }
    if (c === '#') {
      while (i < text.length && text[i] !== '\n' && text[i] !== '\r') i++;
      if (i < text.length) segmentStart = i + 1;
      continue;
    }
    // A braced variable is a target, not a PowerShell scriptblock/group delimiter.
    if (c === '$' && text[i + 1] === '{') {
      const close = text.indexOf('}', i + 2);
      if (close >= 0) { i = close; continue; }
    }
    if (c === '[') { brackets++; continue; }
    if (c === ']' && brackets) { brackets--; continue; }
    if (brackets) continue;
    // Inspect each command/group independently. In particular, do not include an earlier echo, if condition, or
    // chained command in the assignment target.
    if (';\r\n{}()|&'.includes(c)) { segmentStart = i + 1; continue; }
    if (c !== '=') continue;
    const previous = text[i - 1] ?? '';
    // Equality and redirection operators are not capture assignments.
    if (text[i + 1] === '=' || text[i + 1] === '>' || previous === '=' || previous === '!' || previous === '<' || previous === '>') continue;
    const start = previous && PS_ASSIGNMENT_CHARS.includes(previous) ? i - 1 : i;
    const target = text.slice(segmentStart, start).trim().replace(/^(?:return|throw)\s+/i, '').trim();
    const valid = PS_VARIABLE.test(target);
    const variableLike = /^(?:\[[^\r\n]+\]\s*)*\$/.test(target);
    // An unrecognized target with whitespace is not necessarily an assignment (for example, an echo argument).
    // Without whitespace, fail closed instead: $$ and malformed variable targets must not hide a captured archive.
    if (!variableLike || (!valid && /\s/.test(target))) continue;
    const rhs = text.slice(i + 1);
    if (archiveLine(rhs, true).found && (valid || !/\s/.test(target))) return true;
  }
  return false;
}

/** Why a command line contains an archive read, and whether the whole line is the approved form. */
function archiveLine(text, ps, inheritedHeredocs = []) {
  // PowerShell assignments capture the RHS instead of leaving it on stdout. Inspect the raw assignment as well as the
  // parsed words: braced, typed and indexed targets can be split into several words by the shell reader.
  if (ps && psAssignedArchive(text)) return { found: true, safe: false };
  let commands;
  try { commands = parse(text, ps, true); } catch { return { found: false, safe: false }; }
  let found = false;
  let safe = false;
  for (const cmd of commands) {
    // env -S executes its split string with the outer command's stdin. Keep a heredoc attached to that first
    // command so a nested shell is inspected too; a heredoc always makes the whole archive form ineligible.
    const at = inheritedHeredocs.length && cmd === commands[0] ? { ...cmd, heredocs: [...cmd.heredocs, ...inheritedHeredocs] } : cmd;
    const result = archiveCommand(at, ps);
    found ||= result.found;
    if (commands.length === 1 && result.safe && at.scope.length === 0 && !at.redirects.length && !at.heredocs.length
      && !shellBoundary(text, ps)) safe = true;
  }
  return { found, safe };
}

/** Inspect the command and the commands an understood wrapper or shell may run. */
function archiveCommand(cmd, ps) {
  let words = cmd.words;
  let dynamic = cmd.dynamic ? [...cmd.dynamic] : null;
  let commas = cmd.comma ? [...cmd.comma] : null;
  let n = 0;
  let plain = true;
  let wrapped = false;
  const restCommand = (start) => ({ words: words.slice(start), heredocs: cmd.heredocs,
    ...(dynamic ? { dynamic: dynamic.slice(start) } : {}), ...(commas ? { comma: commas.slice(start) } : {}) });
  for (;;) {
    const w = words[n];
    if (w === undefined) return { found: false, safe: false };
    // In PowerShell, an assignment captures the RHS command's output; it is not a stdout archive read. Handle
    // attached and spaced operators, with optional type and index/member suffixes on the variable target.
    const attached = ps ? PS_ATTACHED.exec(w) : null;
    if (attached) {
      const rhs = w.slice(attached[0].length);
      plain = false;
      if (rhs) {
        words = [...words];
        if (dynamic) dynamic = [...dynamic];
        if (commas) commas = [...commas];
        words[n] = rhs;
        if (dynamic) dynamic[n] = true;
      } else n++;
      continue;
    }
    const psVariable = ps && PS_TARGET.test(w);
    const next = words[n + 1] ?? '';
    const psAssignment = psVariable && /^[-+*\/%]?=$/.test(next);
    const psAttachedRhs = psVariable && /^[-+*\/%]?=.+/.test(next);
    if (psAssignment || psAttachedRhs) {
      plain = false;
      if (psAttachedRhs) {
        const rhs = next.slice(next.indexOf('=') + 1);
        words = [...words];
        if (dynamic) dynamic = [...dynamic];
        if (commas) commas = [...commas];
        words[n + 1] = rhs;
        if (dynamic) dynamic[n + 1] = true;
        n++;
      } else n += 2;
      continue;
    }
    if (/^[A-Za-z_]\w*\+?=/.test(w) || KEYWORDS.has(w)) {
      plain = false;
      n++;
      continue;
    }
    // An expandable word in a wrapper's option region can become options or another command. Once a wrapper has
    // been seen, an expandable command word is also unsafe even when no literal archive remains in the text.
    const comma = ps && commas?.[n];
    if ((EXPANDABLE.test(w) && dynamic?.[n] !== false) || comma) {
      const inner = archiveCommand(restCommand(n + 1), ps);
      if (inner.found || wrapped) return { found: true, safe: false };
    }
    const wrapper = name(w);
    if (!Object.hasOwn(WRAPPERS, wrapper)) break;
    wrapped = true;
    let wrapperPlain = ARCHIVE_TRANSPARENT.has(wrapper);
    for (n++; WRAPPER_WORD.test(words[n] ?? ''); n++) {
      const option = words[n];
      if (wrapper === 'env' && /^(-S|--split-string)/.test(option)) {
        let value;
        let rest;
        if (option === '-S' || option === '--split-string') { value = words[n + 1]; rest = n + 2; }
        else if (option.startsWith('-S')) { value = option.slice(2); rest = n + 1; }
        else if (option.startsWith('--split-string=')) { value = option.slice('--split-string='.length); rest = n + 1; }
        else { value = option.replace(/^(-S|--split-string=?)/, ''); rest = n + 1; wrapperPlain = false; }
        const tail = words.slice(rest).map((word) => quoteWord(word, ps));
        const inner = archiveLine([...(value?.trim() ? [value] : []), ...tail].join(' '), ps, cmd.heredocs);
        // Only unsafe constructs before a literal, unexpanded -- can create archive options. Quoting and expansion
        // after that boundary remain pathspecs. Trailing arguments stay ineligible, but are inspected as well.
        const analysis = envSAnalysis(value ?? '');
        const unsafe = analysis.unsafe || words.slice(rest).some((word) => hasUnsafeEnvS(word)) || dynamic?.[n] !== false
          || commas?.[n] || words.slice(rest).some((_, i) => commas?.[rest + i]);
        const fallbackHead = (value?.trim() ? value.trim().split(/\s+/, 1)[0] : words[rest]) ?? '';
        const head = analysis.head || fallbackHead;
        const command = name(head);
        const potential = analysis.headDynamic || head.startsWith('$') || head.startsWith('@') || command === 'git' || Object.hasOwn(WRAPPERS, command)
          || ['bash', 'sh', 'zsh', 'dash', 'powershell', 'pwsh'].includes(command);
        const found = inner.found || (unsafe && potential);
        return { found, safe: plain && wrapperPlain && !unsafe && rest === words.length && !!value?.trim() && inner.safe };
      }
      if (WRAPPERS[wrapper]?.test(option)) {
        if ((EXPANDABLE.test(words[n + 1] ?? '') && dynamic?.[n + 1] !== false) || (ps && commas?.[n + 1])) wrapperPlain = false;
        n++;
      } else if (!DURATION.test(option) && option !== '{}' && option !== '-') wrapperPlain = false;
    }
    if (!ARCHIVE_TRANSPARENT.has(wrapper)) {
      if (wrapper === 'watch') {
        const inner = archiveLine(words.slice(n).join(' '), ps, cmd.heredocs);
        return { found: inner.found, safe: false };
      }
      return { found: archiveCommand(restCommand(n), ps).found, safe: false };
    }
    plain &&= wrapperPlain;
  }

  const program = name(words[n]);
  const args = words.slice(n + 1);
  const argsDynamic = dynamic?.slice(n + 1) ?? [];
  const argsComma = commas?.slice(n + 1) ?? [];
  if (program === 'git') {
    const result = gitArchive(args, argsDynamic, ps, argsComma);
    return { found: result.found, safe: plain && result.safe };
  }
  if (['bash', 'sh', 'zsh', 'dash'].includes(program)) {
    const commands = args.map((arg, i) => /^-[a-z]*c$/.test(arg) ? i : -1).filter((i) => i >= 0);
    let found = false;
    let innerSafe = true;
    for (const c of commands) {
      // The inner shell reparses this word. An outer expansion can therefore change its quoting and inject options
      // even when the inner text looks like a single-quoted literal; fail closed on that boundary.
      if (argsDynamic[c + 1] !== false || argsComma[c + 1]) { found = true; innerSafe = false; }
      const result = archiveLine(args[c + 1] ?? '', false);
      found ||= result.found;
      innerSafe &&= result.safe;
    }
    for (const text of cmd.heredocs) {
      const result = archiveLine(text, false);
      found ||= result.found;
      innerSafe &&= result.safe;
    }
    return { found, safe: plain && commands.length === 1 && commands[0] === 0 && args[0] === '-c' && args.length === 2 && !cmd.heredocs.length && innerSafe && found };
  }
  if (program === 'powershell' || program === 'pwsh') {
    if (args.some((arg) => /^-e(nc|ncodedcommand)?$/i.test(arg))) return { found: false, safe: false };
    const commands = args.map((arg, i) => /^-c(ommand)?$/i.test(arg) ? i : -1).filter((i) => i >= 0);
    let found = false;
    let innerSafe = true;
    for (const c of commands) {
      if (args.slice(c + 1).some((_, i) => argsDynamic[c + 1 + i] !== false || argsComma[c + 1 + i])) { found = true; innerSafe = false; }
      const result = archiveLine(args.slice(c + 1).join(' '), true);
      found ||= result.found;
      innerSafe &&= result.safe;
    }
    return { found, safe: plain && commands.length === 1 && commands[0] === 0 && /^-c(ommand)?$/i.test(args[0]) && args.length === 2 && innerSafe && found };
  }
  if (program === 'cmd') {
    const c = args.findIndex((arg) => /^\/{1,2}[ck]$/i.test(arg));
    if (c >= 0) return { found: archiveLine(args.slice(c + 1).join(' '), true, cmd.heredocs).found, safe: false };
  }
  if (['eval', 'iex', 'invoke-expression'].includes(program)) {
    return { found: archiveLine(args.join(' '), ps, cmd.heredocs).found, safe: false };
  }
  if (program === 'find') {
    const e = args.findIndex((arg) => arg === '-exec' || arg === '-execdir');
    if (e >= 0) return { found: archiveCommand(restCommand(n + e + 2), ps).found, safe: false };
  }
  if (program === 'start-process' && args.some((arg) => /\barchive\b/i.test(arg)) && args.some((arg) => /\bgit\b/i.test(arg))) {
    return { found: true, safe: false };
  }
  const script = program === WRAPPER ? n : ['node', 'nodejs'].includes(program) ? words.findIndex((w, i) => i > n && name(w) === WRAPPER) : -1;
  if (script >= 0) return { found: archiveCommand(restCommand(script + 1), ps).found, safe: false };
  return { found: false, safe: false };
}

// ---- Commands ----------------------------------------------------------------------------------------------------

/** Variables that point git at another tree than the one the command runs in. */
const GIT_REDIRECT = /^(GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE)\+?=|\$?env:GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE)\b)/i;
/** `asApp`: these words follow the wrapper, so git and gh run as the agents' GitHub App. */
function judgeWords(words, cmd, type, state, ps, asApp = false) {
  let n = 0;
  if (words.some((w) => GIT_REDIRECT.test(w))) state.elsewhere = true;
  for (;;) {
    const w = words[n];
    if (w === undefined) return null;
    if (/^[A-Za-z_]\w*\+?=/.test(w) || KEYWORDS.has(w)) n++;
    else if (ps && w.startsWith('$') && words[n + 1] === '=') n += 2;
    else if (Object.hasOwn(WRAPPERS, name(w))) {
      const wrapper = name(w);
      for (n++; /^(-|\d+(\.\d+)?[smhd]?$|\{\}$)/.test(words[n] ?? ''); n++) {
        const option = words[n];
        if (/^(-C|-D|--chdir)/.test(option) && (wrapper === 'env' || wrapper === 'sudo')) state.elsewhere = true;
        if (wrapper === 'env' && /^(-S|--split-string)/.test(option)) return judge(option.replace(/^(-S|--split-string=?)/, '') || words[n + 1] || '', type, state, ps);
        if (WRAPPERS[wrapper]?.test(option)) n++;
      }
      // watch hands its words to a shell.
      if (wrapper === 'watch') return judge(words.slice(n).join(' '), type, state, ps);
    }
    else break;
  }
  const program = name(words[n]);
  const args = words.slice(n + 1);
  const inner = (text, inPs = ps) => judge(text, type, state, inPs);

  // The wrapper is only a prefix: what follows it is judged as the git or gh command it runs.
  const script = program === WRAPPER ? n : ['node', 'nodejs'].includes(program) ? words.findIndex((w, i) => i > n && name(w) === WRAPPER) : -1;
  if (script >= 0) {
    const [ran] = words.slice(script + 1);
    if (ran === undefined || ran === 'whoami') return null;
    if (ran === 'git' || ran === 'gh') return judgeWords(words.slice(script + 1), cmd, type, state, ps, true);
    return type ? `a subagent runs only git, gh or whoami through ${WRAPPER}: filing an issue in another project (file-issue) is the lead's` : null;
  }
  if (program === 'git') return judgeGit(args, type, state, asApp);
  // A lead-only script writes to GitHub from inside, so it is refused by name. npm hands a script only what follows `--`.
  if (type && (program === 'npm' || (['node', 'nodejs'].includes(program) && args.includes('--run')))) {
    const entry = LEAD_ONLY.find((e) => args.includes(e.npm));
    if (!entry) return null;
    const passed = args.includes('--') ? args.slice(args.indexOf('--') + 1) : [];
    return passed.includes('--dry-run') ? null : leadOnly(entry);
  }
  for (const entry of type ? LEAD_ONLY : []) {
    const at = program === entry.file ? n : ['node', 'nodejs'].includes(program) && !args.some((a) => a === '--check' || a === '-c') ? words.findIndex((w, i) => i > n && name(w) === entry.file) : -1;
    if (at >= 0) return words.slice(at + 1).includes('--dry-run') ? null : leadOnly(entry);
  }
  if (program === 'gh') return judgeGh(args, type, cmd, state, asApp);
  if (['cd', 'pushd', 'chdir', 'set-location', 'sl', 'push-location'].includes(program)) {
    state.dir = enter(state.dir, positionals(args)[0]);
    return null;
  }
  if (['bash', 'sh', 'zsh', 'dash'].includes(program)) {
    const c = args.findIndex((a) => /^-[a-z]*c$/.test(a));
    for (const text of c >= 0 ? [args[c + 1] ?? ''] : cmd.heredocs) { const reason = inner(text, false); if (reason) return reason; }
    return null;
  }
  if (program === 'powershell' || program === 'pwsh') {
    if (args.some((a) => /^-e(nc|ncodedcommand)?$/i.test(a))) return 'an encoded command cannot be read';
    const c = args.findIndex((a) => /^-c(ommand)?$/i.test(a));
    return c >= 0 ? inner(args.slice(c + 1).join(' '), true) : null;
  }
  if (program === 'cmd') {
    const c = args.findIndex((a) => /^\/{1,2}[ck]$/i.test(a));
    return c >= 0 ? inner(args.slice(c + 1).join(' ')) : null;
  }
  if (['eval', 'iex', 'invoke-expression'].includes(program)) return inner(args.join(' '));
  if (program === 'start-process') return args.some((a) => /\b(git|gh)\b/i.test(a)) ? 'run git and gh directly, not through Start-Process' : null;
  if (program === 'find') {
    const e = args.findIndex((a) => a === '-exec' || a === '-execdir');
    return e >= 0 ? judgeWords(args.slice(e + 1), cmd, type, state, ps) : null;
  }
  return null;
}

/** Why a subagent of this type, or the main session (type null), may not run this command, or null. */
function judge(text, type, state, ps) {
  let commands;
  try {
    commands = parse(text, ps);
  } catch (error) {
    const scripts = LEAD_ONLY.flatMap((e) => [e.npm, e.file.replace(/\.[cm]?js$/, '')]).filter(Boolean).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const writes = type ? new RegExp(['\\b(git|gh)\\b', ...scripts].join('|'), 'i') : /\bgh\b|\bgit\b[\s\S]*\b(commit|merge|push)\b/i;
    return writes.test(text) ? `${UNREADABLE} (${error.message})` : null;
  }
  for (const cmd of commands) {
    const reason = judgeWords(cmd.words, cmd, type, state, ps);
    if (reason) return reason;
  }
  return null;
}

/** The text that refuses this command (`type`: the subagent's, null for the main session), or null to let it run. */
export function refusal({ command, type, cwd, ps }) {
  let reason = null;
  if (type) {
    const archive = archiveLine(command, ps);
    if (archive.safe) return null;
    if (archive.found) reason = 'git archive must be a sole local built-in-tar stdout read';
  }
  reason ??= judge(command, type, { dir: cwd, branch: null }, ps);
  if (!reason) return null;
  const rules = type === 'implementer' ? RULES.implementer : COMMENTERS.includes(type) ? RULES.reviewer : RULES.other;
  const advice = reason.startsWith(UNREADABLE) ? `${UNREADABLE_HINT} ${MAIN_RULE}` : MAIN_RULE;
  return type ? `Blocked for subagent ${type}: ${reason}. ${rules}` : `Blocked: ${reason}. ${advice}`;
}
