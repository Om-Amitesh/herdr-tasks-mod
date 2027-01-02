import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { read } from './index.mjs';

const session = '12345678-1234-1234-1234-123456789abc';
const header = {type:'session',version:3,id:session,cwd:'/synthetic'};
const entry = (id,parentId,message) => ({type:'message',id,parentId,timestamp:'2024-01-01T00:00:00.000Z',message});
const assistant = (id,parentId,call='a',name='todo',args={}) => entry(id,parentId,{role:'assistant',timestamp:1000,stopReason:'toolUse',usage:{totalTokens:42},content:[{type:'toolCall',id:call,name,arguments:args}]});
const result = (id,parentId,todos,call='a',extra={}) => entry(id,parentId,{role:'toolResult',timestamp:2250,toolCallId:call,toolName:'todo',isError:false,durationMs:27,details:{todos},...extra});
const one = [{id:1,text:'[Build] synthetic [after 1,2]',done:false}];

test('Pi session reader uses only validated branch snapshots', async t => {
  const home = await mkdtemp(join(tmpdir(),'pi-reader-'));
  const saved = {...process.env};
  for (const key of Object.keys(process.env)) if (/^HERDR/i.test(key) || /^PI_CODING_AGENT/.test(key)) delete process.env[key];
  process.env.HOME = home;
  process.env.HERDR_APP_HOME = join(home,'herdr');
  const root = join(home,'sessions'); process.env.PI_CODING_AGENT_SESSION_DIR = root;
  const dir = join(root,'--synthetic--'); await mkdir(dir,{recursive:true});
  const path = join(dir,`2024_${session}.jsonl`);
  t.after(async()=>{ for (const key of Object.keys(process.env)) delete process.env[key]; Object.assign(process.env,saved); await rm(home,{recursive:true,force:true}); });
  const save = async (...rows)=>writeFile(path,rows.map(x=>JSON.stringify(x)).join('\n')+'\n');
  const get = opts=>read({session,sessionPath:path,...opts});
  await save(header,assistant('a',null),result('b','a',one),assistant('c','b','b'),result('d','c',[{id:2,text:'other',done:true}],'b'));
  let data = await get({leaf:'b'});
  assert.deepEqual(data.plans[0].steps,[{todoId:1,text:one[0].text,status:'pending',skills:[]}]);
  assert.equal(data.plans[0].outcome,'active');
  assert.equal(data.turn.tokens,42);
  assert.equal(data.turn.events[0].detail.durationMs,27);
  assert.equal((await get()).plans[0].outcome,'finished');
  assert.equal((await read({session,cwd:'/wrong'})).plans[0].steps[0].todoId,2);
  assert.equal((await get({leaf:'missing'})).state,'waiting');
  await save(header,assistant('a',null),result('b','a',one),assistant('c','b','b'),result('d','c',[],'b'));
  assert.deepEqual((await get()).plans,[]);
  await save(header,assistant('a',null),result('b','a',one),assistant('c','b','b'),result('d','c',[],'b',{isError:true}),result('e','d',[],'b',{details:{todos:[],error:'bad'}}));
  assert.equal((await get()).plans[0].steps[0].todoId,1);
  await save(header,assistant('a',null),result('b','a',one),{type:'context_edit',id:'c',parentId:'b',targetId:'b',replacement:null});
  assert.equal((await get()).plans[0].steps[0].todoId,1);
  await save(header,assistant('a','missing'),result('b','a',one));
  assert.equal((await get()).state,'waiting');
  await save({...header,id:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'});
  assert.equal((await get()).state,'unsupported');
  await writeFile(path,JSON.stringify(header)+'\n{');
  assert.equal((await get()).state,'waiting');
  await save(header,assistant('a',null),result('b','a',one,'wrong'));
  assert.deepEqual((await get()).plans,[]);
  await save(header,assistant('a',null),result('b','a',one),assistant('c','b','b'),result('d','c',[{id:1,text:'bad',done:'yes'}],'b'),entry('e','d',{role:'user',content:'private'}));
  assert.equal((await get()).plans[0].steps[0].text,one[0].text);
  await save(header,assistant('a',null),result('b','a',one),assistant('c','b','b'),result('d','c',[],'b'),assistant('e','d','c'),result('f','e',[{id:1,text:'resumed',done:false}],'c'));
  assert.equal((await get()).plans[0].steps[0].text,'resumed');
  await save(header,assistant('a',null,'x','bash',{command:'git status --short /private'}),entry('b','a',{role:'toolResult',toolCallId:'x',toolName:'bash',isError:false,timestamp:2250,content:'private'}));
  data = await get({status:'blocked'});
  assert.equal(data.turn.status,'waiting');
  assert.equal(data.turn.events[0].detail.title,'git status');
  assert.doesNotMatch(JSON.stringify(data),/private|--short/);
  const duplicate = join(root,'second'); await mkdir(duplicate);
  await writeFile(join(duplicate,`x_${session}.jsonl`),JSON.stringify(header)+'\n');
  assert.equal((await read({session})).state,'waiting');
  const outside = join(home,`x_${session}.jsonl`); await writeFile(outside,JSON.stringify(header)+'\n');
  const link = join(root,`x_${session}.jsonl`); await symlink(outside,link);
  assert.equal((await get({sessionPath:link})).state,'waiting');
});

test('Pi keeps the latest valid snapshot across chunks and handles tool failures without disclosing output', async t=>{
  const dir=await mkdtemp(join(tmpdir(),'pi-history-'));
  const old=process.env.PI_CODING_AGENT_SESSION_DIR;
  process.env.PI_CODING_AGENT_SESSION_DIR=dir;
  t.after(async()=>{
    if (old === undefined) delete process.env.PI_CODING_AGENT_SESSION_DIR;
    else process.env.PI_CODING_AGENT_SESSION_DIR=old;
    await rm(dir,{recursive:true,force:true});
  });
  const path=join(dir,'many_'+session+'.jsonl');
  const large=Array.from({length:1000},(_,i)=>({id:i+1,text:'[Stage] Task '+i,done:i<807}));
  const lines=[header];
  let parent=null;
  for (let i=0;i<50;i++) {
    lines.push(assistant('a'+i,parent),result('b'+i,'a'+i,large));
    parent='b'+i;
  }
  lines.push(assistant('end',parent,'final','read',{path:'private'}),
    entry('last','end',{role:'toolResult',toolCallId:'final',toolName:'read',isError:true,durationMs:4,content:'private'}));
  await writeFile(path,lines.map(row=>JSON.stringify(row)).join('\n')+'\n');
  const data=await read({session,status:'working'});
  assert.equal(data.plans[0].steps.length,1000);
  assert.equal(data.plans[0].steps.find(s=>s.status==='pending').todoId,808);
  assert.equal(data.turn.events[0].state,'Failed');
  assert.equal(data.turn.events[0].detail.title,'Read file');
  assert.doesNotMatch(JSON.stringify(data),/private/);
});

test('Pi grep and find describe local searches without exposing arguments',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'pi-search-'));
  const old=process.env.PI_CODING_AGENT_SESSION_DIR;
  process.env.PI_CODING_AGENT_SESSION_DIR=dir;
  t.after(async()=>{
    if (old === undefined) delete process.env.PI_CODING_AGENT_SESSION_DIR;
    else process.env.PI_CODING_AGENT_SESSION_DIR=old;
    await rm(dir,{recursive:true,force:true});
  });
  for (const [name,title] of [['grep','Search files'],['find','Find files'],['bash','git status']]) {
    const args={path:'/private/path',pattern:'hiddenQuery',command:'git status --short /private/path'};
    await writeFile(join(dir,'tools_'+session+'.jsonl'),[header,assistant('a',null,'x',name,args)].map(r=>JSON.stringify(r)).join('\n')+'\n');
    const data=await read({session});
    assert.equal(data.turn.events[0].detail.title,title);
    assert.doesNotMatch(JSON.stringify(data),/private|hiddenQuery|--short/);
  }
});
