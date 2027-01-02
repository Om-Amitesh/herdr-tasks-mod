import { test } from 'node:test'
import assert from 'node:assert/strict'
import { View } from './view.mjs'

const step = (text, status = 'pending', skills = []) => ({ text, status, skills })
const plan = (outcome, steps = [step(outcome)]) => ({ id: outcome, outcome, steps })
const ready = (...plans) => ({ source: 'codex', session: 'one', state: 'ready', plans, skills: [] })
const screen = (view, width = 64, height = 18) => view.render(width, height, 'w1:p3', false).join('\n')

test('filter outcomes without replacing step status', () => {
  const v = new View()
  const outcomes = ['active', 'waiting', 'finished', 'interrupted', 'cancelled', 'failed']
  v.update(ready(...outcomes.map(outcome => plan(outcome, [step(outcome, 'inProgress')]))))
  for (const group of [outcomes.slice(0, 1), outcomes.slice(0, 2), ['finished'], outcomes.slice(3), outcomes]) {
    assert.deepEqual(v.rows.map(row => row.plan.outcome), group)
    assert.equal(screen(v).match(/◉/g).length, group.length)
    v.key('f')
  }
  v.update(ready(plan('finished')))
  assert.match(screen(v), /Latest · List · Finished/)
  v.key('f')
  assert.match(screen(v), /No active tasks/)
  v.key('f')
  assert.match(screen(v), /Finished · 0\/1/)
})

test('compact graph, explicit cancellation, and completed steps in an active plan', () => {
  const v = new View()
  v.update(ready(plan('waiting', [step('a', 'completed'), step('b', 'inProgress'), step('c', 'cancelled'), step('d')])))
  assert.match(screen(v), /Waiting · 1\/4/)
  assert.doesNotMatch(screen(v), /─/)
  assert.match(screen(v), /█+░+ 25%/)
  assert.doesNotMatch(screen(v, 18, 7), /█/)
  v.key('g')
  assert.match(screen(v), /┌─✓ a\n› ├─◉ b\n  ├─− c\n  └─○ d/)
  v.key('down')
  v.key('return')
  assert.match(screen(v), /− Cancelled/)
})

test('activity is scoped, sanitized, and accessible through details', () => {
  const v = new View()
  const data = ready(plan('active', [step('safe\x1b[2J\nline', 'pending',
    [{ name: 'check', action: 'invoked', arguments: 'secret' }]), step('next')]))
  data.skills = [{ name: 'guide', action: 'loaded' }]
  v.update(data)
  v.key('return')
  assert.match(screen(v), /Task skills\ncheck · invoked\n\nSession skills\nguide · loaded/)
  assert.doesNotMatch(screen(v), /secret|\x1b|\nline/)
  v.key('escape')
  v.key('j')
  v.key('return')
  assert.match(screen(v), /No linked skill reported/)
  assert.doesNotMatch(screen(v), /check/)
})

test('track current, pause across reorder, scroll long labels, then resume', () => {
  const v = new View()
  const steps = Array.from({ length: 1000 }, (_, i) => step(String(i)))
  steps[800] = step('now', 'inProgress')
  steps[0] = step('漢'.repeat(180) + 'tail')
  v.update(ready(plan('active', steps)))
  assert.match(screen(v, 22, 8), /› ◉ now/)
  v.key('home')
  v.update(ready(plan('active', [...steps].reverse())))
  assert.equal(v.index, 999)
  v.key('return')
  screen(v, 22, 9)
  v.key('end')
  assert.match(screen(v, 22, 9), /tail/)
  const end = v.offset
  v.key('pageup')
  assert.ok(v.offset < end)
  v.key('pagedown')
  assert.match(screen(v, 22, 9), /tail/)
  v.key('c')
  assert.match(screen(v, 22, 9), /› ◉ now/)
  v.key('home')
  v.update({ ...ready(plan('active', steps)), session: 'two' })
  assert.equal(v.index, 800)
})

test('Pi latest snapshot shows stages, next, explicit dependencies and details', () => {
  const v = new View()
  const steps = [
    { ...step('done', 'completed'), stage: 'Prepare', todoId: 8 },
    { ...step('next'), stage: 'Build', todoId: 9, dependsOn: [1] },
    { ...step('later'), stage: 'Build', dependsOn: [1, 2] },
  ]
  const data = { ...ready(plan('active', steps), plan('finished')), source: 'pi' }
  v.update(data)
  assert.equal(v.filter, 4)
  assert.equal(v.index, 1)
  assert.match(screen(v), /\[Build 0\/2\] next · Up next/)
  assert.doesNotMatch(screen(v), /◉/)
  v.key('g')
  assert.match(screen(v), /#2 ← #1/)
  v.key('return')
  assert.match(screen(v), /Stage · Build\nTodo ID · 9\nAfter #1/)
  v.key('escape')
  v.update({ ...data, plans: [plan('active', [steps[0], { ...steps[1], status: 'inProgress' }, steps[2]])] })
  assert.doesNotMatch(screen(v), /Up next/)
  assert.match(screen(v, 20, 8), /◉/)
  v.key('f')
  assert.equal(v.filter, 0)
})

test('empty states discard prior tasks and expose adapter reasons', () => {
  const v = new View()
  for (const [state, message] of [['disconnected', 'Disconnected'], ['waiting', 'Waiting for plan updates'], ['unsupported', 'Unsupported source']]) {
    v.update(ready(plan('active', [step('private')])))
    v.update({ state, reason: 'Try again' })
    assert.ok(screen(v).includes(message))
    assert.match(screen(v), /Try again/)
    assert.doesNotMatch(screen(v), /private/)
  }
})

test('Pi leaf refresh retains inspection while a UUID switch immediately clears rows', () => {
  const v = new View()
  const one = '00000000-0000-4000-8000-000000000001'
  const two = '00000000-0000-4000-8000-000000000002'
  const select = (id,leaf,pid) => v.select({ terminal:'term_a', source:'pi', binding:id+':'+pid+':'+leaf, pid })
  const data = { ...ready(plan('active',[step('First'),step('Second')])), source:'pi', session:one }
  select(one,'aaaaaaaa',10)
  v.update(data)
  v.key('f')
  v.key('down')
  v.key('return')
  for (const pid of [10,11]) {
    select(one,'bbbbbbbb',pid)
    v.update(data)
    assert.deepEqual([v.filter,v.index,v.detail],[0,1,true])
  }
  select(two,'bbbbbbbb',11)
  assert.equal(v.rows.length,0)
  assert.equal(v.detail,false)
  v.update({...data,session:two})
  assert.deepEqual([v.filter,v.index,v.detail],[4,0,false])
})
