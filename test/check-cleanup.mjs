// Checks the lead's clean-up (core/cleanup.mjs) on throwaway repositories with a local "origin": what it removes and what
// it leaves, the dry run, and unread lists. A made-up `gh` answers for GitHub; the pushes are real. Then the installed
// .claude/agent-cleanup.mjs, run as a process with the same stand-in, deletes through the GitHub App wrapper.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { cleanup, LIMIT } from '../core/cleanup.mjs';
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
/** existsSync follows a link and is false for a dangling one; lstat does not. */
const present = (path) => { try { lstatSync(path); return true; } catch { return false; } };

/** Replace a candidate immediately before its atomic quarantine rename, deterministically. */
function withRenameRace(match, replace, action) {
  const original = fs.renameSync;
  let destination = null;
  fs.renameSync = (from, to, ...args) => {
    if (match(from)) {
      destination = to;
      replace(from);
    }
    return original(from, to, ...args);
  };
  syncBuiltinESMExports();
  try {
    const said = action();
    return { said, destination };
  } finally {
    fs.renameSync = original;
    syncBuiltinESMExports();
  }
}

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

// ---- Folders with links -------------------------------------------------------------------------------------------
const linkScene = scene('links');
const makeLinkAt = (path, target) => {
  mkdirSync(dirname(path), { recursive: true });
  // A Windows junction takes an absolute target; a POSIX link also checks relative-target resolution.
  symlinkSync(WINDOWS ? target : relative(dirname(path), target), path, WINDOWS ? 'junction' : 'dir');
  return path;
};
const makeLink = (folder, target, name = 'workspace') => makeLinkAt(join(linkScene.trees, folder, 'node_modules', name), target);
const removable = join(linkScene.trees, 'removable');
const removableLink = makeLink('removable', join(removable, 'workspaces', 'missing'));
mkdirSync(join(removable, 'empty', 'deeper'), { recursive: true });
const outsideMissing = join(root, 'outside-missing');
const unsafe = join(linkScene.trees, 'unsafe');
const safeButKept = makeLink('unsafe', join(unsafe, 'missing'));
const outsideLink = makeLink('unsafe', outsideMissing, 'outside');
const existing = join(linkScene.trees, 'existing');
const existingTarget = join(existing, 'target');
mkdirSync(existingTarget, { recursive: true });
const existingLink = makeLink('existing', existingTarget);
const through = join(linkScene.trees, 'through-link');
const outsideDirectory = join(root, 'outside-directory');
mkdirSync(outsideDirectory, { recursive: true });
writeFileSync(join(outsideDirectory, 'keep.txt'), 'keep\n');
const ancestor = makeLinkAt(join(through, 'path-link'), outsideDirectory);
const throughLink = makeLink('through-link', join(through, 'path-link', 'missing'));
const topLink = makeLinkAt(join(linkScene.trees, 'top-link'), join(linkScene.trees, 'missing-top-target'));

const linkDry = clean(linkScene, { dryRun: true, push: () => { throw new Error('a dry run pushed'); } });
check(removedLine(linkDry, `folder ${removable}`, 'would remove') && present(removableLink) && present(safeButKept) && present(outsideLink)
  && present(existingLink) && present(throughLink) && present(topLink), `a dry run should list the removable folder and change no link: ${linkDry}`);
const linkSaid = clean(linkScene);
check(!present(removable) && linkSaid.includes(`removed: folder ${removable}: only folders and safe dangling links, and git does not register it`),
  `a nested qualifying link and its empty folders should go with the actual eligibility reason: ${linkSaid}`);
check(present(safeButKept) && present(outsideLink) && linkSaid.includes(`link ${outsideLink}`) && linkSaid.includes('outside the leftover folder'),
  `an outside target should keep the whole folder, including its qualifying link, and be reported: ${linkSaid}`);
check(present(existingLink) && present(existingTarget) && linkSaid.includes(`link ${existingLink}`) && linkSaid.includes('exists'),
  `a link with an existing target should stay and be reported: ${linkSaid}`);
check(present(ancestor) && present(throughLink) && existsSync(join(outsideDirectory, 'keep.txt')) && linkSaid.includes(`link ${throughLink}`)
  && linkSaid.includes('goes through a link'), `a target path through a link should stay without touching its target: ${linkSaid}`);
check(present(topLink) && linkSaid.includes(`folder ${topLink}: a link`), `a top-level dangling link should stay: ${linkSaid}`);

// ---- Races at quarantine --------------------------------------------------------------------------------
const raceLink = scene('race-link');
const raceLinkRoot = join(raceLink.trees, 'race');
const raceLinkPath = join(raceLinkRoot, 'node_modules', 'ws');
makeLinkAt(raceLinkPath, join(raceLinkRoot, 'workspaces', 'missing'));
const raceLinkOutside = join(root, 'race-link-outside');
mkdirSync(raceLinkOutside, { recursive: true });
writeFileSync(join(raceLinkOutside, 'keep.txt'), 'keep\n');
const linkRace = withRenameRace((from) => basename(from) === 'ws', (from) => {
  fs.unlinkSync(from);
  fs.writeFileSync(from, 'replacement\n');
}, () => clean(raceLink));
check(linkRace.destination && present(linkRace.destination) && fs.readFileSync(linkRace.destination, 'utf8') === 'replacement\n'
  && fs.readFileSync(join(raceLinkOutside, 'keep.txt'), 'utf8') === 'keep\n' && linkRace.said.includes('manual review'),
`a regular-file replacement must be quarantined, not unlinked, and the outside folder must stay: ${linkRace.said}`);

const raceDirectory = scene('race-directory');
const raceDirectoryRoot = join(raceDirectory.trees, 'race');
const raceNested = join(raceDirectoryRoot, 'nested');
mkdirSync(raceNested, { recursive: true });
const raceDirectoryOutside = join(root, 'race-directory-outside');
mkdirSync(join(raceDirectoryOutside, 'empty'), { recursive: true });
writeFileSync(join(raceDirectoryOutside, 'keep.txt'), 'keep\n');
const directoryRace = withRenameRace((from) => basename(from) === 'nested', (from) => {
  fs.rmdirSync(from);
  symlinkSync(WINDOWS ? raceDirectoryOutside : relative(dirname(from), raceDirectoryOutside), from, WINDOWS ? 'junction' : 'dir');
}, () => clean(raceDirectory));
check(directoryRace.destination && present(directoryRace.destination) && lstatSync(directoryRace.destination).isSymbolicLink()
  && existsSync(join(raceDirectoryOutside, 'empty')) && fs.readFileSync(join(raceDirectoryOutside, 'keep.txt'), 'utf8') === 'keep\n'
  && directoryRace.said.includes('manual review'),
`a directory replaced by a symlink must not be traversed or have its outside target removed: ${directoryRace.said}`);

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

// ---- The installed script -----------------------------------------------------------------------------------------
const project = fixture();
writeFileSync(join(project, '.claude', 'agent-kit.json'), '{ "githubApp": null, "leadOnlyScripts": [] }\n');
const installed = scene('installed', { project });
const script = join(project, '.claude', 'agent-cleanup.mjs');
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
const run = (args, cwd = project, fake = true) => spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8',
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
check(!existsSync(join(installed.trees, 'gone')) && branches(installed.origin).includes('closed'), `and nothing more: ${real.stdout}`);

rmSync(root, { recursive: true, force: true, maxRetries: 5 });
rmSync(project, { recursive: true, force: true, maxRetries: 5 });
console.log(failures ? `${failures} failure(s)` : `Clean-up: ${checks} checks passed.`);
process.exit(failures ? 1 : 0);
