// The clean-up of what sessions leave behind, run by the lead when its session starts (agent-cleanup.mjs). It removes only
// what loses nothing:
// - a folder under .claude/worktrees/ that git no longer registers and that holds only folders and dangling links whose
//   missing targets are inside that same folder; each link is unlinked, never followed;
// - a `worktree-agent-*` branch with no commit missing from the base;
// - a branch of a merged pull request of this repository that still points at the merged head, here and on origin, unless
//   it looks long-lived: GitHub protects it or has rules on it, it has been the base of a pull request, or more than one
//   was merged from it. One that was merged from once and shows none of these cannot be told from a task branch.
// It never removes a registered worktree, the base or default branch, a branch a worktree uses, or one that is the head or
// base of an open pull request. What it cannot tell, it leaves: with any list unread, it deletes nothing that depends on
// it. It reports what it removed, with each branch's commit, and what it left and why. Folder candidates are
// atomically quarantined on the same filesystem and revalidated after the rename; uncertain entries remain for review.
// Tested by `npm test`.
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmdirSync, unlinkSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

const AGENT = 'worktree-agent-';
/** A list this long may have been cut short. */
export const LIMIT = 1000;
/** Branches deleted on origin by one push: a command line has a length limit. */
const BATCH = 50;

function git(dir, ...args) {
  const done = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', timeout: 60_000, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  if (done.status !== 0) throw new Error(`git ${args[0]}: ${done.stderr?.trim() || done.error?.message || `exit ${done.status}`}`);
  return done.stdout.trim();
}
const tried = (read, otherwise = null) => { try { return read(); } catch { return otherwise; } };
const lines = (text) => text.split(/\r?\n/).filter(Boolean);
const firstLine = (error) => lines(error.message)[0];

/** A path as the file system has it, comparable whatever case it was typed in. */
function canonical(path) {
  const found = tried(() => realpathSync.native(path), resolve(path));
  return process.platform === 'win32' || process.platform === 'darwin' ? found.toLowerCase() : found;
}
const within = (path, root) => path === root || path.startsWith(root.endsWith(sep) ? root : root + sep);
/** Whether a path returned by `relative` stays below its base. */
const isInside = (path) => path === '' || (path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path));

/** `{ path, branch, locked }` of every worktree git registers, the main one first. */
function worktrees(root) {
  return git(root, 'worktree', 'list', '--porcelain').split(/\r?\n\r?\n/).map((block) => ({
    path: /^worktree (.+)$/m.exec(block)?.[1],
    branch: /^branch refs\/heads\/(.+)$/m.exec(block)?.[1] ?? null,
    locked: /^locked\b/m.test(block),
  })).filter((w) => w.path);
}

