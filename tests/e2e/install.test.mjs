import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function temp(t) {
  const home = mkdtempSync(join(tmpdir(),'tasks $& '));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const app = join(home,'desktop');
  const env = {HOME:home, PATH:home+':'+process.env.PATH, HERDR_APP_HOME:app};
  const run = (...args)=>execFileSync('./install.sh',args,{env,stdio:'pipe'});
  const remove = ()=>execFileSync('./uninstall.sh',{env,stdio:'pipe'});
  const main = join(app,'layouts/main.json');
  mkdirSync(join(app,'layouts'),{recursive:true});
  writeFileSync(main,'{"type":"row","children":[]}');
  return {home,app,main,run,remove};
}

test('desktop install is repeatable, preserves edits and removes only managed files',t=>{
  const {home,app,main,run,remove} = temp(t);
  const custom = join(app,'layouts/tasks.json');
  const code = join(app,'mods/tasks/main.js');
  const toggle = join(app,'mods/tasks-toggle');
  run('--app');
  const activity = join(home,'.local/share/herdr-tasks/adapters/codex/activity.mjs');
  assert.ok(existsSync(activity));
  const dots = join(app,'mods/tasks/dots.svg');
  assert.equal(readFileSync(dots,'utf8'),readFileSync('herdr-app/tasks/dots.svg','utf8'));
  assert.ok(existsSync(join(toggle,'main.js')));
  assert.equal(JSON.parse(readFileSync(join(toggle,'mod.json'))).place,'none');
  assert.equal(JSON.parse(readFileSync(custom)).floating[0].content.mod,'tasks-toggle');
  assert.ok(readFileSync(code,'utf8').includes(home));
  assert.equal(JSON.parse(readFileSync(custom)).children[0].hidden,true);
  writeFileSync(custom,'{"custom":true}');
  run('--app');
  remove();
  remove();
  assert.equal(readFileSync(custom,'utf8'),'{"custom":true}');
  assert.equal(readFileSync(main,'utf8'),'{"type":"row","children":[]}');
  assert.ok(!existsSync(code));
  assert.ok(!existsSync(dots));
  assert.ok(!existsSync(activity));
  assert.ok(!existsSync(toggle));
});

test('pre-existing personal layout stops installation before any runtime write',t=>{
  const {home,app,run} = temp(t);
  writeFileSync(join(app,'layouts/tasks.json'),'custom');
  assert.throws(()=>run('--app'),/Unmanaged/);
  assert.ok(!existsSync(join(home,'.local/share/herdr-tasks')));
});

test('TUI upgrades keep disabled plugins disabled',t=>{
  const {home,run,remove} = temp(t);
  const state = join(home,'state');
  writeFileSync(join(home,'herdr'),`#!/usr/bin/env node
const fs = require('node:fs'), path = process.env.HOME+'/state';
const [command,root,...args] = process.argv.slice(3);
if (command==='link') fs.writeFileSync(path,JSON.stringify({plugin_id:'herdr.tasks',plugin_root:root,enabled:!args.includes('--disabled')}));
if (command==='unlink') fs.unlinkSync(path);
console.log(JSON.stringify({result:{plugins:fs.existsSync(path)?[JSON.parse(fs.readFileSync(path))]:[]}}));
`,{mode:0o755});
  run('--tui');
  writeFileSync(state,JSON.stringify({...JSON.parse(readFileSync(state)),enabled:false}));
  run('--tui');
  assert.equal(JSON.parse(readFileSync(state)).enabled,false);
  remove();
  assert.ok(!existsSync(state));
});

test('Pi identity extension is opt-in, survives upgrades, and leaves Todo untouched',t=>{
  const {home,run,remove}=temp(t);
  const folder=join(home,'.pi/agent/extensions');
  mkdirSync(folder,{recursive:true});
  const dest=join(folder,'herdr-tasks.js');
  const todo=join(folder,'todo.ts');
  writeFileSync(todo,'existing');
  run('--app');
  assert.equal(existsSync(dest),false);
  run('--app','--pi');
  run('--app');
  assert.equal(readFileSync(dest,'utf8'),readFileSync('integrations/pi/herdr-tasks.js','utf8'));
  remove();
  assert.equal(existsSync(dest),false);
  assert.equal(readFileSync(todo,'utf8'),'existing');
  writeFileSync(dest,'mine');
  assert.throws(()=>run('--app','--pi'),/Unmanaged/);
});
