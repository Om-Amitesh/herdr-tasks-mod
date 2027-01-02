import { test } from 'node:test'
import assert from 'node:assert/strict'
import { args, target, pinnedTarget } from './host.mjs'

test('pass terminal identity, source, session, working directory and foreground agent', () => {
  const pane = {
    pane_id: 'w1:p2', terminal_id: 'term_abc', agent: 'Codex', agent_status: 'blocked',
    agent_session: { kind: 'id', agent: 'codex', value: 'abc' },
    terminal_title_stripped: 'A title', cwd: '/root', foreground_cwd: '/root/project',
  }
  const processInfo = { foreground_process_group_id: 12, foreground_processes: [{ name: 'codex', pid: 15 }] }
  assert.deepEqual(args('/a b', target(pane, processInfo)), [
    '/a b/bin/tasks.mjs', 'read', '--terminal', 'term_abc', '--pid', '15', '--source', 'codex',
    '--session', 'abc', '--title', 'A title', '--cwd', '/root/project', '--status', 'blocked',
  ])
})

test('ignore path and mismatched agent references and keep title as data', () => {
  for (const [kind, agent] of [['id', 'codex'], ['path', 'opencode']]) {
    const pane = { terminal_id: 'term_ab', agent: 'opencode', terminal_title: '--help',
      agent_session: { kind, agent, value: 'private' } }
    assert.deepEqual(args('/root', target(pane)), [
      '/root/bin/tasks.mjs', 'read', '--terminal', 'term_ab', '--source', 'opencode', '--title=--help',
    ])
  }
})

test('manual pin overrides foreground source in both directions', () => {
  const codex = '11111111-1111-1111-1111-111111111111'
  assert.equal(pinnedTarget({ agent: 'codex' }, 'ses_one').source, 'opencode')
  assert.equal(pinnedTarget({ agent: 'opencode' }, codex).source, 'codex')
})

test('Pi paths and identities remain scoped to their source and pin', () => {
  const id = '11111111-1111-1111-1111-111111111111'
  const pane = { terminal_id: 'synthetic', agent: 'pi', agent_session: { agent: 'pi', kind: 'path', value: '/tmp/synthetic.jsonl' } }
  assert.deepEqual(args('/root', target(pane)), ['/root/bin/tasks.mjs', 'read', '--terminal', 'synthetic', '--source', 'pi', '--sessionPath', '/tmp/synthetic.jsonl'])
  assert.equal(target({ ...pane, agent_session: { ...pane.agent_session, value: 'relative' } }).sessionPath, undefined)
  assert.equal(target({ ...pane, agent: 'codex' }).sessionPath, undefined)
  assert.equal(target({ ...pane, agent_session: { agent: 'pi', kind: 'id', value: id } }).session, id)
  assert.equal(pinnedTarget(pane, id).source, 'pi')
  assert.equal(pinnedTarget(pane, id).sessionPath, undefined)
  const explicit = pinnedTarget({ ...pane, agent: 'codex' }, 'pi:' + id)
  assert.equal(explicit.source, 'pi')
  assert.equal(explicit.session, id)
  assert.equal(explicit.sessionPath, undefined)
  const switched = pinnedTarget(pane, 'ses_other')
  assert.equal(switched.source, 'opencode')
  assert.equal(switched.sessionPath, undefined)
})

test('Pi token binding follows the selected target but never an explicit pin', () => {
  const binding = '11111111-1111-1111-1111-111111111111:123:abcdef'
  const pane = { terminal_id: 'synthetic', tokens: { tasks_pi: binding } }
  assert.equal(target(pane).source, 'pi')
  assert.deepEqual(args('/root', target(pane)), ['/root/bin/tasks.mjs', 'read', '--terminal', 'synthetic', '--source', 'pi', '--binding', binding])
  assert.equal(pinnedTarget(pane).binding, binding)
  assert.equal(pinnedTarget(pane, 'pi:22222222-2222-2222-2222-222222222222').binding, undefined)
  assert.equal(pinnedTarget(pane, 'ses_other').binding, undefined)
  assert.equal(target({ ...pane, agent: 'codex' }).binding, undefined)
  assert.equal(target({ ...pane, agent_session: { kind: 'path', value: '/tmp/pi.jsonl' } }).sessionPath, '/tmp/pi.jsonl')
})