/** Why each branch in use by a worktree is: checked out, being rebased or bisected, or the branch of an agent whose worktree is there. */
function inUse(trees) {
  const used = new Map();
  for (const { path, branch, locked } of trees) {
    const by = `the ${locked ? 'locked ' : ''}worktree ${path}`;
    if (branch) used.set(branch, `checked out in ${by}`);
    const id = /^agent-(.+)$/.exec(basename(path))?.[1];
    if (id && !used.has(`${AGENT}${id}`)) used.set(`${AGENT}${id}`, `the branch of ${by}`);
    const dir = tried(() => resolve(path, git(path, 'rev-parse', '--git-dir')));
    if (!dir) continue;
    for (const file of ['rebase-merge/head-name', 'rebase-apply/head-name', 'BISECT_START']) {
      const name = tried(() => readFileSync(join(dir, file), 'utf8').trim().replace(/^refs\/heads\//, ''));
      if (name) used.set(name, `being rebased or bisected in ${by}`);
    }
  }
  return used;
}

// ---- Folders -----------------------------------------------------------------------------------------------------

const QUARANTINE = '.agent-cleanup-quarantine-';

/** The logical leftover path and its real location, which can differ after an atomic quarantine rename. */
function makeLocation(root, actualRoot = root) {
  const logicalRoot = resolve(root);
  const absolute = resolve(actualRoot);
  const realParent = realpathSync.native(dirname(absolute));
  const realRoot = join(realParent, basename(absolute));
  const stat = lstatSync(realRoot);
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`folder ${logicalRoot} is not a real folder`);
  return { root: logicalRoot, actualRoot: realRoot };
}

/** Whether a directory entry exists without following a final link. */
function entryExists(path) {
  try { lstatSync(path); return true; } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

/** A rename preserves the entry identity where the platform exposes a nonzero inode. */
const sameEntry = (before, after) => before.ino !== 0 && before.dev === after.dev && before.ino === after.ino;

/** Atomically move an entry into a unique quarantine container on the same filesystem. */
function quarantineEntry(path) {
  const container = mkdtempSync(join(dirname(path), QUARANTINE));
  const q = { container, path: join(container, 'entry') };
  try { renameSync(path, q.path); } catch (error) {
    // A failed rename leaves the source alone; remove only a container that is known to be empty.
    try {
      if (entryExists(q.path)) error.quarantine = container;
      else rmdirSync(container);
    } catch { error.quarantine = container; }
    throw error;
  }
  return q;
}

function withQuarantine(q, error) {
  if (error.quarantine) return error;
  const wrapped = new Error(`${firstLine(error)}; quarantine ${q.container} left for manual review`);
  wrapped.quarantine = q.container;
  return wrapped;
}

/** Problems that keep a folder from removal: a file, a quarantine, or a link that is not safely removable. */
function hollowProblems(dir, location, logicalDir = location.root) {
  const problems = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    const logicalPath = join(logicalDir, entry.name);
    if (entry.name.startsWith(QUARANTINE)) {
      problems.push(`quarantine ${logicalPath} left for manual review`);
      continue;
    }
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) {
      const problem = danglingProblem(path, location, logicalPath);
      if (problem) problems.push(`link ${logicalPath} ${problem}`);
    } else if (stat.isDirectory()) problems.push(...hollowProblems(path, location, logicalPath));
    else problems.push(`file ${logicalPath}`);
  }
  return problems;
}

/**
 * Null only when `link` has a missing target inside the logical leftover folder. `logicalLink` retains the link's
 * original location after quarantine; target components are checked with lstat and no link is traversed.
 */
function danglingProblem(link, location, logicalLink = link) {
  let raw;
  try { raw = readlinkSync(link); } catch (error) {
    return `its target could not be read (${error.code ?? error.message})`;
  }
  const target = resolve(dirname(logicalLink), raw);
  const inside = relative(location.root, target);
  if (!isInside(inside)) return `its target ${target} is outside the leftover folder`;
  let stat;
  try { stat = lstatSync(location.actualRoot); } catch (error) {
    return `its target could not be determined safely (${error.code ?? error.message})`;
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) return 'its target could not be determined safely (the leftover folder is not a real folder)';
  const parts = inside ? inside.split(sep) : [];
  let current = location.actualRoot;
  for (let n = 0; n < parts.length; n++) {
    current = join(current, parts[n]);
    try { stat = lstatSync(current); } catch (error) {
      // A missing component is missing too, but only after every earlier component was a real folder.
      if (error.code === 'ENOENT') return null;
      return `its target could not be determined safely (${error.code ?? error.message})`;
    }
    if (stat.isSymbolicLink()) {
      if (n === parts.length - 1) return `its target ${target} exists`;
      return `its target path goes through a link (${current})`;
    }
    if (n < parts.length - 1 && !stat.isDirectory()) return `its target could not be determined safely (${current} is not a folder)`;
  }
  return `its target ${target} exists`;
}

