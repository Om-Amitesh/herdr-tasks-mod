import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const paths = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
  { encoding: 'utf8' }).split('\0').filter(Boolean);
const targets = new Set(paths);
for (const file of paths) {
  for (let dir = dirname(file); dir !== '.'; dir = dirname(dir)) targets.add(dir);
}
for (const file of paths.filter(path => path.endsWith('.md'))) {
  const prose = readFileSync(file, 'utf8').replace(/```[^]*?```/g, '');
  for (const [, href] of prose.matchAll(/\]\(([^\s)]+)\)/g)) {
    if (/^(?:[a-z]+:|#|\/\/)/i.test(href)) continue;
    const target = join(dirname(file), decodeURIComponent(href.split(/[?#]/)[0])).replace(/\/$/, '');
    if (!targets.has(target)) {
      console.error('Broken local link in %s to %s', file, href);
      process.exitCode = 1;
    }
  }
}
