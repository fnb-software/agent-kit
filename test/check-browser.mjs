// Feeds sample hook inputs to the installed browser guard and checks what it blocks: most in its adapter (hooks.mjs), the
// rest to .claude/hooks/guard-browser.mjs run as a process, for the wiring. No browser starts.
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixture } from './fixture.mjs';
import { inProcess } from './hooks.mjs';

const project = fixture();
const HOOK = join(project, '.claude/hooks/guard-browser.mjs');
const MODULE = join(project, '.claude/agent-kit/adapters/claude/guard-browser.mjs');
const root = mkdtempSync(join(tmpdir(), 'guard-browser-'));
const slashed = (p) => p.replaceAll('\\', '/');
execFileSync('git', ['init', '-q', root]);
const script = "await chromium.launch({ channel: 'msedge' });\n";
writeFileSync(join(root, 'tracked.mjs'), script);
execFileSync('git', ['-C', root, 'add', 'tracked.mjs'], { stdio: 'pipe' });
writeFileSync(join(root, 'shot.mjs'), script);
writeFileSync(join(root, 'path.mjs'), "spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless']);\n");
writeFileSync(join(root, 'plain.mjs'), 'await chromium.launch();\n');

const cases = [];
const add = (allowed, commands, tool = 'Bash') => { for (const command of commands) cases.push({ allowed, command, tool }); };

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const UNIX_EDGE = '/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const SAFE = '--user-data-dir=/tmp/profile --disable-sync';

// Edge, however it is started, throwaway profile or not.
add(false, [`"${UNIX_EDGE}" --headless --screenshot=a.png http://localhost:3001`, `"${slashed(EDGE)}" ${SAFE}`, 'msedge --headless', 'msedge.exe --version',
  'microsoft-edge http://localhost:3000', 'microsoft-edge-stable --headless', '"/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"', 'open -a "Microsoft Edge"',
  'start msedge', 'start microsoft-edge:http://localhost:3000', 'explorer microsoft-edge:https://example.com', 'cd /tmp && msedge', 'echo ok; msedge', 'timeout 30 msedge --headless',
  'env msedge', 'nohup msedge &', 'echo "$(msedge --version)"', 'bash -c "msedge --headless"', 'cmd //c start msedge', 'cmd //c "start msedge"',
  `cmd //c start "" "${EDGE}"`, 'powershell -c "Start-Process msedge"', 'powershell -NoProfile -Command Start-Process msedge', `EDGE="${UNIX_EDGE}"; "$EDGE" --headless`,
  `export EDGE="${UNIX_EDGE}" && \${EDGE} --headless`, 'npx playwright screenshot --channel msedge http://localhost:3000 a.png', 'npx playwright open --channel=msedge',
  "bash <<'X'\nmsedge\nX", 'eval "msedge"', 'echo x | xargs msedge']);
add(false, [`& "${EDGE}" --headless`, 'Start-Process msedge', 'Start-Process -FilePath msedge -ArgumentList "--headless"', `Start-Process "${EDGE}"`, 'start msedge', 'saps msedge.exe',
  'Start-Process "microsoft-edge:http://localhost:3000"', '$p = Start-Process msedge -PassThru', 'cmd /c start msedge', `$edge = "${EDGE}"; & $edge --headless`,
  `$edge="${EDGE}"\nStart-Process $edge`, 'if ($true) { msedge }', "powershell.exe -Command \"& 'msedge'\""], 'PowerShell');

// Chrome, Chromium and Brave need their own profile and sync off.
add(false, [`"${slashed(CHROME)}" --headless`, 'chrome http://localhost:3000', 'google-chrome --headless --user-data-dir=/tmp/p', 'chromium --headless --disable-sync',
  'chromium-browser', 'brave --user-data-dir= --disable-sync', 'brave-browser --incognito', 'start chrome', 'open -a "Google Chrome"',
  'chrome --user-data-dir="$LOCALAPPDATA/Google/Chrome/User Data" --disable-sync', 'chrome --headless; echo --user-data-dir=/tmp/p --disable-sync']);
