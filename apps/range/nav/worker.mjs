// Builds a large map's nav off the dev server's thread (see plugin.ts): loads
// the job through Vite's module runner, writes the result into the shared
// `node_modules/.cache/duty-nav` cache (reused by both builds and tests), sends
// back the file, and exits.
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import { runnerImport } from 'vite';

const { root, job: jobFile, cacheDir, hash } = workerData;
const cached = join(cacheDir, `${hash}.nav`);

let bytes;
try {
  bytes = new Uint8Array(readFileSync(cached));
} catch {
  const { module: job } = await runnerImport(jobFile, { configFile: false, root, logLevel: 'silent' });
  bytes = job.zeroIslandNavFile();
  mkdirSync(cacheDir, { recursive: true });
  const name = `${hash}.nav`;
  for (const old of readdirSync(cacheDir)) {
    if (!old.startsWith(name) && /\.nav(\.\d+|\.lock)?$/.test(old)) rmSync(join(cacheDir, old), { force: true });
  }
  // Under a name of its own and then moved, as another build may be writing it too.
  writeFileSync(`${cached}.${process.pid}`, bytes);
  renameSync(`${cached}.${process.pid}`, cached);
}
parentPort.postMessage({ bytes }, [bytes.buffer]);
