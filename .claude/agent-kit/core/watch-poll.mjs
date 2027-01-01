// Part B1 of #130: polls GitHub into the watch outbox (watch-state.mjs), by the same filter as watch.mjs, the current
// lead watch. It only reads GitHub, with plain `gh`, and holds the state lock only while it reads or writes state.
import { openWatchState, WATCH_BUSY } from './watch-state.mjs';

const MARKER = '<!-- agent -->';
// A lock is held for milliseconds, so a busy one is retried soon, and one still busy after these turns is likely stale.
const BUSY_TURNS = 3;
const BUSY_PAUSE = 500;

/**
 * Waits until the outbox has something to deliver and returns its open session, which the caller closes. What is pending
 * already is returned without calling `gh`. `gh(args)` resolves to what `gh` prints, `pause(ms)` waits a turn
 * between polls (without `ms`) or for a busy lock; the other options are openWatchState's.
 */
export async function waitForItems({ root = process.cwd(), gh, pause, initialize = null, ...options }) {
  // Initialize once: a state that disappears while we wait is an error, not a reason to restart from old cursors.
  let initial = initialize;
  const open = async () => {
    for (let turn = 1; ; turn++) {
      try {
        const session = openWatchState(root, { ...options, initialize: initial });
        initial = null;
        return session;
      } catch (error) {
        if (error.code !== WATCH_BUSY || turn >= BUSY_TURNS) throw error;
        await pause(BUSY_PAUSE);
      }
    }
  };
  // Every page or nothing: `gh` fails as a whole when one page does, and the category is then tried again.
  const list = async (path) => {
    try {
      return (await gh(['api', '--paginate', path, '--jq', '.[] | @json'])).split('\n').filter(Boolean).map((line) => JSON.parse(line));
    } catch { return []; }
  };
  let me = '';
  let found = [];
  for (let turn = 0; ; turn++) {
    const session = await open();
    try {
      for (const item of found) session.enqueue(...item);
      if (session.replay().length) return session;
    } catch (error) {
      session.close();
      throw error;
    }
    const { repository, cursors } = session.state;
    session.close();
    if (turn) await pause();
    found = [];
    if (!me) {
      try { me = (await gh(['api', 'user', '--jq', '.login'])).trim(); } catch { /* tried again next turn */ }
      if (!me) continue;
    }
    const mine = (item) => item.user?.login === me && !(item.body ?? '').startsWith(MARKER);
    const [comments, issues] = await Promise.all([
      list(`repos/${repository}/issues/comments?since=${cursors.comment}&per_page=100`),
      list(`repos/${repository}/issues?per_page=100`),
    ]);
    // Oldest first, so that a batch cut short never leaves a gap behind what was stored. Comments at the cursor's own
    // time are read again: the outbox drops the URLs it knows.
    found = [
      ...comments.filter((item) => mine(item) && Date.parse(item.created_at) >= Date.parse(cursors.comment))
        .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
        .map((item) => ['comment', item.html_url, item.created_at, `${item.created_at} ${item.html_url}\n${item.body ?? ''}`]),
      ...issues.filter((item) => mine(item) && !item.pull_request && BigInt(item.number) > BigInt(cursors.issue))
        .sort((a, b) => a.number - b.number)
        .map((item) => ['issue', item.html_url, String(item.number), `new issue #${item.number}: ${item.title}`]),
    ];
  }
}