add(false, ['Start-Process chrome', `& "${CHROME}" --headless`, 'Start-Process chrome -ArgumentList "--disable-sync"', `$c = "${CHROME}"; & $c --headless`], 'PowerShell');
add(true, [`"${slashed(CHROME)}" --headless ${SAFE} http://localhost:3000`, `chromium ${SAFE}`, `start chrome ${SAFE}`, `open -a "Google Chrome" --args ${SAFE}`,
  'brave --user-data-dir="$TMP/profile dir" --disable-sync']);
add(true, [`& "${CHROME}" --headless "--user-data-dir=$env:TEMP\\p" --disable-sync`, `Start-Process chrome -ArgumentList '${SAFE}'`,
  "Start-Process chrome -ArgumentList '--user-data-dir=C:\\t\\chrome','--disable-sync'", "Start-Process chrome -ArgumentList @('--user-data-dir=C:\\t\\p', '--disable-sync')",
  "$a = '--user-data-dir=C:\\t\\p','--disable-sync'; Start-Process chrome -ArgumentList $a", `$c = "${CHROME}"`], 'PowerShell');

// A PowerShell list may hold the flags in any order.
add(true, ["Start-Process chrome -ArgumentList '--user-data-dir=C:\\t\\p','--disable-sync','http://localhost:3000'",
  "Start-Process chrome -ArgumentList '--disable-sync', '--user-data-dir=C:\\t\\p'",
  '$a = @("--headless", "--disable-sync", "--user-data-dir=$env:TEMP\\cp"); Start-Process -FilePath "C:\\a\\chrome.exe" -ArgumentList $a -Wait'], 'PowerShell');

// Looking for a browser, or naming one, is not starting it.
add(true, ['$c = "C:\\a\\chrome.exe"; if (Test-Path $c) { $c }', '$paths = "C:\\a\\chrome.exe","C:\\b\\chrome.exe"; $paths | ? { Test-Path $_ }',
  "<# it's about chrome and msedge #>\nGet-Date"], 'PowerShell');
add(true, ['[[ "$b" =~ ^(chrome|msedge)$ ]] && echo yes', "printf $'it\\'s chrome\\n'"]);

// A variable run through parentheses or `iex` is a launch.
add(false, [`$e = "${EDGE}"; & ($e) --headless`, `$e = "${EDGE}"; iex "& '$e'"`, `$e = "${EDGE}"; iex "$e --headless"`, `$e = "${EDGE}"; Invoke-Expression "& '$e' --headless"`], 'PowerShell');

// Only mentioning a browser is not starting one.
add(true, ['grep -rn msedge .', 'rg "microsoft-edge:" devtools', 'git commit -m "Never start msedge or chrome"', 'echo start msedge', 'ls # msedge',
  "gh pr comment 7 --body-file - <<'R'\n<!-- agent -->\nmsedge\nchrome\nR", "cat > notes.md <<'X'\nstart msedge\nX", 'which chromium', 'command -v msedge',
  'taskkill //im msedge.exe', `EDGE="${UNIX_EDGE}"`, `ls "${UNIX_EDGE}"`, 'npm run check:browser', 'npm run dev', 'start http://localhost:3000', 'node --check devtools/check-browser.mjs']);
add(true, ['Get-Process msedge', 'Stop-Process -Name msedge', `Test-Path "${EDGE}"`, `$edge = '${EDGE}'`, 'Select-String -Pattern "msedge" -Path a.md',
  "git commit -m @'\nstart msedge\n'@"], 'PowerShell');

// A node script nobody reviewed.
add(false, ['node shot.mjs', 'node path.mjs', `node "${slashed(join(root, 'shot.mjs'))}"`, `cd "${slashed(root)}" && timeout 60 node --no-warnings shot.mjs`,
  `node -e "require('node:child_process').spawn('msedge')"`, "node - <<'X'\nspawn('msedge')\nX", "node <<'X'\nlaunch({ channel: 'msedge' })\nX"]);
