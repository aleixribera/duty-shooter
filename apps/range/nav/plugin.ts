import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import type { Plugin } from 'vite';
import { sourcesOf } from '../../../vitest.passed.ts';

/**
 * Generates a large map's nav at build time and ships it as `nav/<map>.nav`,
 * since a server's start can't wait for it. The dev server does the same on
 * first request and keeps the result until a file it was built from changes,
 * so a map edit shows on reload and every other reload is instant (a build
 * takes minutes on a busy PC). It builds in a worker thread, so the dev
 * server keeps answering meanwhile.
 *
 * Shares the narrow source-hash cache (`node_modules/.cache/duty-nav`) with
 * `test/support/island-nav.ts`: edits to unrelated `fps-core` files (weapons,
 * modes, netcode, HUD) no longer invalidate the build's nav, and a cache hit
 * reads directly from disk without spawning a worker or Vite's module runner.
 */

const here = dirname(fileURLToPath(import.meta.url));
const REPO = join(here, '../../..');
const JOB = join(here, '../src/map/zero-island-nav.ts');
const WORKER = join(here, 'worker.mjs');
const FILE = 'nav/zero-island.nav';

/** A path as the watcher and the module runner both name it (Windows paths compare case-blind). */
const key = (root: string, file: string) => {
  const path = resolve(root, file);
  return process.platform === 'win32' ? path.toLowerCase() : path;
};

/** Narrow import closure & hash matching `sourcesHash([JOB])` in `test/support/island-nav.ts`. */
function navSources(): { sources: string[]; hash: string } {
  const sources = sourcesOf([JOB], !process.env.CI);
  const hash = createHash('sha256').update(process.versions.v8);
  for (const file of sources) {
    hash.update(relative(REPO, file).replaceAll('\\', '/')).update(readFileSync(file));
  }
  return { sources, hash: hash.digest('hex').slice(0, 16) };
}

async function generate(root: string): Promise<{ bytes: Uint8Array; sources: string[] }> {
  const { sources, hash } = navSources();
  const cacheDir = join(root, 'node_modules/.cache/duty-nav');
  const cached = join(cacheDir, `${hash}.nav`);
  if (existsSync(cached)) {
    return { bytes: new Uint8Array(await readFile(cached)), sources };
  }
  return new Promise((done, fail) => {
    const worker = new Worker(WORKER, { workerData: { job: JOB, root, cacheDir, hash } });
    worker.once('message', (m: { bytes: Uint8Array }) => done({ bytes: m.bytes, sources }));
    worker.once('error', fail);
    worker.once('exit', (code) => {
      if (code !== 0) fail(new Error(`nav worker exited with ${code}`));
    });
  });
}

export function largeMapNav(): Plugin {
  let root = process.cwd();
  let building = false;
  // A build's nav, started with the build so it runs beside the bundling and the lighting bake (minutes, on a cold cache).
  let pending: ReturnType<typeof generate> | null = null;
  let started = 0;
  return {
    name: 'duty-nav',
    configResolved(config) {
      root = config.root;
      building = config.command === 'build';
    },
    buildStart() {
      if (building) {
        started = performance.now();
        pending = generate(root);
        // Awaited in generateBundle; a failure is reported there, not as an unhandled rejection.
        pending.catch(() => {});
      }
    },
    configureServer(server) {
      // The last build, kept while none of its sources changes; a failed one isn't kept. Its sources are
      // watched (the module runner adds none to the watcher; a page loading them would).
      type Build = Promise<{ bytes: Uint8Array; sources: Set<string> }>;
      let built: Build | null = null;
      const build = (): Build =>
        generate(root).then(({ bytes, sources }) => {
          server.watcher.add(sources);
          return { bytes, sources: new Set(sources.map((f) => key(root, f))) };
        });
      const stale = (file: string) => {
        if (!built) return;
        const was = built;
        was.then(
          ({ sources }) => sources.has(key(root, file)) && built === was && (built = null),
          () => {},
        );
      };
      server.watcher.on('change', stale);
      server.watcher.on('unlink', stale);
      server.middlewares.use((req, res, next) => {
        if (req.url?.split('?')[0] !== `/${FILE}`) return next();
        const job = (built ??= build());
        job.then(
          ({ bytes }) => {
            res.setHeader('Content-Type', 'application/octet-stream');
            res.setHeader('Cache-Control', 'no-store');
            res.end(bytes);
          },
          (error: unknown) => {
            if (built === job) built = null;
            server.config.logger.error(`nav failed: ${String(error)}`);
            res.statusCode = 500;
            res.end();
          },
        );
      });
    },
    async generateBundle() {
      if (!pending) started = performance.now();
      const { bytes: source } = await (pending ?? generate(root));
      pending = null;
      this.info(`nav: ${FILE}, ${(source.length / 1e6).toFixed(1)} MB, ready ${((performance.now() - started) / 1000).toFixed(1)} s after it began`);
      this.emitFile({ type: 'asset', fileName: FILE, source });
    },
  };
}
