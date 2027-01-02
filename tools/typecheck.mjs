import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const REPO = join(ROOT, '..');
const TSC = join(REPO, 'node_modules', '.bin', process.platform === 'win32' ? 'tsc.cmd' : 'tsc');

/** All workspace source and test TypeScript projects checked by `npm run typecheck`. */
const PROJECTS = [
  'packages/fps-core',
  'packages/fps-core/test',
  'packages/fps-client',
  'packages/fps-client/test',
  'apps/range',
  'apps/server',
  'apps/server/test',
];

function check(project) {
  return new Promise((resolve) => {
    const child = spawn(TSC, ['-p', project], {
      cwd: REPO,
      shell: process.platform === 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (chunk) => {
      out += chunk;
    });
    child.stderr.on('data', (chunk) => {
      out += chunk;
    });
    child.on('close', (code) => resolve({ project, code: code ?? 1, out }));
  });
}

const results = await Promise.all(PROJECTS.map(check));
let failed = false;
for (const { project, code, out } of results) {
  if (code !== 0) {
    failed = true;
    process.stderr.write(`\n> typecheck failed: ${project}\n${out}`);
  } else if (out.trim()) {
    process.stdout.write(out);
  }
}
process.exit(failed ? 1 : 0);