add(false, ['Start-Process node -ArgumentList shot.mjs'], 'PowerShell');
// Windows only: elsewhere PowerShell hands `.\shot.mjs` to node unchanged, and node finds no such file.
if (process.platform === 'win32') add(false, ['node .\\shot.mjs'], 'PowerShell');
add(true, ['node tracked.mjs', 'node plain.mjs', 'node none.mjs', 'node --check shot.mjs', 'cat shot.mjs', 'node -e "console.log(1)"']);

// Unreviewed code that starts Chrome needs the flags too.
writeFileSync(join(root, 'chrome.mjs'), "import { spawn } from 'node:child_process';\nspawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless', '--remote-debugging-port=9222']);\n");
writeFileSync(join(root, 'flagged.mjs'), "import { spawn } from 'node:child_process';\nspawn('chrome', ['--user-data-dir=' + dir, '--disable-sync']);\n");
add(false, ['node chrome.mjs', `node -e "require('child_process').spawn('chrome', ['--headless'])"`, `node -e "require('child_process').execFile('/usr/bin/chromium')"`,
  `node -pe "require('child_process').spawn('msedge')"`, `node --eval="require('child_process').spawn('msedge')"`, `node --print="'msedge'"`]);
add(true, [`node -e "require('child_process').execFileSync('taskkill', ['/f', '/im', 'chrome.exe'])"`, `node -e "require('child_process').spawnSync('pkill', ['chromium'])"`]);
add(true, ['node flagged.mjs', `node -e "console.log(require('fs').existsSync('C:/a/chrome.exe'))"`, `node -e "require('child_process').execSync('taskkill /im chrome.exe')"`,
  `node -e "require('child_process').spawn('git'); /chrome/.test('x')"`]);

const inputOf = ({ command, tool, agent }) => {
  const input = { hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { command }, cwd: root };
  return typeof command === 'string' ? JSON.stringify(agent ? { ...input, agent_id: 'a1', agent_type: agent } : input) : 'not json';
};
// The installed hook as Claude Code runs it: a process.
const run = (c) => new Promise((done) => {
  const child = spawn(process.execPath, [HOOK], { stdio: ['pipe', 'ignore', 'pipe'] });
  let error = '';
  child.stderr.on('data', (d) => { error += d; });
  child.on('close', (code) => done({ code, error }));
  child.stdin.end(inputOf(c));
});
// The adapter the hook loads, without the process.
const judge = async (c) => {
  const { status, stderr } = await inProcess(MODULE, { input: inputOf(c) });
  return { code: status, error: stderr };
};

// Every session is judged: the main one (no agent_id) by default above, subagents too.
cases.push({ allowed: false, command: 'msedge', tool: 'Bash', agent: 'implementer' }, { allowed: true, command: 'ls', tool: 'Bash', agent: 'Explore' },
  { allowed: false, command: null, tool: 'Bash' });

let failures = 0;
const fail = (text) => { failures++; console.log(`FAIL ${text}`); };
const total = cases.length;
// The first case of each caller, tool and answer runs the hook as a process, which checks the wiring; the others judge the
// same input in the adapter the hook loads.
const wired = new Set();
for (const c of cases) {
  const kind = `${c.agent} ${c.tool} ${c.allowed}`;
  c.spawned = c.command === null || !wired.has(kind);
  wired.add(kind);
}
await Promise.all(Array.from({ length: 6 }, async () => {
  while (cases.length) {
    const c = cases.shift();
    const { code, error } = await (c.spawned ? run : judge)(c);
    if (code !== (c.allowed ? 0 : 2)) fail(`${c.tool} should be ${c.allowed ? 'allowed' : 'blocked'}: ${JSON.stringify(c.command)} (exit ${code}) ${error.trim()}`);
  }
}));
rmSync(root, { recursive: true, force: true });

rmSync(project, { recursive: true, force: true });

console.log(failures ? `${failures} failure(s)` : `Browser guard: ${total} hook inputs allowed or blocked as expected.`);
process.exit(failures ? 1 : 0);
