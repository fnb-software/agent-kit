// Checks the lead's clean-up (core/cleanup.mjs) on throwaway repositories with a local "origin": what it removes and what
// it leaves, the screenshot refs that have expired, the dry run, and unread lists. A made-up `gh` answers for GitHub; the pushes are real. Then the installed
// .claude/agent-cleanup.mjs, run as a process with the same stand-in, deletes through the GitHub App wrapper.
// Also the screenshot publisher (core/screenshots.mjs and its installed entry), which writes the refs the clean-up removes.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { cleanup, keptUntil, LIMIT } from '../core/cleanup.mjs';
import { publish } from '../core/screenshots.mjs';
import { fixture } from './fixture.mjs';

const WINDOWS = process.platform === 'win32';
const root = mkdtempSync(join(tmpdir(), 'agent-kit-cleanup-'));
let failures = 0;
let checks = 0;
const check = (ok, text) => { checks++; if (!ok) { failures++; console.log(`FAIL ${text}`); } };

const git = (dir, ...args) => {
  const done = spawnSync('git', ['-C', dir, '-c', 'user.name=check', '-c', 'user.email=check@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
  if (done.status !== 0) throw new Error(`git ${args.join(' ')}: ${done.stderr}`);
  return done.stdout.trim();
};
const sha = (dir, ref) => git(dir, 'rev-parse', ref);
const branches = (dir) => git(dir, 'for-each-ref', '--format=%(refname:short)', 'refs/heads').split('\n').sort();

/** A repository with its origin, merged and closed branches and an empty leftover folder; `full`: with every kind of
 * branch and leftover folder. Each git call is a process, so only the checks that need them all build them. */
function scene(name, { project, full = false } = {}) {
  const dir = project ?? join(root, name);
  const origin = join(root, `${name}.git`);
  spawnSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
  spawnSync('git', ['init', '-q', '-b', 'main', dir]);
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'start');
  git(dir, 'remote', 'add', 'origin', origin);
  git(dir, 'push', '-q', 'origin', 'main');
  const at = {};
  // A branch with a commit of its own.
  const branch = (b, { push = false } = {}) => {
    git(dir, 'switch', '-q', '-c', b, 'main');
    git(dir, 'commit', '-q', '--allow-empty', '-m', b);
    if (push) git(dir, 'push', '-q', 'origin', b);
    at[b] = sha(dir, b);
    git(dir, 'switch', '-q', 'main');
  };
  for (const b of ['done', 'closed']) branch(b, { push: true });
  const trees = join(dir, '.claude', 'worktrees');
  mkdirSync(join(trees, 'gone'), { recursive: true });
  const pr = (number, headRefName, headRefOid, isCrossRepository = false) => ({ number, headRefName, headRefOid, isCrossRepository });
  const lists = { repo: { defaultBranchRef: { name: 'main' }, isFork: false }, open: [], merged: [pr(1, 'done', at.done)] };
  if (!full) return { dir, origin, trees, at, lists };
  for (const b of ['moved', 'open', 'under', 'forked', 'unmerged']) branch(b, { push: true });
  branch('worktree-agent-held');
  // Moved on since its merge, here and on origin.
  const merged = at.moved;
  git(dir, 'switch', '-q', 'moved');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'more');
  git(dir, 'push', '-q', 'origin', 'moved');
  git(dir, 'switch', '-q', 'main');
  for (const b of ['worktree-agent-empty', 'worktree-agent-used', 'worktree-agent-live', 'worktree-agent-open', 'unrelated-empty']) git(dir, 'branch', b, 'main');
  // Branches a worktree uses, one of them locked, and an agent whose worktree moved to another branch.
  git(dir, 'worktree', 'add', '-q', join(trees, 'one'), 'worktree-agent-used');
  git(dir, 'worktree', 'add', '-q', '-b', 'in-use', join(trees, 'agent-live'), 'main');
  git(dir, 'worktree', 'lock', join(trees, 'agent-live'));
  branch('merged-in-use', { push: true });
  git(dir, 'worktree', 'add', '-q', join(trees, 'two'), 'merged-in-use');
  // More leftover folders: empty but for folders, and one with a file.
  mkdirSync(join(trees, 'nested', 'deeper'), { recursive: true });
  mkdirSync(join(trees, 'work'));
  writeFileSync(join(trees, 'work', 'note.txt'), 'uncommitted\n');
  lists.open.push({ headRefName: 'open', baseRefName: 'under' }, { headRefName: 'worktree-agent-open', baseRefName: 'main' });
  lists.merged.push(pr(2, 'moved', merged), pr(3, 'open', at.open), pr(4, 'under', at.under), pr(5, 'forked', at.forked, true),
    pr(6, 'merged-in-use', at['merged-in-use']), pr(7, 'main', sha(dir, 'main')));
  return { dir, origin, trees, at, lists };
}

