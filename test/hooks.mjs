// Runs an installed hook's adapter module in a worker thread: the same file the hook's process runs, with its stdin, its
// arguments and its answer, without starting node each time, which is slow on Windows and does not get faster when many
// start at once. The checks still run processes for the wiring: the entry files, the command lines and failures to load.
//
// What a worker answers to `git` it remembers, for the checks only: the repositories a table of cases is judged against do
// not change while it runs, and each guard asks git again for every call. `changed()` drops what was remembered.
import childProcess from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os, { availableParallelism } from 'node:os';
import { pathToFileURL } from 'node:url';
import { isMainThread, parentPort, Worker } from 'node:worker_threads';

if (!isMainThread) {
  let stdin = '';
  let out = '';
  let err = '';
  let generation = 0;
  const answers = new Map();
  const { readFileSync } = fs;
  const { execFileSync } = childProcess;
  const { homedir } = os;
  // What os.homedir() reads is the process's environment, which a worker cannot set: a job's own stands in for it.
  os.homedir = () => process.env[process.platform === 'win32' ? 'USERPROFILE' : 'HOME'] ?? homedir();
  fs.readFileSync = (file, ...rest) => (file === 0 ? stdin : readFileSync(file, ...rest));
  childProcess.execFileSync = (program, args, options) => {
    if (program !== 'git') return execFileSync(program, args, options);
    const key = JSON.stringify([args, options]);
    if (!answers.has(key)) {
      try { answers.set(key, { value: execFileSync(program, args, options) }); } catch (error) { answers.set(key, { error }); }
    }
    const { value, error } = answers.get(key);
    if (error) throw error;
    return value;
  };
  syncBuiltinESMExports();
  process.stdout.write = (text) => { out += text; return true; };
  process.stderr.write = (text) => { err += text; return true; };

  let runs = 0;
  parentPort.on('message', async (job) => {
    if (job.generation !== generation) { generation = job.generation; answers.clear(); }
    [stdin, out, err] = [job.input, '', ''];
    process.argv = [process.execPath, job.module, ...job.argv];
    const before = { ...process.env };
    Object.assign(process.env, job.env);
    process.exitCode = 0;
    let status;
    try {
      // The query makes it a new module, which runs again; what it imports is loaded once.
      await import(`${pathToFileURL(job.module).href}?run=${++runs}`);
      status = process.exitCode ?? 0;
    } catch (error) {
      [status, err] = [1, `${err}${error.stack}`];
    }
    process.exitCode = 0;
    for (const key of Object.keys(job.env ?? {})) {
      if (before[key] === undefined) delete process.env[key];
      else process.env[key] = before[key];
    }
    parentPort.postMessage({ status, stdout: out, stderr: err });
  });
}

const SIZE = Math.min(3, availableParallelism());
const idle = [];
const queue = [];
let started = 0;
let generation = 0;

function next() {
  if (!queue.length) return;
  let worker = idle.pop();
  if (!worker) {
    if (started >= SIZE) return;
    started++;
    worker = new Worker(new URL(import.meta.url));
  }
  const { job, done, failed } = queue.shift();
  const answered = (result) => { worker.off('error', failed); worker.unref(); idle.push(worker); done(result); next(); };
  worker.ref();
  worker.once('error', failed);
  worker.once('message', answered);
  worker.postMessage(job);
}

/** Runs the adapter module `module` as a hook: `{ status, stdout, stderr }`. It gets this process's folder, and the
 * environment as it was when its worker started, with `env` over it. */
export function inProcess(module, { input, argv = [], env }) {
  return new Promise((done, failed) => {
    queue.push({ job: { module, input, argv, env, generation }, done, failed });
    next();
  });
}

/** Call when a repository changes. */
export function changed() { generation++; }

/** Ends the workers, so that this process may end. */
export function close() { for (const worker of idle.splice(0)) worker.terminate(); }
