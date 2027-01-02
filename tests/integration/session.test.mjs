import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decode, rowsFor } from '../../herdr-app/tasks/model.js';
import { View } from '../../herdr-tui/tasks/view.mjs';

const session = n=>'00000000-0000-0000-0000-00000000000'+n;
const quote = x=>"'"+x.replaceAll("'","''")+"'";
const cwd = "/work/reviewer’s 'project'";

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(),'herdr-sessions-'));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  mkdirSync(join(home,'sessions'));
  const db = join(home,'state_5.sqlite');
  const sql = text => execFileSync('sqlite3',['-init','/dev/null',db,text]);
  sql('CREATE TABLE threads(id, name, title, rollout_path, archived, cwd, updated_at_ms)');
  for (const n of [1,2]) {
    const file = join(home,'sessions','rollout-'+session(n)+'.jsonl');
    const rows = [
      {type:'event_msg',payload:{type:'task_started',turn_id:'turn'+n}},
      {type:'response_item',payload:{type:'message',content:'private'}},
      {type:'response_item',payload:{type:'function_call',name:'update_plan',call_id:'plan',arguments:
        JSON.stringify({plan:[{step:'Task '+n,status:'in_progress'}]})}},
      {type:'response_item',payload:{type:'function_call_output',call_id:'plan',output:'Plan updated'}},
    ];
    writeFileSync(file,rows.map(r=>JSON.stringify(r)).join('\n')+'\n');
    sql('INSERT INTO threads VALUES ('+[quote(session(n)),'NULL',quote('Review '+n),quote(file),0,quote(cwd),n].join(',')+')');
  }
  const read = (...args)=>JSON.parse(execFileSync(process.execPath,['bin/tasks.mjs','read','--source','codex',
    '--terminal','term_example','--cwd',cwd,...args],{env:{HOME:home,CODEX_HOME:home,PATH:process.env.PATH}}));
  return {read,home,sql};
}

test('sessions with a shared cwd match the current title or an explicit ID, never recency',t=>{
  const {read,sql} = fixture(t);
  assert.equal(read().session,null);
  assert.equal(read('--title','⠼ Review 1 | project').session,session(1));
  sql("UPDATE threads SET title='Review 1'");
  assert.equal(read('--title','Review 1').session,null);
  assert.equal(read('--session',session(2)).session,session(2));
  assert.equal(read('--session','../invalid').session,null);
});

test('Codex action prompts retain a unique title match and preserve ambiguity', t => {
  const {read,sql} = fixture(t);
  for (const marker of ['[ ! ]', '[ . ]']) {
    const title = marker + ' Action Required | Review 1 | project';
    assert.equal(read('--title',title).session,session(1));
  }
  assert.equal(read('--title','Unknown | Review 1 | project').session,null);
  sql("UPDATE threads SET title='Review 1'");
  assert.equal(read('--title','[ ! ] Action Required | Review 1 | project').session,null);
});

test('CLI to both clients preserves state through fresh reads with no new files',t=>{
  const {read,home} = fixture(t);
  const inventory = ()=>readdirSync(home,{recursive:true}).map(f=>f==='sessions'?f:readFileSync(join(home,f)).toString('base64'));
  const before = inventory();
  const tui = new View();
  for (const n of [1,2,1]) {
    const data = read('--session',session(n),'--status','blocked');
    assert.ok(!JSON.stringify(data).includes('private'));
    const app = rowsFor(decode({code:0,stdout:JSON.stringify(data)},{}),'Active');
    tui.update(data);
    assert.equal(app[0].outcome,'waiting');
    assert.equal(tui.rows[0].step.text,'Task '+n);
    assert.equal(tui.rows[0].step.text,app[0].step.text);
  }
  assert.deepEqual(inventory(),before);
});