// Also given to the installed script's stand-in below, so it uses nothing from outside itself.
function answer(lists, args) {
  if (args[0] === 'repo') return JSON.stringify(lists.repo);
  if (args[0] === 'api') return args[1].includes('protected=true') ? (lists.guarded ?? []).join('\n') : JSON.stringify(lists.rules?.[decodeURIComponent(args[1].split('/').pop())] ?? []);
  if (args[0] === 'pr' && args[1] === 'view') { if (!lists.prs?.[args[2]]) throw new Error('Could not resolve to a PullRequest'); return JSON.stringify(lists.prs[args[2]]); }
  if (args.includes('--base')) return JSON.stringify((lists.bases ?? []).includes(args[args.indexOf('--base') + 1]) ? [{ number: 1 }] : []);
  return JSON.stringify(lists[args[args.indexOf('--state') + 1]]);
}
const answers = (lists) => (args) => answer(lists, args);
/** `git push` as the clean-up asks for it. */
const pushFrom = (dir) => (args) => spawnSync('git', ['-C', dir, 'push', ...args], { encoding: 'utf8' });
/** Runs the clean-up in a scene; returns what it said. */
function clean({ dir, lists }, options = {}) {
  const said = [];
  cleanup({
    root: dir, cwd: dir, dryRun: false, repo: 'owner/repo', gh: answers(lists),
    push: pushFrom(dir),
    say: (line) => said.push(line), ...options,
  });
  return said.join('\n');
}
const removedLine = (said, what, verb = 'removed') => said.split('\n').some((l) => l.startsWith(`${verb}: ${what}`));

const ALL = ['closed', 'done', 'forked', 'in-use', 'main', 'merged-in-use', 'moved', 'open', 'under', 'unmerged', 'unrelated-empty', 'worktree-agent-empty',
  'worktree-agent-held', 'worktree-agent-live', 'worktree-agent-open', 'worktree-agent-used'];
const ORIGIN = ['closed', 'done', 'forked', 'main', 'merged-in-use', 'moved', 'open', 'under', 'unmerged'];
const without = (list, ...gone) => list.filter((b) => !gone.includes(b));
const SMALL = ['closed', 'done', 'main'];
const same = (dir, list) => JSON.stringify(branches(dir)) === JSON.stringify(list);
const untouched = (s, here = SMALL, there = SMALL) => same(s.dir, here) && same(s.origin, there);

// ---- The dry run lists and changes nothing ------------------------------------------------------------------------
const main = scene('main', { full: true });
check(untouched(main, ALL, ORIGIN), `the scene should hold these branches: ${branches(main.dir)} | ${branches(main.origin)}`);
const dry = clean(main, { dryRun: true, push: () => { throw new Error('a dry run pushed'); } });
check(untouched(main, ALL, ORIGIN) && existsSync(join(main.trees, 'gone')) && existsSync(join(main.trees, 'nested', 'deeper')), `a dry run should change nothing: ${dry}`);
for (const what of ['branch done (', 'branch done on origin', 'branch worktree-agent-empty (', `folder ${join(main.trees, 'gone')}`]) check(removedLine(dry, what, 'would remove'), `a dry run should list: ${what}\n${dry}`);

// ---- The run ------------------------------------------------------------------------------------------------------
const said = clean(main);
check(JSON.stringify(branches(main.dir)) === JSON.stringify(without(ALL, 'done', 'worktree-agent-empty')), `only a merged branch at its merged head and an agent branch with nothing of its own should go: ${branches(main.dir)}\n${said}`);
// The one in use stays on origin too.
check(JSON.stringify(branches(main.origin)) === JSON.stringify(without(ORIGIN, 'done')), `on origin, only the merged branch at its head should go: ${branches(main.origin)}\n${said}`);
check(said.includes(`removed: branch done (${main.at.done.slice(0, 12)}): merged pull request #1`), `it should say the commit and why: ${said}`);
for (const [what, why] of [['branch moved (', 'not at the head merged by pull request #2'], ['branch moved on origin', 'not at the head'], ['branch closed (', 'no merged pull request'],
  ['branch open (', 'open pull request'], ['branch under on origin', 'open pull request'], ['branch forked on origin', 'no merged pull request'], ['branch forked (', 'no merged pull request'],
  ['branch in-use (', 'locked worktree'], ['branch worktree-agent-used (', 'checked out'], ['branch worktree-agent-live (', 'the branch of the locked worktree'], ['branch worktree-agent-open (', 'open pull request'],
  ['branch worktree-agent-held (', 'commits missing from main'], ['branch unrelated-empty (', 'no merged pull request'], ['branch merged-in-use (', 'checked out'], ['branch merged-in-use on origin', 'checked out']]) {
  check(said.split('\n').some((l) => l.startsWith(`left: ${what}`) && l.includes(why)), `${what} should be left, as ${why}: ${said}`);
}
check(!/branch main\b/.test(said), `the base branch should not even be listed: ${said}`);
for (const folder of ['gone', 'nested']) check(!existsSync(join(main.trees, folder)) && removedLine(said, `folder ${join(main.trees, folder)}`), `the empty folder ${folder} should go: ${said}`);
check(existsSync(join(main.trees, 'work', 'note.txt')) && said.includes('it is not empty'), `a folder with a file should stay: ${said}`);
for (const folder of ['one', 'agent-live', 'two']) check(existsSync(join(main.trees, folder, '.git')), `the registered worktree ${folder} should stay: ${said}`);
check(clean(main).includes('0 removed'), 'a second run should find nothing more');

