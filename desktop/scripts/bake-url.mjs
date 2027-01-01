// Writes the live lobby's address into config.json, which the shell opens
// first. It comes from DUTY_URL, so the address is never committed. Without
// it, an existing config.json is kept; without one the app shows its offline
// page.
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalize } from '../config.mjs';

const target = join(import.meta.dirname, '..', 'config.json');

const url = normalize(process.env.DUTY_URL);
if (url) {
  writeFileSync(target, `${JSON.stringify({ url })}\n`);
  console.log(`lobby: ${url}`);
} else if (existsSync(target)) {
  console.log('lobby: no DUTY_URL; keeping config.json');
} else {
  writeFileSync(target, `${JSON.stringify({ url: null })}\n`);
  console.warn('lobby: no DUTY_URL; the app will show its offline page');
}