test('late attachment observes a planless Codex turn without exposing any raw content', t => {
  const {read,home} = fixture(t);
  const file = join(home,'sessions','rollout-'+session(1)+'.jsonl');
  const msg = (type,extra={}) => ({type:'event_msg',payload:{type,turn_id:'demo',...extra}});
  const rows = [
    msg('task_started'),
    {type:'response_item',payload:{type:'function_call',name:'exec_command',call_id:'a',arguments:JSON.stringify({cmd:'npm test -- private',justification:'Verify the preview.'})}},
  ];
  const tui = new View();
  function snapshot() {
    writeFileSync(file,rows.map(r => JSON.stringify(r)).join('\n')+'\n');
    const data = read('--session',session(1));
    assert.doesNotMatch(JSON.stringify(data),/private/);
    assert.deepEqual(data.plans,[]);
    const app = decode({code:0,stdout:JSON.stringify(data)},{});
    assert.deepEqual(app.turn,data.turn);
    assert.deepEqual(rowsFor(app,'Active'),[]);
    tui.update(data);
    assert.equal(tui.rows.length,0);
    return tui.render(60,15,'t1',false).join('\n');
  }
  assert.doesNotMatch(snapshot(),/Recent activity|npm test · Started/);
  rows.push({...msg('item_completed',{item:{id:'a',type:'CommandExecution',status:'failed',command:['private'],aggregated_output:'private'}}),timestamp:'2026-02-15T15:04:03.000Z'},
    msg('token_count',{info:{last_token_usage:{total_tokens:32}}}));
  const live = snapshot();
  assert.match(live,/Turn · Working/);
  assert.doesNotMatch(live,/Recent activity|npm test · Failed/);
  assert.match(live,/32 tokens/);
  assert.doesNotMatch(live,/Verify the preview/);
  tui.key('return');
  assert.match(snapshot(),/npm test · Failed.*Verify the preview/s);
  assert.doesNotMatch(snapshot(),/Recent activity/);
  tui.key('escape');
  assert.match(live,/Latest · \d\d:\d\d:03/);
  assert.doesNotMatch(live,/Started|Waiting for plan|0\/0/);
  rows.push(msg('task_complete',{last_agent_message:'private'}));
  assert.match(snapshot(),/Turn · Completed/);
  rows.push(msg('task_started',{turn_id:'new'}));
  assert.doesNotMatch(snapshot(),/Failed|32 tokens|Completed|Latest/);
  tui.update(read('--session',session(2)));
  assert.doesNotMatch(tui.render(60,15,'t2',false).join('\n'),/Command|32 tokens/);
});

test('a marked progress message reaches both clients without exposing adjacent prose',t=>{
  const {home,read} = fixture(t);
  const file = join(home,'sessions','rollout-'+session(1)+'.jsonl');
  const update = text => ({type:'event_msg',payload:{type:'item_completed',turn_id:'demo',
    item:{type:'AgentMessage',phase:'commentary',content:[{type:'Text',text}]}}});
  const rows = [
    {type:'event_msg',payload:{type:'task_started',turn_id:'demo'}},
    update('private'),
    update('**Herdr Tasks**\n\n- [x] Prepare data\n- [>] Check both clients'),
    update('private follow-up')
  ];
  writeFileSync(file,rows.map(r=>JSON.stringify(r)).join('\n'));
  const snapshot = read('--session',session(1));
  const stdout = JSON.stringify(snapshot);
  assert.doesNotMatch(stdout,/private|Herdr Tasks/);
  const app = rowsFor(decode({code:0,stdout},{}),'Active');
  assert.equal(app.length,2);
  assert.equal(app[1].current,true);
  const tui = new View();
  tui.update(snapshot);
  assert.match(tui.render(64,15,'demo',false).join('\n'),/› ◉ Check both clients/);
});

test('session lists survive restart and large later turns and stay isolated across terminals',t=>{
  const {home,read} = fixture(t);
  const file = join(home,'sessions','rollout-'+session(1)+'.jsonl');
  const msg = (type,turn_id,extra={})=>JSON.stringify({type:'event_msg',payload:{type,turn_id,...extra}});
  const first = readFileSync(file,'utf8').replace('in_progress','completed');
  const later = [msg('task_complete','turn1'),msg('task_started','followup'),
    JSON.stringify({type:'response_item',payload:{type:'message',content:'private'.repeat(350000)}}),
    msg('item_completed','followup',{item:{type:'CommandExecution',id:'c',status:'completed'}})];
  writeFileSync(file,first+later.join('\n')+'\n');
  const tui=new View();
  for (const n of [1,2,1]) {
    const data=read('--session',session(n));
    assert.equal(data.plans.length,1);
    assert.equal(data.plans[0].outcome,n===1?'finished':'active');
    assert.equal(data.turn.status,'Working');
    const rows=rowsFor(decode({code:0,stdout:JSON.stringify(data)},{}),'Latest');
    assert.equal(rows[0].step.text,'Task '+n);
    tui.update(data);
    assert.equal(tui.rows[0].step.text,'Task '+n);
    assert.doesNotMatch(tui.render(60,15,'t1',false).join('\n'),/Command · Completed|private/);
  }
});

test('marked checklists span read boundaries and older activity stays out of the feed',t=>{
  const {home,read}=fixture(t);
  const file=join(home,'sessions','rollout-'+session(1)+'.jsonl');
  const start=JSON.stringify({type:'event_msg',payload:{type:'task_started',turn_id:'demo'}});
  const update=JSON.stringify({type:'event_msg',payload:{type:'item_completed',turn_id:'demo',
    item:{type:'AgentMessage',id:'a',phase:'commentary',content:[{type:'Text',text:'**Herdr Tasks**\n\n- [x] Check café'}]}}});
  const pad=' '.repeat(1024*1024-start.length-2-Buffer.byteLength(update.split('é')[0])-1);
  writeFileSync(file,[start,pad,update,' '.repeat(1024*1024+20),''].join('\n'));
  const data=read('--session',session(1));
  assert.equal(data.plans[0].steps[0].text,'Check café');
  assert.deepEqual(data.turn.events,[]);
});