// ---- Folders with links --------------------------------------------------------------------------------------------
// Only the folders matter: a repository without a commit will do, and GitHub is not asked.
const linked = join(root, 'linked');
spawnSync('git', ['init', '-q', linked]);
const leftover = (...parts) => join(linked, '.claude', 'worktrees', ...parts);
const link = (at, target) => { mkdirSync(dirname(at), { recursive: true }); symlinkSync(target, at, WINDOWS ? 'junction' : 'dir'); return at; };
/** existsSync follows a link and is false for a dangling one; lstat does not. */
const present = (path) => { try { lstatSync(path); return true; } catch { return false; } };
const tidy = (dryRun) => {
  const lines = [];
  cleanup({ root: linked, cwd: linked, dryRun, repo: null, noRepo: 'not asked', say: (line) => lines.push(line) });
  return lines.join('\n');
};
const elsewhereKept = join(root, 'kept-elsewhere');
mkdirSync(elsewhereKept);
writeFileSync(join(elsewhereKept, 'keep.txt'), 'keep\n');
mkdirSync(leftover('dangling', 'empty', 'deeper'), { recursive: true });
mkdirSync(leftover('live', 'packages'), { recursive: true });
const links = {
  dangling: link(leftover('dangling', 'node_modules', 'ws'), leftover('dangling', 'packages', 'ws')),
  live: link(leftover('live', 'node_modules', 'ws'), leftover('live', 'packages')),
  outside: link(leftover('outside', 'node_modules', 'ws'), join(root, 'never-made')),
  beside: link(leftover('beside', 'node_modules', 'ws'), leftover('beside', 'packages', 'ws')),
  through: link(leftover('through', 'node_modules', 'ws'), leftover('through', 'out', 'missing')),
  out: link(leftover('through', 'out'), elsewhereKept),
  swapped: link(leftover('swapped', 'node_modules', 'swapped-ws'), leftover('swapped', 'missing')),
  // Each target goes through the other link: it cannot be told whether it is there.
  loop: link(leftover('loop', 'a'), leftover('loop', 'b', 'x')),
  back: link(leftover('loop', 'b'), leftover('loop', 'a', 'x')),
  // Removed in this order: `stale` gets its target once `first` is on its way out.
  first: link(leftover('stale', 'a-ws'), leftover('stale', 'missing-a')),
  stale: link(leftover('stale', 'b-ws'), leftover('stale', 'missing-b')),
};
writeFileSync(leftover('beside', 'note.txt'), 'keep me\n');
const allLinks = () => Object.values(links).every(present);
const goes = 'only folders and dangling links into itself, and git does not register it';

const linkDry = tidy(true);
check(allLinks() && existsSync(leftover('dangling', 'empty', 'deeper')), `a dry run should remove no link and no folder: ${linkDry}`);
if (WINDOWS) {
  check(linkDry.includes(`would remove: folder ${leftover('dangling')}: ${goes}`), `a dry run should list a folder with a dangling link into itself: ${linkDry}`);
  // A file takes a link's place just before its removal: rmdir must refuse it. And a link's target appears after the
  // folder was inspected: the link is judged again, and stays.
  const rmdir = fs.rmdirSync;
  let swaps = 0;
  fs.rmdirSync = (path, ...rest) => {
    if (path === links.swapped && !swaps++) { rmdir(path); writeFileSync(path, 'a file\n'); }
    if (path === links.first) mkdirSync(leftover('stale', 'missing-b'));
    return rmdir(path, ...rest);
  };
  syncBuiltinESMExports();
  let linkSaid;
  try { linkSaid = tidy(false); } finally { fs.rmdirSync = rmdir; syncBuiltinESMExports(); }
  check(!present(leftover('dangling')) && linkSaid.includes(`removed: folder ${leftover('dangling')}: ${goes}`), `a dangling link into the folder should go, and the folder: ${linkSaid}`);
  for (const [name, why] of [['live', 'has a target that exists'], ['outside', 'has its target outside']]) {
    check(present(links[name]) && linkSaid.includes(`link ${links[name]} ${why}`), `the folder ${name} should stay, with why: ${linkSaid}`);
  }
  check(present(links.beside) && existsSync(leftover('beside', 'note.txt')) && linkSaid.includes(`left: folder ${leftover('beside')}`), `a file beside a link should keep both: ${linkSaid}`);
  check(present(links.through) && present(links.out) && existsSync(join(elsewhereKept, 'keep.txt')) && linkSaid.includes(`link ${links.out} has its target outside`),
    `a target reached through a link leading out should keep the folder: ${linkSaid}`);
  check(swaps === 1 && existsSync(links.swapped) && lstatSync(links.swapped).isFile() && linkSaid.includes(`left: folder ${leftover('swapped')}: it could not be removed`),
    `a file in a link's place should not be deleted: ${linkSaid}`);
  check(present(links.loop) && present(links.back) && linkSaid.includes(`link ${links.loop} has a target that cannot be determined`),
    `a target that cannot be determined should keep the folder, with why: ${linkSaid}`);
  check(!present(links.first) && present(links.stale) && linkSaid.includes(`left: folder ${leftover('stale')}: it could not be removed`),
    `a link whose target appeared after the inspection should stay: ${linkSaid}`);
} else {
  const linkSaid = tidy(false);
  check(allLinks() && linkSaid.includes(`link ${links.dangling} is only removed on Windows`), `outside Windows a folder with a link should stay, with why: ${linkSaid}`);
}

