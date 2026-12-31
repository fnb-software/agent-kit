// Part A of #130: a standalone, local watch outbox. It does not poll GitHub or change the lead's watch.
// State and its lock live below the checkout's own Git directory; a linked worktree therefore has its own state.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const VERSION = 1;
const KINDS = new Set(['comment', 'issue']);
const REPOSITORY = /^[\w.-]+\/[\w.-]+$/;
const SINCE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/;
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/;
const USAGE = 'usage: watch-cli.mjs <owner>/<name> <time of the newest comment read, as 1970-01-01T00:00:00Z> <highest number of the open issues read, or 0> | --resume | --ack <exact-html_url>';
const object = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
export function validateLegacy(repo, since, seen) {
  if (!REPOSITORY.test(repo ?? '') || !SINCE.test(since ?? '') || !/^\d+$/.test(seen ?? '')) throw new Error(USAGE);
  return { repository: repo, since: String(since), seen: String(seen) };
}
/** Resolve only with `git rev-parse --git-dir`; never substitute another state location. */
export function resolveGitDir(root, run = execFileSync) {
  const cwd = resolve(root);
  let output;
  try {
    const result = run('git', ['rev-parse', '--git-dir'], { cwd, encoding: 'utf8' });
    output = typeof result === 'string' ? result : result?.stdout;
  } catch (error) {
    throw new Error(`Cannot resolve Git metadata from ${cwd}: ${error.message}`);
  }
  const value = String(output ?? '').trim();
  if (!value) throw new Error(`Cannot resolve Git metadata from ${cwd}: git returned no git directory`);
  return isAbsolute(value) ? resolve(value) : resolve(cwd, value);
}
export function statePaths(gitDir) {
  const directory = join(resolve(gitDir), 'agent-kit', 'watch');
  const statePath = join(directory, 'state.json');
  return { directory, statePath, lockPath: `${statePath}.lock` };
}
/** Quote one argument for the platform's command shell; in particular, # starts no comment inside the quotes. */
export function shellQuote(value) {
  const text = String(value);
  if (/^[A-Za-z0-9_./:=@%+,,-]+$/.test(text)) return text;
  // Double quotes also work in cmd.exe and PowerShell for the paths and URLs this command prints.
  if (process.platform === 'win32') return `"${text.replaceAll('"', '""')}"`;
  return `'${text.replaceAll("'", "'\"'\"'")}'`;
}
function position(value) {
  if ((typeof value !== 'string' && typeof value !== 'number') || (typeof value === 'number' && !Number.isFinite(value)) || !String(value).trim()) {
    throw new Error('orderedPosition must be a non-empty string or finite number');
  }
  return String(value);
}
function kind(value) {
  const normalized = value === 'comments' ? 'comment' : value === 'issues' ? 'issue' : value;
  if (!KINDS.has(normalized)) throw new Error('kind must be comment or issue');
  return normalized;
}
/** A total order for cursor positions; equal timestamps/numbers stay in one safety group. */
function compare(a, b) {
  if (a === b) return 0;
  if (ISO.test(a) && ISO.test(b)) {
    const difference = Date.parse(a) - Date.parse(b);
    if (Number.isFinite(difference)) return difference || 0;
  }
  if (/^\d+$/.test(a) && /^\d+$/.test(b)) {
    const left = BigInt(a);
    const right = BigInt(b);
    return left === right ? 0 : left < right ? -1 : 1;
  }
  if (/^\d+(?:\.\d+)?$/.test(a) && /^\d+(?:\.\d+)?$/.test(b)) {
    const difference = Number(a) - Number(b);
    if (Number.isFinite(difference)) return difference;
  }
  return a < b ? -1 : 1;
}
function validateState(state, path = 'watch state') {
  const fail = (why) => { throw new Error(`Invalid watch state ${path}: ${why}`); };
  if (!object(state) || state.version !== VERSION) fail('unsupported version or shape');
  if (typeof state.repository !== 'string' || !REPOSITORY.test(state.repository)) fail('repository');
  if (!object(state.cursors) || typeof state.cursors.comment !== 'string' || !state.cursors.comment
    || typeof state.cursors.issue !== 'string' || !state.cursors.issue) fail('cursors');
  if (!Array.isArray(state.pending) || !Array.isArray(state.acknowledged)) fail('pending/acknowledged must be lists');
  const urls = new Set();
  const orders = new Set();
  for (const [name, list] of [['pending', state.pending], ['acknowledged', state.acknowledged]]) {
    let previous = -1;
    for (const entry of list) {
      if (!object(entry) || !KINDS.has(entry.kind) || typeof entry.url !== 'string' || !entry.url
        || typeof entry.orderedPosition !== 'string' || !entry.orderedPosition
        || !Number.isSafeInteger(entry.order) || entry.order < 0) fail(`invalid ${name} entry`);
      if (urls.has(entry.url) || orders.has(entry.order)) fail('duplicate URL or discovery order');
      if (name === 'pending' && (!Object.hasOwn(entry, 'payload') || entry.payload === undefined)) fail('pending entry has no replay payload');
      if (entry.order <= previous) fail(`${name} is not in stable discovery order`);
      previous = entry.order;
      urls.add(entry.url);
      orders.add(entry.order);
    }
  }
}
function readState(path) {
  let text;
  try { text = readFileSync(path, 'utf8'); }
  catch (error) {
    if (error.code === 'ENOENT') {
      try { lstatSync(path); }
      catch (statError) { if (statError.code === 'ENOENT') return null; }
    }
    throw new Error(`Cannot read watch state ${path}: ${error.message}`);
  }
  let state;
  try { state = JSON.parse(text); }
  catch (error) { throw new Error(`Malformed watch state ${path}: ${error.message}`); }
  validateState(state, path);
  return state;
}
let temporary = 0;
function writeState(path, state, rename) {
  const temp = `${path}.${process.pid}.${++temporary}.tmp`;
  try {
    writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`, { flag: 'wx' });
    rename(temp, path);
  } catch (error) {
    try { unlinkSync(temp); } catch { /* the temporary file may not have been created */ }
    throw new Error(`Cannot write watch state ${path}: ${error.message}`);
  }
}
function lockOwner(path) {
  try {
    const owner = JSON.parse(readFileSync(path, 'utf8'));
    return owner.pid === undefined ? 'unknown' : `pid ${owner.pid}`;
  } catch { return 'unknown (unreadable lock)'; }
}
function acquireLock(path) {
  mkdirSync(dirname(path), { recursive: true });
  let fd;
  try { fd = openSync(path, 'wx'); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error(`Watch state lock ${path} is already held by ${lockOwner(path)}; refusing a second writer (stale locks are not stolen)`);
    throw new Error(`Cannot lock watch state ${path}: ${error.message}`);
  }
  const owner = { pid: process.pid, token: randomUUID() };
  try {
    writeFileSync(fd, JSON.stringify(owner));
    closeSync(fd);
  } catch (error) {
    try { closeSync(fd); } catch { /* already closed */ }
    try { unlinkSync(path); } catch { /* preserve the original error */ }
    throw new Error(`Cannot write watch state lock ${path}: ${error.message}`);
  }
  return { path, owner };
}
function releaseLock(lock) {
  let owner;
  try { owner = JSON.parse(readFileSync(lock.path, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') return;
    throw new Error(`Cannot release watch state lock ${lock.path}: ${error.message}`);
  }
  if (owner?.token !== lock.owner.token) return;
  try { unlinkSync(lock.path); }
  catch (error) {
    if (error.code !== 'ENOENT') throw new Error(`Cannot release watch state lock ${lock.path}: ${error.message}`);
  }
}
function initialState(init) {
  const valid = validateLegacy(init.repository ?? init.repo, init.since, init.seen);
  return { version: VERSION, repository: valid.repository, cursors: { comment: valid.since, issue: valid.seen }, pending: [], acknowledged: [] };
}
/** Advance one cursor through complete acknowledged position groups, stopping at every pending group. */
function advanceCursor(state, wanted) {
  const pending = new Set(state.pending.filter((entry) => entry.kind === wanted).map((entry) => entry.url));
  const entries = [...state.pending, ...state.acknowledged].filter((entry) => entry.kind === wanted)
    .sort((a, b) => compare(a.orderedPosition, b.orderedPosition) || a.order - b.order);
  const current = state.cursors[wanted];
  let next = current;
  for (let i = 0; i < entries.length;) {
    const at = entries[i].orderedPosition;
    let end = i + 1;
    while (end < entries.length && compare(entries[end].orderedPosition, at) === 0) end++;
    const group = entries.slice(i, end);
    i = end;
    if (group.some((entry) => pending.has(entry.url))) break;
    if (compare(at, current) > 0) next = at;
  }
  if (next !== current) state.cursors = { ...state.cursors, [wanted]: next };
}
function command(session, args) {
  return `cd ${shellQuote(session.root)} && node ${shellQuote(session.cliPath)} ${args.map(shellQuote).join(' ')}`;
}
export class WatchState {
  constructor({ root, cliPath, state, lock, paths, rename }) {
    this.root = root;
    this.cliPath = resolve(cliPath);
    this.state = state;
    this.lock = lock;
    this.paths = paths;
    this.rename = rename;
    this.closed = false;
    this.onExit = () => { try { this.close(); } catch { /* a stale lock still fails closed next time */ } };
    process.once('exit', this.onExit);
  }
  get statePath() { return this.paths.statePath; }
  get lockPath() { return this.paths.lockPath; }
  enqueue(wanted, url, orderedPosition, payload) {
    const normalized = kind(wanted);
    if (typeof url !== 'string' || !url) throw new Error('url must be a non-empty exact html_url');
    const at = position(orderedPosition);
    let replay;
    try { replay = JSON.parse(JSON.stringify(payload)); }
    catch (error) { throw new Error(`Replay payload must be JSON: ${error.message}`); }
    if (replay === undefined) throw new Error('Replay payload must be JSON');
    if ([...this.state.pending, ...this.state.acknowledged].some((entry) => entry.url === url)) return false;
    const order = [...this.state.pending, ...this.state.acknowledged].reduce((next, entry) => Math.max(next, entry.order + 1), 0);
    const next = { ...this.state, pending: [...this.state.pending, { kind: normalized, url, orderedPosition: at, order, payload: replay }] };
    validateState(next, this.statePath);
    writeState(this.statePath, next, this.rename);
    this.state = next;
    return true;
  }
  acknowledge(url) {
    const pending = this.state.pending.findIndex((entry) => entry.url === url);
    if (pending < 0) {
      if (this.state.acknowledged.some((entry) => entry.url === url)) return false;
      throw new Error(`Unknown watch URL: ${url}`);
    }
    const entry = this.state.pending[pending];
    const acknowledged = { kind: entry.kind, url: entry.url, orderedPosition: entry.orderedPosition, order: entry.order };
    const next = { ...this.state, pending: this.state.pending.filter((_, index) => index !== pending),
      acknowledged: [...this.state.acknowledged, acknowledged].sort((a, b) => a.order - b.order) };
    advanceCursor(next, entry.kind);
    validateState(next, this.statePath);
    writeState(this.statePath, next, this.rename);
    this.state = next;
    return true;
  }
  replay() { return structuredClone(this.state.pending); }
  resumeCommand() { return command(this, ['--resume']); }
  ackCommand(url) { return command(this, ['--ack', url]); }
  close() {
    if (this.closed) return;
    this.closed = true;
    process.removeListener('exit', this.onExit);
    releaseLock(this.lock);
  }
}
/** Open and lock a state for the lifetime of the returned session. `initialize` is legacy `{repository,since,seen}`. */
export function openWatchState(root = process.cwd(), options = {}) {
  const rootPath = resolve(root);
  const init = options.initialize ?? null;
  if (init) validateLegacy(init.repository ?? init.repo, init.since, init.seen);
  if (options.gitDir !== undefined && !String(options.gitDir).trim()) throw new Error('gitDir must not be empty');
  const gitDir = options.gitDir === undefined ? resolveGitDir(rootPath, options.git) : resolve(rootPath, String(options.gitDir));
  const paths = statePaths(gitDir);
  const lock = acquireLock(paths.lockPath);
  try {
    let state = readState(paths.statePath);
    if (state && init && state.repository !== (init.repository ?? init.repo)) {
      throw new Error(`Watch state repository mismatch: ${paths.statePath} belongs to ${state.repository}, not ${init.repository ?? init.repo}`);
    }
    if (!state) {
      if (!init) throw new Error(`Watch state is absent at ${paths.statePath}; initialize it with the legacy repository, since and seen arguments`);
      state = initialState(init);
      writeState(paths.statePath, state, options.rename ?? renameSync);
    }
    return new WatchState({ root: rootPath, cliPath: options.cliPath ?? fileURLToPath(new URL('./watch-cli.mjs', import.meta.url)),
      state, lock, paths, rename: options.rename ?? renameSync });
  } catch (error) {
    try { releaseLock(lock); } catch { /* keep the original failure */ }
    throw error;
  }
}
/** Convenience for injected discoveries and part B; the four discovery arguments are the public internal API. */
export function enqueue(wanted, url, orderedPosition, payload, options = {}) {
  const session = openWatchState(options.root ?? process.cwd(), options);
  try { return session.enqueue(wanted, url, orderedPosition, payload); }
  finally { session.close(); }
}
