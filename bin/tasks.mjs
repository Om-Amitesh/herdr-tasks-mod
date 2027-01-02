#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { terminalInfo, linkedPi } from '../core/sessions/terminal.mjs';
import { empty, view } from '../core/tasks/view.mjs';
import * as codex from '../adapters/codex/index.mjs';

async function main() {
  if (process.argv[2] !== 'read') throw new Error('Expected read');
  const options = Object.fromEntries(['source','session','hostSession','terminal','pid','cwd','title','status','sessionPath','binding'].map(k=>[k,{type:'string'}]));
  const {values} = parseArgs({args:process.argv.slice(3),options});
  const info = await terminalInfo(values);
  if (info.source === 'codex') {
    const data = view(await codex.read(info));
    if (data.state !== 'ready' || data.plans.length || !info.tracker) return data;
    const child = await linkedPi(info,data.session);
    if (child) {
      const pi = await import('../adapters/pi/index.mjs');
      const tasks = view(await pi.read(child));
      if (tasks.state === 'ready') {
        data.tracker = child.terminal;
        data.plans = tasks.plans;
        data.reason = tasks.reason;
      }
    }
    return data;
  }
  if (info.source === 'pi') {
    if (info.ambiguous) return empty('pi',null,'waiting','Waiting for a matching Pi session and branch.');
    const pi = await import('../adapters/pi/index.mjs');
    return view(await pi.read(info));
  }
  if (info.source === 'opencode') {
    const opencode = await import('../adapters/opencode/index.mjs');
    info.session ||= await opencode.resolveSession(info);
    return view(await opencode.read(info));
  }
  return empty(null,null,'unsupported','Select a local Codex, Pi or OpenCode terminal.');
}
try { console.log(JSON.stringify(await main())); }
catch { console.log(JSON.stringify(empty(null,null,'disconnected','Could not read this session. Check the harness and local tools.'))); }
