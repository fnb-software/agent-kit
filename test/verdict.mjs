// What `npm test` (all.mjs) says and exits with, so that its duration does not drift: over 60 s it warns, anywhere; over
// 120 s it fails in CI, never elsewhere. The two limits are written here only, and nothing in the environment changes them.
const WARN_OVER = 60;
const FAIL_IN_CI_OVER = 120;

/** The lines to print after the checks, and the exit code. `seconds`: the whole run's. `failed`: the check files that
 * failed. `env`: CI (set to anything) tells a CI run, GITHUB_ACTIONS one that takes annotations. */
export function verdict({ seconds, failed, env }) {
  const lines = [];
  const took = `npm test took ${seconds.toFixed(1)}s`;
  const late = Boolean(env.CI) && seconds > FAIL_IN_CI_OVER;
  if (seconds > WARN_OVER) {
    const warning = `${took}, over ${WARN_OVER}s: find what slowed it (CI fails over ${FAIL_IN_CI_OVER}s).`;
    lines.push(`\nWARNING: ${warning}`);
    // GitHub Actions shows it on the run and on the pull request.
    if (env.GITHUB_ACTIONS === 'true') lines.push(`::warning::${warning}`);
  }
  if (late) lines.push(`\nFailed: ${took}, over the ${FAIL_IN_CI_OVER}s a CI run may take.`);
  if (failed.length) lines.push(`\nFailed: ${failed.join(', ')}`);
  return { lines, code: failed.length || late ? 1 : 0 };
}
