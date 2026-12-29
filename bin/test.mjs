// Node versions differ on whether bare --test searches dot directories.
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const roots = ['.github/tests','adapters','core','herdr-app','herdr-tui','tests'];
const tests = roots.flatMap(root => readdirSync(root,{recursive:true})
  .filter(name => name.endsWith('.test.mjs') && !name.split('/').some(part => part.startsWith('.')))
  .map(name => root+'/'+name));
const result = spawnSync(process.execPath,['--test',...tests],{stdio:'inherit'});
process.exitCode = result.status ?? 1;
