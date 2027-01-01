// A check-file fixture for run-check.mjs: pass, fail, hang, or a parent with a hanging child.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const [mode, marker] = process.argv.slice(2);
if (mode === 'tree') {
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), 'grandchild', marker], { stdio: ['ignore', 'inherit', 'inherit'] });
  console.log(`tree child ${child.pid}`);
  setInterval(() => {}, 1000);
} else if (mode === 'grandchild') {
  console.log('grandchild ready');
  writeFileSync(marker, 'ready');
  setInterval(() => writeFileSync(marker, String(Date.now())), 50);
  setInterval(() => {}, 1000);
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
  }
}
