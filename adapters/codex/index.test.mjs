import test from 'node:test';
import assert from 'node:assert/strict';
import {matches, parseEvents} from './index.mjs';
import {view} from '../../core/tasks/view.mjs';

const event = (type,extra={}) => JSON.stringify({type:'event_msg',payload:{type,turn_id:'T',...extra}});
const item = payload => JSON.stringify({type:'response_item',payload});
const start = event('task_started');
const task = (step,status='pending') => ({step,status});
const write = (plan,id='A') => item({type:'function_call',name:'update_plan',call_id:id,arguments:JSON.stringify({plan})});
const ack = (id='A',output='Plan updated') => item({type:'function_call_output',call_id:id,output});
const initial = [start,write([task('read','completed'),task('test','in_progress')]),ack()];
const parse = (lines,opts) => view(parseEvents(lines,'session',opts));

test('accept only acknowledged calls and keep the prior plan through a failed edit',()=>{
  for (const output of ['unsupported call: update_plan','Plan updated?','']) {
    assert.equal(parse([start,write([task('x')]),ack('A',output)]).plans.length,0);
  }
  assert.equal(parse([...initial,write([]),ack('A','error')]).plans[0].steps.length,2);
  assert.equal(parse([start,write([task('x')]),ack('B')]).plans.length,0);
  assert.equal(parse([...initial,write([]),ack()]).plans.length,0);
  assert.equal(parse([...initial,event('task_started',{turn_id:'new'})]).plans[0].outcome,'incomplete');
});

test('new order, removal and addition replace previous state without retaining unrelated content',()=>{
  const result = parse([...initial,'{',write([task('test'),task('add')]),ack(),
    item({type:'function_call',name:'skill',arguments:'{"name":"lint","extra":"private"}'})]);
  assert.deepEqual(result.plans[0].steps.map(s=>s.text),['test','add']);
  assert.deepEqual(result.skills,[{name:'lint',action:'invoked'}]);
  assert.ok(result.plans[0].steps.every(s=>!s.skills.length));
  assert.ok(!JSON.stringify(result).includes('private'));
});

test('turn outcome never rewrites reported step progress',()=>{
  for (const [end,outcome] of [[event('turn_aborted'),'interrupted'],[event('turn_failed'),'failed'],
    [event('turn_aborted',{reason:'cancelled'}),'cancelled'],[event('task_complete'),'incomplete'],
    [event('error'),'active']]) {
    const plan = parse([...initial,end]).plans[0];
    assert.equal(plan.outcome,outcome);
    assert.equal(plan.steps[1].status,'inProgress');
  }
  assert.equal(parse(initial,{status:'blocked'}).plans[0].outcome,'waiting');
  assert.equal(parse([start,write([task('ok','completed')]),ack(),event('task_complete')]).plans[0].outcome,'finished');
});

test('large turns require a matching stamped call and response',()=>{
  const opts = {partial:true,indexed:{turn_id:'T',status:'completed'}};
  const stamp = (line,turn_id) => item({...JSON.parse(line).payload,internal_chat_message_metadata_passthrough:{turn_id}});
  assert.equal(parse(initial.slice(1),opts).plans.length,0);
  assert.equal(parse([stamp(initial[1],'T'),stamp(ack(),'old')],opts).plans.length,0);
  assert.equal(parse(initial.slice(1).map(line=>stamp(line,'T')),opts).plans[0].outcome,'incomplete');
});

test('Codex titles account for spinner and truncation but reject generic short prefixes',()=>{
  assert.ok(matches('⠏ Test protocol | example','Test protocol'));
  assert.ok(matches('Check integration results... | example','Check integration results now'));
  assert.ok(!matches('Check...','Check integration'));
});

test('thousand step plan retains order and strips control sequences',()=>{
  const steps = Array.from({length:1000},(_,i)=>task('task '+i+'\u001b'));
  const result = parse([start,write(steps),ack()]);
  assert.equal(result.plans[0].steps[999].text,'task 999');
});

test('reported tool results win over duplicate calls and unclassified output',()=>{
  const call = item({type:'function_call',call_id:'x',name:'exec_command',arguments:'private'});
  const end = event('item_completed',{item:{type:'CommandExecution',id:'x',status:'failed',command:['private']}});
  const tool = item({type:'custom_tool_call',call_id:'y',name:'private',input:'private'});
  const result = parse([start,call,end,call,ack('x','private'),tool,
    item({type:'custom_tool_call_output',call_id:'y',output:'private'}),
    event('item_completed',{item:{type:'UserMessage',id:'z',content:'private'}}),
    event('token_count',{info:{last_token_usage:{total_tokens:-10}}})]);
  assert.deepEqual(result.turn,{status:'Working',events:['Tool · Returned','Command · Failed'],details:[{},{title:'exec_command'}]});
  assert.ok(!JSON.stringify(result).includes('private'));
  assert.deepEqual(result.plans,[]);
});

