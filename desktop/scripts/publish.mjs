// Puts dist/Duty-Shooter-Setup.exe on the home server, where the Arcade serves it as /downloads/Duty-Shooter-Setup.exe.
// It arrives under another name first, so nobody downloads half of it.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const name = 'Duty-Shooter-Setup.exe';
const folder = '/opt/homelab/data/portal/downloads';
const run = (...words) => execFileSync(words[0], words.slice(1), { stdio: 'inherit' });

run('ssh', 'homelab', `mkdir -p ${folder}`);
run('scp', '-q', join(import.meta.dirname, '..', 'dist', name), `homelab:${folder}/${name}.part`);
run('ssh', 'homelab', `mv ${folder}/${name}.part ${folder}/${name}`);
console.log(`${name} is on the home server`);