// ---- What is not read is not deleted ------------------------------------------------------------------------------
const unread = scene('unread');
for (const [why, gh] of [
  ['gh fails', () => { throw new Error('no network'); }],
  ['gh answers no JSON', () => 'oops'],
  ['the open list fails', (args) => { if (args.includes('open')) throw new Error('boom'); return answers(unread.lists)(args); }],
  ['the merged list is not a list', (args) => (args.includes('merged') ? '{}' : answers(unread.lists)(args))],
  ['a list entry lacks a field', (args) => (args.includes('merged') ? '[{"number":1,"headRefName":"done"}]' : answers(unread.lists)(args))],
  ['too many open pull requests', (args) => (args.includes('open') ? JSON.stringify(Array(LIMIT).fill({ headRefName: 'x', baseRefName: 'main' })) : answers(unread.lists)(args))],
]) {
  const got = clean(unread, { gh });
  check(untouched(unread) && got.includes('left: every branch: GitHub could not be read'), `${why}: no branch should be deleted: ${got}`);
}
check(!existsSync(join(unread.trees, 'gone')), 'folders need no GitHub');
check(clean(unread, { repo: null, noRepo: 'no GitHub origin' }).includes('left: every branch: no GitHub origin') && untouched(unread), 'without a GitHub origin no branch should be deleted');
// Nothing on origin: a push address elsewhere, a fork, a listing that fails. The same scene: none deletes there.
for (const [why, options, expected] of [
  ['another push address', { noPush: 'origin does not push to the repository it fetches from' }, 'does not push'],
  ['a fork', { gh: answers({ ...unread.lists, repo: { defaultBranchRef: { name: 'main' }, isFork: true } }) }, 'origin is a fork'],
]) {
  const got = clean(unread, options);
  check(same(unread.origin, SMALL) && got.includes(expected) && !branches(unread.dir).includes('done'), `${why}: only local branches should go: ${got}`);
}
git(unread.dir, 'remote', 'set-url', 'origin', join(root, 'absent.git'));
check(clean(unread).includes('left: every branch on origin: origin could not be listed'), 'an unlistable origin should be left alone');
// A link under .claude/worktrees/ is not followed.
mkdirSync(join(root, 'elsewhere', 'empty'), { recursive: true });
symlinkSync(join(root, 'elsewhere'), join(unread.trees, 'link'), WINDOWS ? 'junction' : 'dir');
const followed = clean(unread);
check(existsSync(join(root, 'elsewhere', 'empty')) && followed.includes('a link'), `a link should be left, and what it leads to: ${followed}`);
// A folder that cannot be removed is said, and tried again. Windows: it is another process's folder; elsewhere: its parent is read-only.
if (WINDOWS || process.getuid?.() !== 0) {
  const gone = join(unread.trees, 'gone');
  mkdirSync(gone);
  let release = () => chmodSync(unread.trees, 0o755);
  if (WINDOWS) {
    const holder = spawn(process.execPath, ['-e', 'process.stdout.write("x"); setInterval(() => {}, 1000)'], { cwd: gone, stdio: ['ignore', 'pipe', 'ignore'] });
    await new Promise((ready) => holder.stdout.once('data', ready));
    release = () => new Promise((ended) => { holder.once('exit', ended); holder.kill(); });
  } else chmodSync(unread.trees, 0o555);
  const stuck = clean(unread);
  check(existsSync(gone) && stuck.includes('tried again at a later session start') && stuck.includes('every branch on origin'), `a busy folder should be left, and the rest gone through: ${stuck}`);
  await release();
  clean(unread);
  check(!existsSync(gone), 'the next run should remove it');
}

// ---- The base, a rebase, and a branch that moved ------------------------------------------------------------------
const other = scene('other');
git(other.dir, 'switch', '-q', 'done');
const onDone = clean(other);
check(untouched(other), `the current branch should stay, here and on origin: ${onDone}`);
git(other.dir, 'switch', '-q', '--detach', 'main');
git(other.dir, 'branch', 'worktree-agent-late', 'main');
check(clean(other, { dryRun: true }).includes('no base branch to compare with'), 'with a detached HEAD no agent branch should go');
git(other.dir, 'switch', '-q', 'main');
git(other.dir, 'branch', '-q', '-D', 'worktree-agent-late');
// A rebase in progress keeps its branch.
spawnSync('git', ['-C', other.dir, 'rebase', '-q', '-x', 'exit 1', 'main', 'done'], { env: { ...process.env, GIT_COMMITTER_NAME: 'check', GIT_COMMITTER_EMAIL: 'check@example.com' } });
const during = clean(other);
check(branches(other.dir).includes('done') && branches(other.origin).includes('done') && during.includes('being rebased'), `a branch being rebased should stay: ${during}`);
git(other.dir, 'rebase', '--abort');
git(other.dir, 'switch', '-q', 'main');
// origin moved the branch after it was listed: the lease refuses the deletion.
// The other branch of the same push goes all the same.
git(other.dir, 'push', '-q', 'origin', 'closed:refs/heads/also');
other.lists.merged.push({ number: 9, headRefName: 'also', headRefOid: other.at.closed, isCrossRepository: false });
const refused = clean(other, {
  push: (args) => {
    git(other.origin, 'update-ref', 'refs/heads/done', other.at.closed);
    return pushFrom(other.dir)(args);
  },
});
check(branches(other.origin).includes('done') && /left: branch done on origin .*origin refused: .*stale info/.test(refused), `a branch that moved on origin should stay, with the reason: ${refused}`);
check(!branches(other.origin).includes('also') && refused.includes('removed: branch also on origin'), `the rest of the push should go through: ${refused}`);

