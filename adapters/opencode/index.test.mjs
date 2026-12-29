import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { read, resolveSession } from './index.mjs'

const session = 'ses_one'
const cwd = "/tmp/repo's directory"
const sql = value => "'" + value.replaceAll("'", "''") + "'"
const json = value => sql(JSON.stringify(value))
const write = (...statuses) => ({
  type: 'tool', name: 'todowrite', state: { status: 'completed',
    input: { todos: statuses.map((status, i) => ({ content: 'Task ' + i, status })) },
    content: [{ type: 'text', text: 'PRIVATE' }] },
})

function fixture(t) {
  const root = mkdtempSync(fileURLToPath(new URL('./.test-', import.meta.url)))
  const before = process.env.XDG_DATA_HOME
  process.env.XDG_DATA_HOME = root
  t.after(() => {
    if (before === undefined) delete process.env.XDG_DATA_HOME
    else process.env.XDG_DATA_HOME = before
    rmSync(root, { recursive: true })
  })
  mkdirSync(join(root, 'opencode'))
  const path = join(root, 'opencode', 'opencode.db')
  const db = input => execFileSync('sqlite3', ['-init', '/dev/null', '-bail', path], { input })
  db(`CREATE TABLE session_v2(id TEXT PRIMARY KEY, directory TEXT, title TEXT,
      version TEXT DEFAULT '2.5.1', parent_id, time_archived, time_busy, time_idle, idle_outcome, revert);
    CREATE TABLE session_message(id TEXT PRIMARY KEY, session_id TEXT, seq INTEGER, type TEXT, data TEXT);
    CREATE TABLE session_part(message_id TEXT, ordinal INTEGER, type TEXT, data TEXT, PRIMARY KEY(message_id,ordinal));
    INSERT INTO session_v2(id,directory,title) VALUES ('ses_one',${sql(cwd)},'Example'),('ses_two',${sql(cwd)},'Example 2');
    INSERT INTO session_message VALUES ('m','ses_one',1,'assistant','{}'),
      ('n','ses_two',1,'assistant',${json({ content: [write('completed')] })});`)
  return { db, path, part: (tool, i = 0) =>
    db(`INSERT OR REPLACE INTO session_part VALUES ('m',${i},'tool',${json(tool)});`) }
}

test('requires unique OSC and directory, including truncated titles', async t => {
  const { db } = fixture(t)
  const resolve = label => resolveSession({ cwd, title: 'OC | ' + label })
  assert.equal(await resolve('Example'), session)
  assert.equal(await resolve("x' OR 1=1 --"), null)
  assert.equal(await resolveSession({ cwd: '/', title: 'OC | Example' }), null)
  assert.equal(await resolveSession({ cwd, title: 'OpenCode' }), null)
  const prefix = 'A'.repeat(37)
  db(`UPDATE session_v2 SET title='${prefix} long' WHERE id='ses_one';`)
  assert.equal(await resolve(prefix + '…'), session)
  db(`UPDATE session_v2 SET title='${prefix} more' WHERE id='ses_two';`)
  assert.equal(await resolve(prefix + '…'), null)
  assert.equal((await read({ cwd, terminal: 't1', pid: 10 })).state, 'waiting')
})

test('reads only the selected session and preserves tool order through retry, revert and clear', async t => {
  const { db, path, part } = fixture(t)
  assert.deepEqual((await read({ session })).plans, [])
  part(write('pending'))
  part(write('completed', 'in_progress', 'cancelled', 'pending'), 1)
  part({ ...write(), state: { status: 'error' } }, 2)
  part({ type: 'tool', name: 'skill', state: { status: 'completed', input: { id: 'demo' },
    metadata: { name: 'Demo', directory: 'PRIVATE' } } }, 3)
  db(`INSERT INTO session_message VALUES ('s','ses_one',2,'skill','{"name":"guide","text":"PRIVATE"}');`)
  const bytes = readFileSync(path)
  const result = await read({ session })
  assert.deepEqual(readFileSync(path), bytes)
  assert.deepEqual(result.skills, [{ name: 'Demo', action: 'invoked' }, { name: 'guide', action: 'loaded' }])
  assert.deepEqual(result.plans, [{ id: session, outcome: 'active',
    steps: ['completed', 'inProgress', 'cancelled', 'pending'].map((status, i) =>
      ({ text: 'Task ' + i, status, skills: [] })) }])
  db(`INSERT INTO session_message VALUES ('later','ses_one',3,'assistant',
    ${json({ content: [write('completed')] })});`)
  assert.equal((await read({ session })).plans[0].outcome, 'finished')
  db(`UPDATE session_v2 SET revert='{"messageID":"later"}' WHERE id='ses_one';`)
  assert.deepEqual(await read({ session }), result)
  part(write(), 4)
  assert.deepEqual((await read({ session })).plans, [])
})

test('lifecycle signals never silently finish pending tasks', async t => {
  const { db, part } = fixture(t)
  const outcome = async status => (await read({ session, status })).plans[0].outcome
  part(write('pending'))
  assert.equal(await outcome('blocked'), 'waiting')
  for (const idle of ['succeeded', 'interrupted', 'failed']) {
    db(`UPDATE session_v2 SET idle_outcome='${idle}',time_idle=2;`)
    assert.equal(await outcome(), idle === 'succeeded' ? 'waiting' : idle)
  }
  db('UPDATE session_v2 SET time_busy=3;')
  assert.equal(await outcome(), 'active')
  part(write('completed', 'cancelled'))
  assert.equal(await outcome(), 'cancelled')
})

test('handles bounded reads, invalid data, missing sessions and incompatible versions', async t => {
  const { db, part } = fixture(t)
  assert.equal((await read({ session: 'ses_missing' })).state, 'disconnected')
  assert.equal((await read({ session: "ses_' OR 1" })).state, 'unsupported')
  part(write(...Array(1000).fill('pending')))
  assert.equal((await read({ session })).plans[0].steps.length, 1000)
  part(write(...Array(1001).fill('pending')))
  assert.equal((await read({ session })).state, 'unsupported')
  part(write('unknown'))
  assert.equal((await read({ session })).state, 'unsupported')
  db("UPDATE session_v2 SET version='other';")
  assert.equal((await read({ session })).state, 'unsupported')
})

test('replaces reordered snapshots and waits outside the bounded window', async t => {
  const { db, part } = fixture(t)
  const update = write('pending', 'in_progress')
  update.state.input.todos.reverse()
  part(update)
  const result = await read({ session })
  assert.deepEqual(result.plans[0].steps.map(s => s.text), ['Task 1', 'Task 0'])
  db(`WITH RECURSIVE numbers(n) AS (SELECT 2 UNION ALL SELECT n+1 FROM numbers WHERE n<129)
      INSERT INTO session_message SELECT 'm'||n,'ses_one',n,'assistant','{}' FROM numbers;`)
  assert.equal((await read({ session })).state, 'waiting')
})
