// A check-file fixture for run-check.mjs: pass, fail, hang, delayed pass, a child tree, or an interrupt harness.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const [mode, marker] = process.argv.slice(2);
if (mode === 'interrupt-runner') {
  const { runCheck } = await import('./run-check.mjs');
  const failed = await runCheck('fixture-check.mjs', { args: ['interrupt', marker], timeout: 5000 });
  process.exitCode = failed ? 1 : 0;
} else if (mode === 'tree') {
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), 'grandchild', marker], { stdio: ['ignore', 'inherit', 'inherit'] });
  console.log(`tree child ${child.pid}`);
  setInterval(() => {}, 1000);
} else if (mode === 'grandchild') {
  console.log('grandchild ready');
  writeFileSync(marker, 'ready');
  setInterval(() => writeFileSync(marker, String(Date.now())), 50);
  setInterval(() => {}, 1000);
} else if (mode === 'interrupt') {
  process.on('SIGINT', () => { writeFileSync(marker, 'interrupted'); process.exit(0); });
  setTimeout(() => process.kill(process.ppid, 'SIGINT'), 100);
  setTimeout(() => process.exit(0), 3000);
} else {
  console.log(`fixture ${mode}`);
  if (mode === 'pass') {
    console.log('fixture stdout');
    console.error('fixture stderr');
  } else if (mode === 'fail') {
    console.log('fixture failure');
    process.exitCode = 7;
  } else if (mode === 'hang') {
    console.log('before timeout');
    console.error('before timeout error');
    setInterval(() => {}, 1000);
  } else if (mode === 'delayed') {
    console.log('delayed started');
    setTimeout(() => console.log('delayed pass'), 1500);
  }
}