/** Remove the contents of an already quarantined tree, quarantining and revalidating every entry before deletion. */
function removeQuarantined(dir, location, logicalDir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    const logicalPath = join(logicalDir, entry.name);
    if (entry.name.startsWith(QUARANTINE)) throw new Error(`quarantine ${logicalPath} left for manual review`);
    const before = lstatSync(path);
    if (before.isSymbolicLink()) {
      const raw = readlinkSync(path);
      const problem = danglingProblem(path, location, logicalPath);
      if (problem) throw new Error(`link ${logicalPath} ${problem}`);
      const q = quarantineEntry(path);
      try {
        if (entryExists(path)) throw new Error(`replacement at ${logicalPath}`);
        const after = lstatSync(q.path);
        if (!sameEntry(before, after) || !after.isSymbolicLink() || readlinkSync(q.path) !== raw) {
          throw new Error(`quarantined link ${logicalPath} changed`);
        }
        const movedProblem = danglingProblem(q.path, location, logicalPath);
        if (movedProblem) throw new Error(`link ${logicalPath} ${movedProblem}`);
        unlinkSync(q.path);
        rmdirSync(q.container);
      } catch (error) { throw withQuarantine(q, error); }
    } else if (before.isDirectory()) {
      const q = quarantineEntry(path);
      try {
        if (entryExists(path)) throw new Error(`replacement at ${logicalPath}`);
        const after = lstatSync(q.path);
        if (!sameEntry(before, after) || !after.isDirectory() || after.isSymbolicLink()) {
          throw new Error(`quarantined folder ${logicalPath} changed`);
        }
        const problems = hollowProblems(q.path, location, logicalPath);
        if (problems.length) throw new Error(problems.join('; '));
        removeQuarantined(q.path, location, logicalPath);
        if (entryExists(path)) throw new Error(`replacement at ${logicalPath}`);
        const finalStat = lstatSync(q.path);
        if (!sameEntry(before, finalStat) || !finalStat.isDirectory() || finalStat.isSymbolicLink()) {
          throw new Error(`quarantined folder ${logicalPath} changed before removal`);
        }
        rmdirSync(q.path);
        rmdirSync(q.container);
      } catch (error) { throw withQuarantine(q, error); }
    } else throw new Error(`file ${logicalPath} appeared`);
  }
}

/** Quarantine a folder inspected as hollow, then revalidate and remove it deepest first. */
function removeHollow(dir, root) {
  const before = lstatSync(dir);
  if (!before.isDirectory() || before.isSymbolicLink()) throw new Error(`folder ${dir} is not a real folder`);
  const location = makeLocation(root);
  const q = quarantineEntry(dir);
  try {
    if (entryExists(dir)) throw new Error(`replacement at ${dir}`);
    const after = lstatSync(q.path);
    if (!sameEntry(before, after) || !after.isDirectory() || after.isSymbolicLink()) {
      throw new Error(`quarantined folder ${dir} changed`);
    }
    const movedLocation = makeLocation(root, q.path);
    const problems = hollowProblems(q.path, movedLocation);
    if (problems.length) throw new Error(problems.join('; '));
    removeQuarantined(q.path, movedLocation, movedLocation.root);
    if (entryExists(dir)) throw new Error(`replacement at ${dir}`);
    const finalStat = lstatSync(q.path);
    if (!sameEntry(before, finalStat) || !finalStat.isDirectory() || finalStat.isSymbolicLink()) {
      throw new Error(`quarantined folder ${dir} changed before removal`);
    }
    rmdirSync(q.path);
    rmdirSync(q.container);
  } catch (error) { throw withQuarantine(q, error); }
}

