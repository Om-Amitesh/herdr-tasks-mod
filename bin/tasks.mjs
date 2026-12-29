#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { terminalInfo } from '../core/sessions/terminal.mjs';
import { empty, view } from '../core/tasks/view.mjs';
import * as codex from '../adapters/codex/index.mjs';

async function main() {
  if (process.argv[2] !== 'read') throw new Error('Expected read');
  const options = Object.fromEntries(['source','session','terminal','pid','cwd','title','status'].map(k=>[k,{type:'string'}]));
  const {values} = parseArgs({args:process.argv.slice(3),options});
  const info = await terminalInfo(values);
  if (info.source === 'codex') return view(await codex.read(info));
  if (info.source === 'opencode') {
    const opencode = await import('../adapters/opencode/index.mjs');
    info.session ||= await opencode.resolveSession(info);
    return view(await opencode.read(info));
  }
  return empty(null,null,'unsupported','Select a local Codex or OpenCode terminal.');
}
try { console.log(JSON.stringify(await main())); }
catch { console.log(JSON.stringify(empty(null,null,'disconnected','Could not read this session. Check the harness and local tools.'))); }
