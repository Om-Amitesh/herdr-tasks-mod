import { test } from 'node:test'
import assert from 'node:assert/strict'
import { args, target } from './host.mjs'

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

test('manual pin overrides foreground source in both directions', async () => {
  const { pinnedTarget } = await import('./host.mjs')
  const codex = '11111111-1111-1111-1111-111111111111'
  assert.equal(pinnedTarget({ agent: 'codex' }, 'ses_one').source, 'opencode')
  assert.equal(pinnedTarget({ agent: 'opencode' }, codex).source, 'codex')
})
