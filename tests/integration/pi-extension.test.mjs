import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

for (const host of ['hc','herdr']) test('Pi extension binds, switches and releases '+host+' without sending paths', t=>{
  const home = mkdtempSync(join(tmpdir(),'pi-events-'));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  writeFileSync(join(home,host),'#!/bin/sh\necho "$@" >> "$HOME/calls"\n',{mode:0o755});
  const env = {HOME:home,PATH:home,HC_TERMINAL_ID:'t3',...(host==='herdr' ?
    {HERDR_ENV:'1',HERDR_SOCKET_PATH:'test',HERDR_PANE_ID:'w1:p3'} : {})};
  const stdout = execFileSync(process.execPath,['--input-type=module','-e',`
    import extension from './integrations/pi/herdr-tasks.js';
    import fs from 'node:fs';
    const events = new Map();
    extension({on:(name,fn)=>events.set(name,fn)});
    for (const [type,leaf,mode='tui'] of [['session_start','skip','rpc'],['session_start','aaaaaaaa'],
      ['session_tree','bbbbbbbb'],['agent_start','bbbbbbbb'],['agent_settled','cccccccc'],['session_shutdown']]) {
      await events.get(type)({type},{mode,sessionManager:{getSessionId:()=>'synthetic',
        getSessionFile:()=>'/private/example.jsonl',getLeafId:()=>leaf}});
    }
    console.log(fs.readFileSync(process.env.HOME+'/calls','utf8').replaceAll(':'+process.pid+':',':PID:'));
  `],{env,encoding:'utf8'});
  const lines = stdout.trim().split('\n');
  assert.equal(lines.length,5);
  assert.doesNotMatch(stdout,/private|skip|example/);
  for (const [i,leaf] of ['aaaaaaaa','bbbbbbbb','','cccccccc'].entries())
    assert.ok(lines[i].endsWith('tasks_pi=synthetic:PID:'+leaf));
  assert.ok(lines[4].endsWith(host==='herdr'?'--clear-token tasks_pi':'tasks_pi='));
});
