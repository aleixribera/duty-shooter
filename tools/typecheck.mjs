// Runs every workspace's TypeScript typechecks in parallel with per-project incremental caches.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const TSC = join(ROOT, 'node_modules/typescript/bin/tsc');
const CACHE = join(ROOT, 'node_modules/.cache/tsc');

const PROJECTS = [
  ['fps-core', 'packages/fps-core'],
  ['fps-core-test', 'packages/fps-core/test'],
  ['fps-client', 'packages/fps-client'],
  ['fps-client-test', 'packages/fps-client/test'],
  ['range', 'apps/range'],
  ['server', 'apps/server'],
  ['server-test', 'apps/server/test'],
];

mkdirSync(CACHE, { recursive: true });

function runOne([name, project]) {
  return new Promise((resolve) => {
    const info = join(CACHE, `${name}.tsbuildinfo`);
    const child = spawn(process.execPath, [TSC, '-p', join(ROOT, project), '--incremental', '--tsBuildInfoFile', info], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('close', (code) => resolve({ name, project, code: code ?? 1, out }));
  });
}

const results = await Promise.all(PROJECTS.map(runOne));
let failed = false;
for (const r of results) {
  if (r.code !== 0) {
    failed = true;
    process.stderr.write(`\n[${r.project}] typecheck failed (exit ${r.code}):\n${r.out}`);
  }
}
process.exit(failed ? 1 : 0);
