import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { view } from '../../core/tasks/view.mjs';

const id = n => '00000000-0000-4000-8000-00000000000'+n;
const snapshot = steps => view({source:'pi', state:'ready', session:id(1),
  plans:[{id:'tasks',outcome:'active',steps:steps.map((text,i)=>({text,status:'pending',todoId:i+1}))}],
  turn:{status:'active',tokens:4,events:[]}});

test('Pi stage labels compose with graph links, retaining plain or malformed titles',()=>{
  const data = snapshot(['[QA] Test App','[QA] Test TUI','[Review] Publish [after 1,2]','Plain','[] Bad','[Only]']);
  const steps = data.plans[0].steps;
  assert.deepEqual(steps.map(s=>s.stage),['QA','QA','Review',undefined,undefined,undefined]);
  assert.deepEqual(steps.map(s=>s.text),['Test App','Test TUI','Publish','Plain','[] Bad','[Only]']);
  assert.equal(steps[2].todoId,3);
  assert.deepEqual(steps[2].dependsOn,[1,2]);
  assert.equal(data.turn.status,'Working');
  assert.equal(data.turn.tokens,4);
});

test('desktop resolves only the matching live Pi binding, respects explicit pins and branch switches',t=>{
  const home=mkdtempSync(join(tmpdir(),'pi-host-'));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const dir=join(home,'.pi/agent/sessions/--same--');
  mkdirSync(dir,{recursive:true});
  const line=(i,parentId,message)=>({id:i,parentId,type:'message',message});
  for (const n of [1,2]) {
    const entries=[{type:'session',version:3,id:id(n),cwd:'/same',timestamp:'2026-01-02T03:04:05.000Z'},
      line('00000001',null,{role:'user',content:'private'}),
      line('00000002','00000001',{role:'assistant',stopReason:'toolUse',content:[{type:'toolCall',id:'call1',name:'todo',arguments:{action:'add'}}]}),
      line('00000003','00000002',{role:'toolResult',toolCallId:'call1',toolName:'todo',isError:false,details:{
        action:'add',nextId:2,todos:[{id:1,text:'[QA] Check '+n,done:false}]}}),
      line('00000004','00000001',{role:'assistant',stopReason:'stop',content:[]})];
    writeFileSync(join(dir,'2026-01-02T03-04-05-000Z_'+id(n)+'.jsonl'),entries.map(e=>JSON.stringify(e)).join('\n')+'\n');
  }
  writeFileSync(join(home,'hc'),'#!/bin/sh\nprintf "%s" "$FIXTURE"\n',{mode:0o755});
  function read(binding,...args) {
    const info={address:'t4',state:'live',cwd:'/same',status:{app:'pi',state:'working'},
      foreground:{name:'node',pid:process.pid},labels:{tasks_pi:binding}};
    const result=execFileSync(process.execPath,['bin/tasks.mjs','read','--terminal','t4',...args],
      {env:{HOME:home,PATH:home+':'+process.env.PATH,FIXTURE:JSON.stringify(info)}});
    assert.doesNotMatch(result.toString(),/private|call1/);
    return JSON.parse(result);
  }
  for(const n of [1,2,1]) {
    const d=read(id(n)+':'+process.pid+':00000003');
    assert.equal(d.session,id(n));
    assert.equal(d.plans[0].steps[0].text,'Check '+n);
  }
  const root=read(id(1)+':'+process.pid+':root');
  assert.equal(root.state,'ready');
  assert.deepEqual(root.plans,[]);
  assert.equal(read(id(1)+':'+process.pid+':00000004').plans.length,0);
  for (const binding of [undefined,'invalid',id(1)+':999999999:00000003'])
    assert.equal(read(binding).plans.length,0);
  assert.equal(read(id(1)+':'+process.pid+':00000003','--session','pi:'+id(2)).session,id(2));
});

test('only a named direct Pi child can supply a plan to its exact Codex session', async t=>{
  const home=mkdtempSync(join(tmpdir(),'pi-link-'));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  writeFileSync(join(home,'hc'),'#!/bin/sh\nprintf "%s" "$CHILD"\n',{mode:0o755});
  const child={address:'t6',parent:'t5',state:'live',foreground:{name:'node',pid:process.pid},
    status:{app:'pi',state:'working'},labels:{tasks_pi:id(2)+':'+process.pid+':aaaaaaaa'}};
  const ref=id(1)+':t6:'+id(2);
  function linked(tracker,owner,extra={}) {
    const code="import {linkedPi} from './core/sessions/terminal.mjs';console.log(JSON.stringify(await linkedPi({terminal:'t5',tracker:process.env.REF},process.env.OWNER) ?? null))";
    const env={REF:tracker,OWNER:owner,HOME:home,PATH:home,CHILD:JSON.stringify({...child,...extra})};
    return JSON.parse(execFileSync(process.execPath,['--input-type=module','-e',code],{env}));
  }
  assert.equal(linked(ref,id(1)).session,id(2));
  assert.equal(linked(ref,id(1)).leaf,'aaaaaaaa');
  assert.equal(linked(ref,id(3)),null);
  assert.equal(linked(ref,id(1),{parent:'t8'}),null);
  assert.equal(linked(ref,id(1),{labels:{tasks_pi:id(3)+':'+process.pid+':aaaaaaaa'}}),null);
  assert.equal(linked(ref,id(1),{state:'finished'}),null);
});