// ---- A merged branch that may be long-lived -----------------------------------------------------------------------
const long = scene('long');
const kept = (lists, gh) => clean(long, { gh: gh ?? answers({ ...long.lists, ...lists }) });
const failing = (part) => (args) => { if (args.join(' ').includes(part)) throw new Error('boom'); return answers(long.lists)(args); };
for (const [why, got, expected] of [
  ['protected', kept({ guarded: ['done'] }), 'GitHub protects it'],
  ['under rules', kept({ rules: { done: [{ type: 'deletion' }] } }), 'GitHub has rules on it'],
  ['once a base', kept({ bases: ['done'] }), 'has been the base of a pull request'],
  ['merged twice', kept({ merged: [...long.lists.merged, { ...long.lists.merged[0], number: 8, headRefOid: long.at.closed }] }), 'more than one pull request was merged'],
  ['its bases unread', kept({}, failing('--base')), 'could not be told'],
  ['its rules unread', kept({}, failing('rules/branches')), 'could not be told'],
  ['the protected list unread', kept({}, failing('protected=true')), 'GitHub could not be read'],
]) {
  check(untouched(long) && got.includes(expected), `${why}: the branch should stay, here and on origin: ${got}`);
}
// A repository whose plan has no rulesets has none.
clean(long, { gh: (args) => { if (args.join(' ').includes('rules/branches')) throw new Error('Upgrade to GitHub Pro or make this repository public (HTTP 403)'); return answers(long.lists)(args); } });
check(!branches(long.dir).includes('done') && !branches(long.origin).includes('done'), 'without rulesets in the plan, the merged branch should go');
// A push that fails as a whole says why, past the address git prints first.
const hooked = scene('hooked');
const whole = clean(hooked, { push: () => ({ stdout: '', stderr: 'To https://github.com/owner/repo.git\nerror: failed to push some refs\n' }) });
check(whole.includes('origin refused: error: failed to push some refs'), `a failed push should give its reason: ${whole}`);

// ---- Screenshot refs ----------------------------------------------------------------------------------------------
for (const [closed, until] of [
  ['2026-01-15T10:00:00Z', '2026-04-15T10:00:00.000Z'],
  ['2025-11-30T10:00:00Z', '2026-02-28T10:00:00.000Z'],
  ['2027-11-30T23:59:59Z', '2028-02-29T23:59:59.000Z'],
  ['2026-01-31T00:00:00Z', '2026-04-30T00:00:00.000Z'],
  ['2026-10-31T00:00:00Z', '2027-01-31T00:00:00.000Z'],
  ['2026-02-28T00:00:00Z', '2026-05-28T00:00:00.000Z'],
]) check(keptUntil(closed).toISOString() === until, `closed ${closed}, a ref should be kept until ${until}: ${keptUntil(closed).toISOString()}`);

// The scene of the failed push: nothing went from it.
const shots = hooked;
const tip = shots.at.done;
const shot = (name) => git(shots.dir, 'push', '-q', 'origin', `${tip}:refs/screenshots/${name}`);
const refsOn = (dir) => git(dir, 'for-each-ref', '--format=%(refname)', 'refs/screenshots').split('\n').filter(Boolean).map((r) => r.slice('refs/screenshots/'.length)).sort();
const view = (number, state, closedAt) => ({ number, state, closedAt });
const now = new Date('2026-05-15T10:00:00Z');
shots.lists.prs = {
  1: view(1, 'MERGED', '2026-01-01T00:00:00Z'), // long past
  2: view(2, 'CLOSED', '2026-02-15T10:00:00Z'), // exactly at the threshold
  3: view(3, 'MERGED', '2026-02-15T10:00:01Z'), // a second short of it
  4: view(4, 'OPEN', '2026-01-01T00:00:00Z'), // reopened
  6: view(6, 'MERGED', null),
  7: view(70, 'MERGED', '2026-01-01T00:00:00Z'),
  8: view(8, 'MERGED', '1'),
};
const names = ['pr-1', 'pr-2', 'pr-3', 'pr-4', 'pr-5', 'pr-6', 'pr-7', 'pr-8', 'pr-01', 'notes', 'pr-9/x'];
// With them, a branch whose name only ends like a screenshot ref.
git(shots.dir, 'push', '-q', 'origin', ...names.map((n) => `${tip}:refs/screenshots/${n}`), `${tip}:refs/heads/refs/screenshots/odd`);
const all = [...names].sort();
const gone = ['pr-1', 'pr-2'];
// The branches cannot be read, which also spares the checks below their processes: the screenshot refs are handled all the same.
const unlisted = (lists = shots.lists) => (args) => { if (args.includes('--state')) throw new Error('boom'); return answers(lists)(args); };
const drySaid = clean(shots, { now, gh: unlisted(), dryRun: true, push: () => { throw new Error('a dry run pushed'); } });
check(same(shots.origin, ['closed', 'done', 'main', 'refs/screenshots/odd']) && JSON.stringify(refsOn(shots.origin)) === JSON.stringify(all), `a dry run should delete no screenshot ref: ${drySaid}`);
for (const name of gone) check(removedLine(drySaid, `screenshot ref refs/screenshots/${name} on origin`, 'would remove'), `a dry run should list ${name}: ${drySaid}`);
for (const [why, options, expected] of [
  ['another push address', { noPush: 'origin does not push to the repository it fetches from' }, 'does not push'],
  ['a fork', { gh: unlisted({ ...shots.lists, repo: { defaultBranchRef: { name: 'main' }, isFork: true } }) }, 'origin is a fork'],
  ['no GitHub origin', { repo: null, noRepo: 'no GitHub origin' }, 'no GitHub origin'],
  ['the repository unread', { gh: () => { throw new Error('no network'); } }, 'no network'],
]) {
  const got = clean(shots, { now, gh: unlisted(), ...options });
  check(JSON.stringify(refsOn(shots.origin)) === JSON.stringify(all) && got.includes(expected), `${why}: no screenshot ref should go: ${got}`);
}
const shotSaid = clean(shots, { now, gh: unlisted() });
check(JSON.stringify(refsOn(shots.origin)) === JSON.stringify(all.filter((n) => !gone.includes(n))), `only an expired ref should go: ${refsOn(shots.origin)}\n${shotSaid}`);
check(shotSaid.includes(`removed: screenshot ref refs/screenshots/pr-1 on origin (${tip.slice(0, 12)}): pull request #1 was merged on 2026-01-01: images embedded from it in that pull request's comments no longer display`), `it should say what no longer displays: ${shotSaid}`);
for (const [name, why] of [['pr-3', 'kept until 2026-05-15T10:00:01'], ['pr-4', 'is open'], ['pr-5', 'could not be read (Could not resolve'], ['pr-6', 'could not be read'],
  ['pr-7', 'could not be read'], ['pr-8', 'could not be read'], ['pr-01', 'its name is not'], ['notes', 'its name is not'], ['pr-9/x', 'its name is not']]) {
  check(shotSaid.split('\n').some((l) => l.startsWith(`left: screenshot ref refs/screenshots/${name} on origin`) && l.includes(why)), `${name} should be left, as ${why}: ${shotSaid}`);
}
// A ref that moved since it was checked stays, and a failed push of refs does not stop the branches.
shot('pr-1');
const movedSaid = clean(shots, { now, gh: unlisted(), push: (args) => { if (args.join(' ').includes('refs/screenshots/')) git(shots.origin, 'update-ref', 'refs/screenshots/pr-1', shots.at.closed); return pushFrom(shots.dir)(args); } });
check(refsOn(shots.origin).includes('pr-1') && /left: screenshot ref refs\/screenshots\/pr-1 on origin .*origin refused: .*stale info/.test(movedSaid), `a moved ref should stay, with the reason: ${movedSaid}`);
git(shots.dir, 'push', '-q', 'origin', 'closed:refs/heads/also');
shots.lists.merged.push({ number: 9, headRefName: 'also', headRefOid: shots.at.closed, isCrossRepository: false });
const threw = clean(shots, { now, push: (args) => { if (args.join(' ').includes('refs/screenshots/pr-1:')) throw new Error('boom'); return pushFrom(shots.dir)(args); } });
check(refsOn(shots.origin).includes('pr-1') && threw.includes('origin refused: boom') && !branches(shots.origin).includes('also'), `a failed push of refs should not stop the branches: ${threw}`);
check(!shotSaid.includes('screenshots/odd on origin') && !drySaid.includes('screenshot ref refs/heads'), `a branch is no screenshot ref: ${shotSaid}`);
// Without such a ref, GitHub is asked nothing for them.
const asked = [];
clean(long, { gh: (args) => { asked.push(args.join(' ')); return answers(long.lists)(args); } });
check(asked.filter((a) => a.startsWith('repo view')).length === 1 && !asked.some((a) => a.startsWith('pr view')), `with no screenshot ref GitHub should not be asked about any: ${asked}`);