test('large turns do not inherit unstamped or mismatched activity',()=>{
  const opts = {partial:true,indexed:{turn_id:'T',status:'completed'}};
  const completed = turn_id => event('item_completed',{turn_id,item:{type:'FileChange',id:'x',status:'completed'}});
  const stale = [completed('old'),completed(undefined),event('token_count',{turn_id:undefined,info:{last_token_usage:{total_tokens:200}}})];
  assert.deepEqual(parse(stale,opts).turn,{status:'Completed',events:[]});
  assert.deepEqual(parse([...stale,completed('T')],opts).turn.events,['File edit · Completed']);
  assert.equal(parse(stale,{partial:true}).turn,undefined);
});

test('five latest items stay independent of the checklist and turn outcome',()=>{
  const events = Array.from({length:8},(_,i)=>event('item_completed',{
    item:{type:'CommandExecution',id:String(i),status:'completed'}}));
  const data = parse([...initial,...events,event('task_complete')]);
  assert.equal(data.turn.events.length,5);
  assert.equal(data.turn.status,'Completed');
  assert.equal(data.plans[0].outcome,'incomplete');
  assert.equal(parse([start],{status:'blocked'}).turn.status,'Waiting');
  assert.equal(parse([start,event('turn_aborted')]).turn.status,'Interrupted');
  assert.equal(parse([start,event('turn_aborted',{reason:'cancelled'})]).turn.status,'Cancelled');
  assert.equal(parse([start,event('turn_failed')]).turn.status,'Failed');
});

const checklist = '**Herdr Tasks**\n\n- [x] Read docs\n- [>] Test clients\n- [ ] Check CI';
const message = (text=checklist, fields={}, turn_id='T') => event('item_completed',{turn_id,
  item:{type:'AgentMessage',phase:'commentary',id:'a',content:[{type:'Text',text}],...fields}});

test('explicit commentary replaces a checklist and survives a follow-up',()=>{
  const marked = message();
  const update = message('**Herdr Tasks**\n\n- [x] Check CI');
  assert.deepEqual(parse([start,marked]).plans[0].steps.map(s=>[s.text,s.status]),
    [['Read docs','completed'],['Test clients','inProgress'],['Check CI','pending']]);
  const done = parse([start,marked,update,event('task_complete')]).plans[0];
  assert.equal(done.outcome,'finished');
  assert.deepEqual(done.steps.map(s=>s.text),['Check CI']);
  assert.equal(parse([start,marked,event('task_started',{turn_id:'new'})]).plans.length,1);
  const opts = {partial:true,indexed:{turn_id:'T',status:'inProgress'}};
  assert.equal(parse([marked],opts).plans.length,1);
  assert.equal(parse([message(checklist,{},'old')],opts).plans.length,0);
});

test('acknowledged native plans take priority in either order, including clears',()=>{
  for (const lines of [[...initial,message()],[start,message(),...initial.slice(1)]])
    assert.deepEqual(parse(lines).plans[0].steps.map(s=>s.text),['read','test']);
  assert.equal(parse([start,message(),write([]),ack(),message()]).plans.length,0);
  assert.equal(parse([start,message(),write([]),ack('A','unsupported call: update_plan')]).plans.length,1);
});

test('never infer checklists from unrelated messages, tools or malformed blocks',()=>{
  for (const line of [message(checklist,{type:'UserMessage'}),message(checklist,{phase:'final_answer'}),
    message(checklist,{questions:[]}),message(checklist,{content:[{type:'Text',text:checklist},{type:'Text',text:'private'}]}),
    message('private\n'+checklist),message(checklist+'\nprivate'),message('- [ ] private'),
    message(checklist+'\n- [>] private'),message(checklist+'\n- [ ] private\x1b'),
    message(checklist+'\n- [ ] '+ 'x'.repeat(241)),message(checklist,{},null),
    item({type:'function_call_output',output:checklist}),event('item_started',{item:JSON.parse(message()).payload.item})]) {
    const data = parse([start,line]);
    assert.deepEqual(data.plans,[]);
    assert.doesNotMatch(JSON.stringify(data),/private|Test clients/);
  }
});