function folders({ root, cwd, dryRun, trees, report }) {
  const registered = new Map(trees.map((w) => [canonical(w.path), w]));
  const seen = new Set();
  for (const tree of [root, ...trees.map((w) => w.path)]) {
    const dir = join(tree, '.claude', 'worktrees');
    if (seen.has(canonical(dir)) || !existsSync(dir)) continue;
    seen.add(canonical(dir));
    // Through a link, what is listed could be anywhere.
    if (canonical(dir) !== join(canonical(tree), '.claude', 'worktrees')) { report.left(`folder ${dir}`, 'it is, or is under, a link'); continue; }
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      const what = `folder ${path}`;
      try {
        if (entry.name.startsWith(QUARANTINE)) { report.left(what, 'a clean-up quarantine; manual review'); continue; }
        const stat = lstatSync(path);
        if (stat.isSymbolicLink()) { report.left(what, 'a link'); continue; }
        if (!stat.isDirectory()) { report.left(what, 'a file'); continue; }
        const found = canonical(path);
        const tree = registered.get(found);
        if (tree) report.left(what, `a ${tree.locked ? 'locked' : 'registered'} worktree`);
        else if ([...registered.keys()].some((p) => within(p, found))) report.left(what, 'it holds a registered worktree');
        else if (within(canonical(cwd), found)) report.left(what, 'this command runs in it');
        else {
          const problems = hollowProblems(path, makeLocation(path));
          if (problems.length) report.left(what, `git does not register it, and it is not empty: ${problems.join('; ')}`);
          else {
            if (!dryRun) removeHollow(path, path);
            report.removed(what, 'only folders and safe dangling links, and git does not register it');
          }
        }
      } catch (error) {
        if (error.quarantine) report.left(what, `quarantine ${error.quarantine} left for manual review (${firstLine(error)})`);
        else report.left(what, `it could not be removed (${error.code ?? error.message}): tried again at a later session start`);
      }
    }
  }
}

// ---- Branches ----------------------------------------------------------------------------------------------------

const isText = (v) => typeof v === 'string' && v !== '';
/** What `gh` says as JSON, or a throw: an answer that is not as expected counts as unread. */
function ask(gh, args, sound) {
  const answer = JSON.parse(gh(args));
  if (!sound(answer)) throw new Error(`gh ${args[0]} ${args[1]} answered something else`);
  return answer;
}

/** The repository's default branch, whether it is a fork, and its open and merged pull requests. */
function fromGitHub(repo, gh) {
  const view = ask(gh, ['repo', 'view', repo, '--json', 'defaultBranchRef,isFork'], (v) => isText(v?.defaultBranchRef?.name) && typeof v.isFork === 'boolean');
  const list = (state, fields, sound) => ask(gh, ['pr', 'list', '-R', repo, '--state', state, '--limit', String(LIMIT), '--json', fields], (v) => Array.isArray(v) && v.every(sound));
  const open = list('open', 'headRefName,baseRefName', (p) => isText(p?.headRefName) && isText(p.baseRefName));
  if (open.length >= LIMIT) throw new Error('too many open pull requests to list them all');
  const merged = list('merged', 'number,headRefName,headRefOid,isCrossRepository', (p) => Number.isInteger(p?.number) && isText(p.headRefName) && isText(p.headRefOid) && typeof p.isCrossRepository === 'boolean');
  const guarded = new Set(lines(gh(['api', `repos/${repo}/branches?protected=true&per_page=100`, '--paginate', '--jq', '.[].name'])));
  return { guarded, defaultBranch: view.defaultBranchRef.name, fork: view.isFork, open: new Set(open.flatMap((p) => [p.headRefName, p.baseRefName])), merged: merged.filter((p) => !p.isCrossRepository) };
}

/** Why this branch at this commit is a merged pull request's, or why it cannot be told to be one. */
function mergedAs(merged, name, sha) {
  const named = merged.filter((p) => p.headRefName === name);
  const at = named.find((p) => p.headRefOid === sha);
  if (at) return { gone: `merged pull request #${at.number}` };
  return { kept: named.length ? `it is not at the head merged by pull request #${named[0].number}` : 'no merged pull request of this repository has it as its head' };
}

/** Whether rules of GitHub's rulesets apply to a branch of this name. */
function ruled(repo, gh, name) {
  try {
    return ask(gh, ['api', `repos/${repo}/rules/branches/${encodeURIComponent(name)}`], Array.isArray).length > 0;
  } catch (error) {
    // A private repository on a plan without rulesets answers this: there are none.
    if (/Upgrade to GitHub Pro/i.test(error.message)) return false;
    throw error;
  }
}