// ---- The installed script -----------------------------------------------------------------------------------------
const project = fixture();
writeFileSync(join(project, '.claude', 'agent-kit.json'), '{ "githubApp": null, "leadOnlyScripts": [] }\n');
const installed = scene('installed', { project });
const script = join(project, '.claude', 'agent-cleanup.mjs');
git(project, 'push', '-q', 'origin', `${installed.at.done}:refs/screenshots/pr-1`);
installed.lists.prs = { 1: { number: 1, state: 'MERGED', closedAt: '2020-01-01T00:00:00Z' } };
const lists = join(root, 'lists.json');
writeFileSync(lists, JSON.stringify(installed.lists));
// In node only: `gh` is answered from the file, and origin's address reads as a GitHub one, while git itself pushes to the local one.
writeFileSync(join(root, 'fake.cjs'), `${answer}
const childProcess = require('node:child_process');
const real = childProcess.spawnSync;
childProcess.spawnSync = (program, args, options) => {
  if (program === 'gh') return { status: 0, stdout: answer(JSON.parse(require('node:fs').readFileSync(process.env.LISTS, 'utf8')), args), stderr: '' };
  if (program === 'git' && args.includes('get-url')) return { status: 0, stdout: 'https://github.com/owner/repo.git\\n', stderr: '' };
  return real(program, args, options);
};
require('node:module').syncBuiltinESMExports();`);
const run = (args, cwd = project, fake = true, entry = script) => spawnSync(process.execPath, [entry, ...args], { cwd, encoding: 'utf8',
  env: { ...process.env, ...(fake && { NODE_OPTIONS: `--require "${join(root, 'fake.cjs').replaceAll('\\', '/')}"`, LISTS: lists }) } });
const elsewhere = run([], root);
check(elsewhere.status === 0 && elsewhere.stdout.includes('nothing more is removed') && existsSync(join(installed.trees, 'gone')), `from another folder it should do nothing: ${elsewhere.stdout}${elsewhere.stderr}`);
for (const args of [['--dry'], ['--', '--dry-run'], ['--dry-run', 'x']]) {
  check(run(args).status === 1 && existsSync(join(installed.trees, 'gone')), `an unknown argument should remove nothing: ${args}`);
}
const local = run(['--dry-run'], project, false);
check(local.status === 0 && local.stdout.includes('origin is not a GitHub repository') && existsSync(join(installed.trees, 'gone')), `with a local origin it should leave branches: ${local.stdout}${local.stderr}`);
const real = run([]);
check(real.status === 0 && !branches(installed.origin).includes('done') && !branches(project).includes('done') && real.stdout.includes("user's own account"),
  `the installed script should delete through the wrapper, which says whom it acted as: ${real.stdout}${real.stderr}`);
check(!refsOn(installed.origin).length && real.stdout.includes('no longer display'), `it should delete an expired screenshot ref through the wrapper: ${real.stdout}${real.stderr}`);
check(!existsSync(join(installed.trees, 'gone')) && branches(installed.origin).includes('closed'), `and nothing more: ${real.stdout}`);

