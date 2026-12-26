// Checks what `npm test` makes of its own duration and of failed check files (verdict.mjs), with made-up times.
import { verdict } from './verdict.mjs';

let failures = 0;
let checks = 0;
const check = (ok, text) => { checks++; if (!ok) { failures++; console.log(`FAIL ${text}`); } };

const HERE = {};
const CI = { CI: 'true' };
const ACTIONS = { CI: 'true', GITHUB_ACTIONS: 'true' };
for (const [seconds, env, failed, code, warned, annotated] of [
  [59, HERE, [], 0, false, false], [60, ACTIONS, [], 0, false, false],
  [61, HERE, [], 0, true, false], [61, CI, [], 0, true, false], [61, ACTIONS, [], 0, true, true],
  [120, ACTIONS, [], 0, true, true], [121, CI, [], 1, true, false], [121, ACTIONS, [], 1, true, true],
  // Elsewhere than CI, time never fails a run.
  [121, HERE, [], 0, true, false], [3600, { CI: '' }, [], 0, true, false],
  // A failed check file fails the run, whatever its time.
  [1, HERE, ['check-git.mjs'], 1, false, false], [1, CI, ['check-git.mjs'], 1, false, false], [121, HERE, ['check-git.mjs'], 1, true, false],
]) {
  const got = verdict({ seconds, failed, env });
  const said = got.lines.join('\n');
  const of = `${seconds}s, ${JSON.stringify(env)}, failed: ${failed}`;
  check(got.code === code, `${of}: should exit ${code}, not ${got.code}`);
  check(said.includes('WARNING: ') === warned, `${of}: should ${warned ? '' : 'not '}warn: ${said}`);
  check(said.includes('::warning::') === annotated, `${of}: should ${annotated ? '' : 'not '}annotate: ${said}`);
  check(said.includes('a CI run may take') === (Boolean(env.CI) && seconds > 120), `${of}: should say why it fails on time: ${said}`);
  for (const file of failed) check(said.includes(`Failed: ${file}`), `${of}: should name ${file}: ${said}`);
}
// An environment that tries to move the limits does not.
check(verdict({ seconds: 121, failed: [], env: { CI: 'true', WARN_OVER: '999', FAIL_IN_CI_OVER: '999' } }).code === 1, 'the limits should not come from the environment');

console.log(failures ? `${failures} failure(s)` : `Test duration: ${checks} checks passed.`);
process.exit(failures ? 1 : 0);