/** Why a merged branch is left all the same, as one that may be long-lived, or null. What cannot be asked leaves it. */
function lasting(repo, gh, hub, name) {
  if (hub.guarded.has(name)) return 'GitHub protects it';
  if (hub.merged.filter((p) => p.headRefName === name).length > 1) return 'more than one pull request was merged from it, so it may be long-lived';
  try {
    if (ask(gh, ['pr', 'list', '-R', repo, '--state', 'all', '--base', name, '--limit', '1', '--json', 'number'], Array.isArray).length) return 'it has been the base of a pull request';
    return ruled(repo, gh, name) ? 'GitHub has rules on it' : null;
  } catch (error) {
    return `it could not be told whether it is long-lived (${firstLine(error)})`;
  }
}

/** The line of a failed push that says why. */
function reason(output) {
  const all = lines(output);
  for (const pattern of [/^\s*! \[/, /^remote: error/, /^(error|fatal):/]) {
    const found = all.find((line) => pattern.test(line));
    if (found) return found.trim();
  }
  return all[0]?.trim() ?? 'the push failed';
}

/** Deletes branches on origin with one push, each only if origin still has it at its commit (a lease on the sha). Returns
 * why each one stayed, by name; none for one that went. */
function deleteOnOrigin(push, deletions) {
  const done = push(['--porcelain', '--no-follow-tags', ...deletions.map((d) => `--force-with-lease=refs/heads/${d.name}:${d.sha}`),
    'origin', ...deletions.map((d) => `:refs/heads/${d.name}`)]);
  // `<flag>\t<from>:<to>\t<summary>`, one line for each ref.
  const results = new Map(lines(done.stdout).map((line) => line.split('\t')).filter((f) => f.length === 3).map(([flag, refs, summary]) => [refs.slice(refs.indexOf(':') + 1), { flag, summary }]));
  return new Map(deletions.flatMap(({ name }) => {
    const result = results.get(`refs/heads/${name}`);
    if (result?.flag === '-') return [];
    return [[name, result?.flag === '!' ? result.summary : reason(done.stderr)]];
  }));
}

/** Whether every commit of `sha` is on the base, as this clone has it or as origin last did. */
const onBase = (root, base, sha) => [`refs/heads/${base}`, `refs/remotes/origin/${base}`]
  .some((ref) => tried(() => git(root, 'rev-list', '--count', `${ref}..${sha}`)) === '0');

function branches({ root, cwd, dryRun, trees, repo, noRepo, noPush, gh, push, report }) {
  if (!repo) return report.left('every branch', noRepo);
  let hub;
  try { hub = fromGitHub(repo, gh); } catch (error) { return report.left('every branch', `GitHub could not be read (${firstLine(error)})`); }
  const base = tried(() => git(cwd, 'branch', '--show-current')) || null;
  const head = tried(() => git(root, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD'))?.replace(/^origin\//, '');
  const never = new Set([base, trees[0]?.branch, head, hub.defaultBranch, 'main', 'master'].filter(Boolean));
  const used = inUse(trees);
  const why = (name) => used.get(name) ?? (hub.open.has(name) ? 'an open pull request has it as its head or base' : null);
  const asked = new Map();
  const merged = (name, sha) => {
    const found = mergedAs(hub.merged, name, sha);
    if (!found.gone) return found;
    if (!asked.has(name)) asked.set(name, lasting(repo, gh, hub, name));
    return asked.get(name) ? { kept: asked.get(name) } : found;
  };

  for (const line of lines(git(root, 'for-each-ref', '--format=%(refname)%09%(objectname)%09%(symref)', 'refs/heads'))) {
    const [ref, sha, symref] = line.split('\t');
    const name = ref.slice('refs/heads/'.length);
    if (never.has(name)) continue;
    const what = `branch ${name} (${sha.slice(0, 12)})`;
    const busy = symref ? 'a symbolic ref' : why(name);
    if (busy) { report.left(what, busy); continue; }
    const agent = name.startsWith(AGENT);
    const found = agent && base && onBase(root, base, sha) ? { gone: `no commit missing from ${base}` } : merged(name, sha);
    if (!found.gone) {
      // An agent's branch is mostly here for its own commits: that says more than it having no pull request.
      const own = agent && !hub.merged.some((p) => p.headRefName === name);
      report.left(what, own ? (base ? `it has commits missing from ${base}` : 'no base branch to compare with (detached HEAD)') : found.kept);
      continue;
    }
    try {
      if (!dryRun) {
        if (git(root, 'rev-parse', '--verify', ref) !== sha) throw new Error('it has moved since it was checked');
        // git itself refuses a branch a worktree uses.
        git(root, 'branch', '-D', name);
      }
      report.removed(what, found.gone);
    } catch (error) {
      report.left(what, firstLine(error));
    }
  }

  let remote;
  try { remote = lines(git(root, 'ls-remote', '--heads', 'origin')); } catch (error) { return report.left('every branch on origin', `origin could not be listed (${firstLine(error)})`); }
  const blocked = noPush ?? (hub.fork ? 'origin is a fork: a branch there may be the head of a pull request in the parent repository' : null);
  if (blocked) return report.left('every branch on origin', blocked);
  const deletions = [];
  for (const line of remote) {
    const [sha, ref] = line.split('\t');
    const name = ref.slice('refs/heads/'.length);
    if (never.has(name)) continue;
    const what = `branch ${name} on origin (${sha.slice(0, 12)})`;
    const found = why(name) ? { kept: why(name) } : merged(name, sha);
    if (!found.gone) report.left(what, found.kept);
    else deletions.push({ name, sha, what, gone: found.gone });
  }
  for (let n = 0; n < deletions.length; n += BATCH) {
    const batch = deletions.slice(n, n + BATCH);
    let kept;
    try { kept = dryRun ? new Map() : deleteOnOrigin(push, batch); } catch (error) { kept = new Map(batch.map((d) => [d.name, firstLine(error)])); }
    for (const { name, what, gone } of batch) {
      if (kept.has(name)) report.left(what, `origin refused: ${kept.get(name)}`);
      else report.removed(what, gone);
    }
  }
}

/**
 * `root`: the project's folder. `cwd`: where the command runs, whose branch is the base. `repo`: `<owner>/<name>` of origin
 * on GitHub, or null with `noRepo`, why. `noPush`: why nothing on origin may be deleted, or null. `gh(args)` returns what
 * gh prints and throws when it fails; `push(args)` runs `git push` with them and returns its `{ stdout, stderr }`, whatever
 * its status. `say(line)` gets the report.
 */
export function cleanup({ root, cwd, dryRun, repo, noRepo = '', noPush = null, gh, push, say }) {
  const count = { removed: 0, left: 0 };
  const report = {
    removed: (what, why) => { count.removed++; say(`${dryRun ? 'would remove' : 'removed'}: ${what}: ${why}`); },
    left: (what, why) => { count.left++; say(`left: ${what}: ${why}`); },
  };
  if (dryRun) say('agent-cleanup (dry run): nothing is removed.');
  let trees;
  try { trees = worktrees(root); } catch (error) { return say(`agent-cleanup: nothing removed, the worktrees could not be listed (${firstLine(error)}).`); }
  const options = { root, cwd, dryRun, trees, repo, noRepo, noPush, gh, push, report };
  for (const [kind, step] of [['folders', folders], ['branches', branches]]) {
    try { step(options); } catch (error) { report.left(`the other ${kind}`, firstLine(error)); }
  }
  say(`agent-cleanup: ${count.removed} ${dryRun ? 'to remove' : 'removed'}, ${count.left} left.`);
}