// ---- The screenshot publisher -------------------------------------------------------------------------------------
const pub = scene('publish');
const put = (path, bytes) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, bytes); return path; };
const magic = (hex) => Buffer.concat([Buffer.from(hex, 'hex'), Buffer.from('body')]);
const PNG = magic('89504e470d0a1a0a');
const GOOD = { 'shots/a.png': PNG, 'shots/b.JPG': magic('ffd8ffe0'), 'shots/c.jpeg': magic('ffd8ffe1'), 'shots/d.gif': Buffer.from('GIF89a-body'), 'shots/e.webp': Buffer.from('RIFF0000WEBPbody') };
const BAD = { 'x.svg': Buffer.from('<svg/>'), 'text.png': Buffer.from('plain text'), 'named.gif': PNG, 'noext': PNG, 'a b.png': PNG, '.hidden.png': PNG, 'a(1).png': PNG,
  'big.png': Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]), 'other/A.png': PNG };
for (const [name, bytes] of Object.entries({ ...GOOD, ...BAD, 'more/f.png': PNG, 'more/g.png': PNG, 'again/A.PNG': PNG })) put(join(pub.dir, name), bytes);
const outside = put(join(root, 'outside-images', 'out.png'), PNG);
symlinkSync(dirname(outside), join(pub.dir, 'linked-out'), WINDOWS ? 'junction' : 'dir');
symlinkSync(join(pub.dir, 'shots'), join(pub.dir, 'linked-in'), WINDOWS ? 'junction' : 'dir');
// A file link takes a privilege on Windows.
let fileLink = true;
try { symlinkSync(join(pub.dir, 'shots', 'a.png'), join(pub.dir, 'link.png')); } catch { fileLink = false; }
git(pub.dir, 'add', 'shots/a.png');
pub.lists.prs = { 7: { number: 7, state: 'OPEN' }, 8: { number: 8, state: 'MERGED' }, 9: { number: 10, state: 'OPEN' }, 11: { number: 11, state: 'CLOSED' } };
const commitIn = (dir) => (words) => ({ status: 0, stdout: git(dir, 'commit-tree', ...words), stderr: '' });
const post = (args, options = {}) => publish({ root: pub.dir, cwd: pub.dir, args, repo: 'owner/repo', gh: answers(pub.lists), commit: commitIn(pub.dir), push: pushFrom(pub.dir), ...options });
const denial = (args, options) => { try { post(args, options); return null; } catch (error) { return error.message; } };
const onRef = (ref = 'refs/screenshots/pr-7') => { try { return git(pub.origin, 'rev-parse', '--verify', '--quiet', ref); } catch { return null; } };
const here = () => [git(pub.dir, 'status', '--porcelain'), git(pub.dir, 'for-each-ref'), git(pub.dir, 'rev-parse', 'HEAD'), git(pub.dir, 'symbolic-ref', 'HEAD'), git(pub.dir, 'ls-files', '--stage')].join('\n');
const index = () => fs.readFileSync(join(pub.dir, '.git', 'index'));
const before = here();
const indexBefore = index();

for (const [why, args, expected, options] of [
  ...['0', '07', '7x', '-7', '7.0', '', 'refs/heads/main', '99999999999999999999'].map((n) => [`the number ${n}`, [n, 'shots/a.png'], 'usage:']),
  ['no image', ['7'], 'usage:'],
  ['a merged pull request', ['8', 'shots/a.png'], 'not an open pull request'], ['a closed one', ['11', 'shots/a.png'], 'not an open pull request'],
  ['another number in the answer', ['9', 'shots/a.png'], 'not an open pull request'], ['an unknown one', ['12', 'shots/a.png'], 'Could not resolve'],
  ['a fork', ['7', 'shots/a.png'], 'fork', { gh: answers({ ...pub.lists, repo: { isFork: true } }) }],
  ['no GitHub origin', ['7', 'shots/a.png'], 'not GitHub', { repo: null, noRepo: 'not GitHub' }],
  ['another push address', ['7', 'shots/a.png'], 'elsewhere', { noPush: 'pushes elsewhere' }],
  ['SVG', ['7', 'x.svg'], 'not a PNG'], ['text named as an image', ['7', 'text.png'], 'not a PNG'], ['a wrong extension', ['7', 'named.gif'], 'extension .png'],
  ['no extension', ['7', 'noext'], 'extension .png'], ['a space', ['7', 'a b.png'], 'a name may hold'], ['a leading dot', ['7', '.hidden.png'], 'a name may hold'],
  ['a parenthesis', ['7', 'a(1).png'], 'a name may hold'], ['over 5 MiB', ['7', 'big.png'], 'over 5 MiB'], ['a folder', ['7', 'shots'], 'not a regular file'],
  ['a missing file', ['7', 'absent.png'], 'ENOENT'], ['outside every worktree', ['7', outside], 'not inside a worktree'],
  ['a linked folder leading out', ['7', 'linked-out/out.png'], 'is a link'], ['a linked folder staying in', ['7', 'linked-in/a.png'], 'is a link'],
  ...(fileLink ? [['a linked file', ['7', 'link.png'], 'is a link']] : []),
  ['one name twice', ['7', 'shots/a.png', 'other/A.png'], 'two images are named'],
  ['one bad image among good ones', ['7', 'shots/a.png', 'text.png'], 'not a PNG'],
]) {
  const said = denial(args, options);
  check(said?.includes(expected) && !onRef(), `${why} should be refused, with nothing pushed: ${said}`);
}

