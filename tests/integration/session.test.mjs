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