test('two explicit parents reach both clients in the same checklist',t=>{
  const {home,read} = fixture(t);
  const file = join(home,'sessions','rollout-'+session(1)+'.jsonl');
  const text = '**Herdr Tasks**\n\n- [x] Desktop\n- [x] Terminal\n- [>] Verify [after 2, 1]';
  const rows = [
    {type:'event_msg',payload:{type:'task_started',turn_id:'demo'}},
    {type:'event_msg',payload:{type:'item_completed',turn_id:'demo',
      item:{type:'AgentMessage',phase:'commentary',content:[{type:'Text',text}]}}}
  ];
  writeFileSync(file,rows.map(r=>JSON.stringify(r)).join('\n'));
  const snapshot = read('--session',session(1));
  const app = rowsFor(decode({code:0,stdout:JSON.stringify(snapshot)},{}),'Latest');
  assert.deepEqual(app[2].step.dependsOn,[1,2]);
  assert.equal(app[2].step.text,'Verify');
  const tui = new View();
  tui.update(snapshot);
  tui.key('g');
  assert.match(tui.render(48,14,'demo',false).join('\n'),/#3 ← #1, #2 · ◉ Verify/);
  tui.key('return');
  assert.match(tui.render(48,14,'demo',false).join('\n'),/After #1, #2/);
});

test('invalid or ambiguous links remain literal and numbering resets in every plan', async ()=>{
  const {view} = await import('../../core/tasks/view.mjs');
  const labels = ['Self [after 1]','Zero [after 0]','Later [after 5]','Twice [after 1,1]',
    'Text [after 1] here','Three [after 3,1,2]'];
  const plan = {id:'demo',outcome:'active',steps:labels.map(text=>({text,status:'pending'}))};
  const {plans} = view({plans:[plan,plan]});
  for (const {steps} of plans) {
    assert.deepEqual(steps.slice(0,5).map(s=>s.text),labels.slice(0,5));
    assert.ok(steps.slice(0,5).every(s=>!s.dependsOn));
    assert.deepEqual(steps[5].dependsOn,[1,2,3]);
  }
});

test('CLI uses the exact linked Pi child only until disconnect or a Codex plan arrives',t=>{
  const {home}=fixture(t);
  const owner=session(1), child=session(2);
  const file=join(home,'sessions','rollout-'+owner+'.jsonl');
  const native=readFileSync(file);
  writeFileSync(file,JSON.stringify({type:'event_msg',payload:{type:'task_started',turn_id:'turn1'}})+'\n');
  writeFileSync(join(home,'child_'+child+'.jsonl'),[
    {type:'session',id:child,version:3},
    {type:'message',id:'aaaaaaaa',parentId:null,message:{role:'assistant',content:[{type:'toolCall',id:'add',name:'todo'}]}},
    {type:'message',id:'bbbbbbbb',parentId:'aaaaaaaa',message:{role:'toolResult',toolName:'todo',toolCallId:'add',isError:false,
      details:{todos:[{id:1,text:'[Build] Child task',done:false}]}}},
  ].map(row=>JSON.stringify(row)).join('\n')+'\n');
  writeFileSync(join(home,'hc'),'#!/bin/sh\ncase "$2" in t5) echo "$PARENT";; t6) echo "$CHILD";; *) exit 1;; esac\n',{mode:0o755});
  const parent={address:'t5',state:'live',status:{app:'codex',state:'working'},labels:{tasks_from:owner+':t6:'+child}};
  const pi={address:'t6',parent:'t5',state:'live',foreground:{name:'node',pid:process.pid},
    status:{app:'pi',state:'blocked'},labels:{tasks_pi:child+':'+process.pid+':bbbbbbbb'}};
  function poll(extra={}) {
    const data=JSON.parse(execFileSync(process.execPath,['bin/tasks.mjs','read','--terminal','t5','--session',owner],{
      env:{HOME:home,CODEX_HOME:home,PI_CODING_AGENT_SESSION_DIR:home,PATH:home+':'+process.env.PATH,
        PARENT:JSON.stringify(parent),CHILD:JSON.stringify({...pi,...extra})}}));
    assert.equal(data.session,owner);
    assert.equal(data.source,'codex');
    assert.equal(data.turn.status,'Working');
    return data;
  }
  const linked=poll();
  assert.equal(linked.tracker,'t6');
  assert.equal(linked.plans[0].steps[0].text,'Child task');
  for (const extra of [{state:'finished'},{agent_session:{agent:'pi',kind:'id',value:session(3)}},
    {labels:{tasks_pi:child+':'+process.ppid+':bbbbbbbb'}}]) {
    const lost=poll(extra);
    assert.deepEqual(lost.plans,[]);
    assert.equal(lost.tracker,undefined);
  }
  writeFileSync(file,native);
  const own=poll();
  assert.equal(own.tracker,undefined);
  assert.equal(own.plans[0].steps[0].text,'Task 1');
});