const first = post(['7', ...Object.keys(GOOD)]);
const one = onRef();
const url = (commit, name) => `![${name}](https://github.com/owner/repo/blob/${commit}/${name}?raw=true)`;
const published = Object.keys(GOOD).map((n) => n.slice('shots/'.length));
check(JSON.stringify(first) === JSON.stringify(published.map((n) => url(one, n))), `the Markdown of each image: ${first}`);
check(git(pub.origin, 'ls-tree', '--name-only', one) === published.join('\n') && git(pub.origin, 'cat-file', 'blob', `${one}:a.png`) === PNG.toString().trim()
  && git(pub.origin, 'rev-list', '--count', one) === '1', 'the first publication should hold the images alone');
for (const [why, args] of [['the same name', ['7', 'shots/a.png']], ['a name differing in case', ['7', 'more/f.png', 'again/A.PNG']]]) {
  const said = denial(args);
  check(said?.includes('already has an image named') && onRef() === one, `${why} as one on the ref should be refused: ${said}`);
}
const second = post(['7', 'more/f.png']);
const two = onRef();
check(second[0] === url(two, 'f.png') && git(pub.origin, 'rev-parse', `${two}^`) === one && git(pub.origin, 'ls-tree', '--name-only', two) === [...published, 'f.png'].join('\n'),
  `a second publication should add a commit on the first and keep its images: ${second}`);
check(here() === before && index().equals(indexBefore), `the working tree, index, refs and HEAD should be unchanged: ${here()}`);

// The ref moves, appears or goes between the reading and the push.
const stray = pub.at.done;
const moving = (ref, target) => (words) => { git(pub.origin, ...(target ? ['update-ref', ref, target] : ['update-ref', '-d', ref])); return pushFrom(pub.dir)(words); };
git(pub.dir, 'push', '-q', 'origin', `${two}:refs/heads/keep`);
for (const [why, number, target] of [['moved', 7, stray], ['appeared', 13, stray], ['gone', 7, null]]) {
  const ref = `refs/screenshots/pr-${number}`;
  pub.lists.prs[number] = { number, state: 'OPEN' };
  if (why === 'gone') git(pub.origin, 'update-ref', ref, two);
  const said = denial([String(number), 'more/g.png'], { push: moving(ref, target) });
  check(said?.includes('origin refused the push') && said.includes('stale info') && onRef(ref) === target, `a ref that ${why} meanwhile should fail clearly and stay: ${said}`);
}

// A push whose result is unknown: it went through, but nothing says so.
pub.lists.prs[14] = { number: 14, state: 'OPEN' };
for (const [why, stdout] of [['a timeout', ''], ['no report from origin', '!\tx:refs/screenshots/pr-14\t[remote failure] (remote failed to report status)\n']]) {
  git(pub.origin, 'update-ref', '-d', 'refs/screenshots/pr-14');
  let thrown;
  try { post(['14', 'shots/a.png'], { push: (words) => { pushFrom(pub.dir)(words); return { status: null, stdout, stderr: 'spawnSync node ETIMEDOUT' }; } }); } catch (error) { thrown = error; }
  const sent = onRef('refs/screenshots/pr-14');
  check(thrown?.unknown && sent && thrown.message.includes('is unknown') && !thrown.message.includes('refused') && thrown.message.includes(`shows ${sent}`) && thrown.message.includes(url(sent, 'a.png')),
    `after ${why} the result should be said unknown, and how to tell: ${thrown?.message}`);
}

// A project in a folder of its repository keeps the ref's images, and sees their names.
pub.lists.prs[15] = { number: 15, state: 'OPEN' };
const inSub = { root: join(pub.dir, 'more') };
post(['15', 'shots/a.png'], inSub);
post(['15', 'more/f.png'], inSub);
const again = denial(['15', 'shots/a.png'], inSub);
check(again?.includes('already has an image named') && git(pub.origin, 'ls-tree', '--name-only', 'refs/screenshots/pr-15') === 'a.png\nf.png',
  `a project in a subfolder should keep the earlier images and refuse their names: ${again}`);

// The installed script, run like the clean-up's above: origin reads as GitHub's, and it commits and pushes through the wrapper.
installed.lists.prs[5] = { number: 5, state: 'OPEN' };
writeFileSync(lists, JSON.stringify(installed.lists));
put(join(project, 'shots', 'a.png'), PNG);
Object.assign(process.env, { GIT_AUTHOR_NAME: 'check', GIT_AUTHOR_EMAIL: 'check@example.com', GIT_COMMITTER_NAME: 'check', GIT_COMMITTER_EMAIL: 'check@example.com' });
const publisher = join(project, '.claude', 'agent-screenshots.mjs');
const posted = run(['5', 'shots/a.png'], project, true, publisher);
const done5 = (() => { try { return sha(installed.origin, 'refs/screenshots/pr-5'); } catch { return null; } })();
check(posted.status === 0 && posted.stdout === `${url(done5, 'a.png')}\n` && posted.stderr.includes("user's own account"),
  `the installed script should publish through the wrapper and print the Markdown alone: ${posted.stdout}${posted.stderr}`);
const away = run(['5', join(project, 'shots', 'a.png')], root, true, publisher);
check(away.status === 1 && away.stderr.includes('Nothing was published') && sha(installed.origin, 'refs/screenshots/pr-5') === done5, `from another folder it should publish nothing: ${away.stderr}`);

rmSync(root, { recursive: true, force: true, maxRetries: 5 });
rmSync(project, { recursive: true, force: true, maxRetries: 5 });
console.log(failures ? `${failures} failure(s)` : `Clean-up: ${checks} checks passed.`);
process.exit(failures ? 1 : 0);
