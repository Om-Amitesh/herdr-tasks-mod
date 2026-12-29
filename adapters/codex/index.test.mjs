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
    assert.equal(parse([start,write([task('x')]),ack('A',output)]).state,'waiting');
  }
  assert.equal(parse([...initial,write([]),ack('A','error')]).plans[0].steps.length,2);
  assert.equal(parse([start,write([task('x')]),ack('B')]).state,'waiting');
  assert.equal(parse([...initial,write([]),ack()]).plans.length,0);
  assert.equal(parse([...initial,event('task_started',{turn_id:'new'})]).plans.length,0);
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
  assert.equal(parse(initial.slice(1),opts).state,'waiting');
  assert.equal(parse([stamp(initial[1],'T'),stamp(ack(),'old')],opts).state,'waiting');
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
