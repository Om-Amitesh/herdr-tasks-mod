import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, readFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import extension from '../../integrations/pi/herdr-tasks.js';
import { terminalInfo } from '../../core/sessions/terminal.mjs';
import { read } from '../../adapters/pi/index.mjs';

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
      ['session_tree','bbbbbbbb'],['agent_start','bbbbbbbb'],['turn_end','cccccccc'],['agent_settled','dddddddd'],['session_shutdown']]) {
      await events.get(type)({type},{mode,sessionManager:{getSessionId:()=>'synthetic',
        getSessionFile:()=>'/private/example.jsonl',getLeafId:()=>leaf}});
    }
    console.log(fs.readFileSync(process.env.HOME+'/calls','utf8').replaceAll(':'+process.pid+':',':PID:'));
  `],{env,encoding:'utf8'});
  const lines = stdout.trim().split('\n');
  assert.equal(lines.length,5);
  assert.doesNotMatch(stdout,/private|skip|example/);
  for (const [i,leaf] of ['aaaaaaaa','bbbbbbbb','cccccccc','dddddddd'].entries())
    assert.ok(lines[i].endsWith('tasks_pi=synthetic:PID:'+leaf));
  assert.ok(lines[4].endsWith(host==='herdr'?'--clear-token tasks_pi':'tasks_pi='));
});

test('Pi navigation keeps A while B is last on disk, then follows a saved update on A', async t=>{
  const home=mkdtempSync(join(tmpdir(),'pi-tree-'));
  const saved=process.env;
  process.env={HOME:home,PATH:home,HC_TERMINAL_ID:'t3',PI_CODING_AGENT_SESSION_DIR:home};
  t.after(()=>{process.env=saved;rmSync(home,{recursive:true,force:true});});
  writeFileSync(join(home,'hc'),'#!/bin/sh\necho "$3" > "$HOME/label"\n',{mode:0o755});
  const id='00000000-0000-4000-8000-000000000001';
  const path=join(home,'example_'+id+'.jsonl');
  const append=row=>appendFileSync(path,JSON.stringify(row)+'\n');
  const save=(name,parentId,call,leaf)=>{
    append({type:'message',id:call,parentId,message:{role:'assistant',content:[{type:'toolCall',id:call,name:'todo'}]}});
    append({type:'message',id:leaf,parentId:call,message:{role:'toolResult',toolName:'todo',toolCallId:call,
      isError:false,details:{todos:[{id:1,text:name,done:false}]}}});
  };
  append({type:'session',version:3,id});
  append({type:'message',id:'00000001',parentId:null,message:{role:'user'}});
  save('A','00000001','aaaaaaa1','aaaaaaa2');
  save('B','00000001','bbbbbbb1','bbbbbbb2');
  const events=new Map();
  extension({on:(name,fn)=>events.set(name,fn)});
  async function poll(type,leaf) {
    await events.get(type)({type},{mode:'tui',sessionManager:{getSessionId:()=>id,getSessionFile:()=>path,getLeafId:()=>leaf}});
    const binding=readFileSync(join(home,'label'),'utf8').trim().split('=')[1];
    const info=await terminalInfo({source:'pi',pid:process.pid,binding});
    return (await read(info)).plans[0].steps[0].text;
  }
  assert.equal(await poll('session_tree','aaaaaaa2'),'A');
  assert.equal(await poll('agent_start','aaaaaaa2'),'A');
  assert.equal(await poll('agent_settled','aaaaaaa2'),'A');
  assert.equal(await poll('agent_start','aaaaaaa2'),'A');
  save('Updated A','aaaaaaa2','aaaaaaa3','aaaaaaa4');
  assert.equal(await poll('turn_end','aaaaaaa4'),'Updated A');
  assert.equal(await poll('agent_settled','aaaaaaa4'),'Updated A');
});