test('later turns keep finished and interrupted checklists without leaking old turn activity',()=>{
  const lines=[...initial,event('turn_aborted'),event('task_started',{turn_id:'B'}),
    write([task('ship','completed')]),ack(),event('task_complete',{turn_id:'B'}),
    event('task_started',{turn_id:'C'}),item({type:'function_call',name:'exec_command',call_id:'new'})];
  const data=parse(lines);
  assert.deepEqual(data.plans.map(p=>[p.id,p.outcome]),[['B','finished'],['T','interrupted']]);
  assert.deepEqual(data.turn,{status:'Working',events:['Command · Started'],details:[{title:'exec_command'}]});
  assert.deepEqual(parse([...lines,write([]),ack()]).plans,[]);
  assert.deepEqual(parse([...lines,write([]),ack('A','failed')]).plans,data.plans);
});

test('a later explicit list can update an earlier native list without duplicating it',()=>{
  const data=parse([...initial,event('task_complete'),event('task_started',{turn_id:'B'}),
    message('**Herdr Tasks**\n\n- [x] read\n- [x] test',{},'B'),event('task_complete',{turn_id:'B'})]);
  assert.deepEqual(data.plans.map(p=>[p.id,p.outcome]),[['B','finished']]);
});

test('session history retains the most recent 32 distinct lists and isolates pending calls',()=>{
  const lines=[];
  for (let i=1;i<=35;i++) lines.push(event('task_started',{turn_id:String(i)}),
    write([task(String(i),'completed')]),ack(),event('task_complete',{turn_id:String(i)}));
  lines.push(write([task('unacknowledged')]),event('task_started',{turn_id:'next'}),ack());
  const data=parse(lines);
  assert.equal(data.plans.length,32);
  assert.equal(data.plans[0].steps[0].text,'35');
  assert.equal(data.plans.at(-1).steps[0].text,'4');
});

test('command details retain the reported justification and outcome without raw arguments',()=>{
  const call = item({type:'function_call',name:'exec_command',call_id:'check',
    arguments:JSON.stringify({cmd:'git status --short /private/work',justification:'Verify the checkout is clean.'})});
  const end = event('item_completed',{item:{type:'CommandExecution',id:'check',status:'completed',
    command:['/bin/zsh','-lc','git status --short /private/work'],exit_code:0,duration:{secs:1,nanos:250000000},
    cwd:'/private/work',aggregated_output:'private'}});
  const data=parse([start,call,end,ack('check','private')]);
  assert.deepEqual(data.turn.details,[{title:'git status',why:'Verify the checkout is clean.',exitCode:0,durationMs:1250}]);
  assert.doesNotMatch(JSON.stringify(data),/private|--short/);
});

test('command previews and explicit explanations fail closed on sensitive input',()=>{
  const cases = [
    ['export TMP=private; set -e; git diff -- private','git diff'],
    ['npm test -- --token private','npm test'],['gh pr checks 45','gh pr checks'],
    ['git -C /private/project diff','git'], ['echo private','Shell command'],
    ['KEY=private npm run build','npm run build'],['python3 -c "private"','python3'],
    ['curl -H "Authorization: Bearer private" https://private.example','curl'],
    ['/private/tool private','Shell command']
  ];
  for (const [cmd,title] of cases) {
    for (const justification of ['Read /private/data','Use token private','Email private@example.com','\x1bprivate','private'.repeat(40)]) {
      const data=parse([start,item({type:'function_call',name:'exec_command',call_id:'x',
        arguments:JSON.stringify({cmd,justification})})]);
      assert.equal(data.turn.details[0].title,title);
      assert.equal(data.turn.details[0].why,undefined);
      assert.doesNotMatch(JSON.stringify(data),/private/);
    }
  }
});

test('tool previews identify Codex tools without copying inputs or inferring reasons',()=>{
  const data=parse([start,item({type:'custom_tool_call',name:'exec',input:'private',call_id:'a'}),
    item({type:'custom_tool_call_output',call_id:'a',output:'private'}),
    event('item_completed',{item:{type:'AgentMessage',id:'m',phase:'commentary',content:[{type:'Text',text:'private'}]}})]);
  assert.deepEqual(data.turn.details.map(d=>d.title),['Progress update','functions.exec']);
  assert.doesNotMatch(JSON.stringify(data),/private|why/);
});
