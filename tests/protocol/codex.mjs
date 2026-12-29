import { spawnSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const activity = process.argv.includes('--activity')
const defaults = activity || process.argv.includes('--defaults')
const home = mkdtempSync(fileURLToPath(new URL('./.probe-', import.meta.url)))
const options = {
  cwd: home, timeout: 20000,
  env: { PATH: process.env.PATH, HOME: home, CODEX_HOME: home, TMPDIR: home,
    HTTP_PROXY: 'http://127.0.0.1:1', HTTPS_PROXY: 'http://127.0.0.1:1', NO_PROXY: '127.0.0.1' },
}
const plan = ['completed', 'in_progress', 'pending'].map((status, i) => ({ step: 'Item ' + i, status }))
const call = activity ? { type: 'function_call', name: 'exec_command', call_id: 'call_probe',
  arguments: JSON.stringify({ cmd: 'pwd' }) } : { type: 'function_call', name: 'update_plan', call_id: 'call_probe',
  arguments: JSON.stringify({ explanation: 'Synthetic', plan }) }
const cli = fileURLToPath(new URL('../../bin/tasks.mjs',import.meta.url))
function readSession(id) {
  const result = spawnSync(process.execPath,[cli,'read','--source','codex','--session',id],options)
  assert.equal(result.status,0)
  return JSON.parse(result.stdout)
}
let live
let turns = 0
const server = createServer((req, res) => {
  req.resume()
  if (req.method !== 'POST' || req.url !== '/v1/responses') return res.writeHead(404).end()
  const id = 'resp_' + ++turns
  // The CLI is still running and waiting for the next synthetic response.
  if (activity && turns === 2) {
    const file = readdirSync(join(home,'sessions'),{recursive:true}).find(f=>f.endsWith('.jsonl'))
    const metadata = readFileSync(join(home,'sessions',file),'utf8').split('\n')[0]
    live = readSession(JSON.parse(metadata).payload.id)
  }
  const item = turns === 1 ? call : { type: 'message', role: 'assistant',
    content: [{ type: 'output_text', text: 'Done' }] }
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  for (const event of [
    { type: 'response.created', response: { id } },
    { type: 'response.output_item.done', item },
    { type: 'response.completed', response: { id, status: 'completed', output: [item],
      usage: {input_tokens:20,output_tokens:12,total_tokens:32} } },
  ]) res.write('data: ' + JSON.stringify(event) + '\n\n')
  res.end()
})

try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const version = spawnSync('codex', ['--version'], options)
  assert.equal(version.stdout.toString().trim(), 'codex-cli 0.180.0')
  const url = 'http://127.0.0.1:' + server.address().port + '/v1'
  const child = spawn('codex', ['exec', ...(defaults ? [] : ['-c', 'tools.update_plan.enabled=true']), '--skip-git-repo-check', '--json',
    '-c', 'model_provider="probe"', '-c', 'model_providers.probe.name="Probe"',
    '-c', 'model_providers.probe.wire_api="responses"', '-c', 'model_providers.probe.base_url="' + url + '"',
    '-c', 'analytics.enabled=false', '-c', 'check_for_update_on_startup=false', '-'], options)
  child.stdin.end('Exercise the synthetic checklist.')
  let stdout = ''
  child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk })
  child.stderr.resume()
  const [code] = await once(child, 'close')
  assert.equal(code, 0)
  assert.equal(turns, 2)

  const files = readdirSync(join(home, 'sessions'), { recursive: true })
    .filter(f => /rollout-.*\.jsonl$/.test(f))
  assert.equal(files.length, 1)
  const parse = text => text.trim().split('\n').map(line => JSON.parse(line))
  const rows = parse(readFileSync(join(home, 'sessions', files[0]), 'utf8'))
  const events = rows.filter(r => r.type === 'event_msg').map(r => r.payload)
  const turn = events.find(e => e.type === 'task_started')?.turn_id
  assert.ok(turn && events.some(e => e.type === 'task_complete' && e.turn_id === turn))
  assert.ok(!events.some(e => e.type === 'plan_update'))

  const pair = rows.filter(r => r.type === 'response_item' && r.payload.call_id === call.call_id)
    .map(r => r.payload)
  assert.equal(pair.length, 2)
  for (const item of pair) assert.equal(item.internal_chat_message_metadata_passthrough.turn_id, turn)
  const [request, result] = pair
  assert.equal(request.type, 'function_call')
  assert.equal(request.name, call.name)
  assert.equal(request.arguments, call.arguments)
  assert.equal(result.type, 'function_call_output')
  if (!activity) assert.equal(result.output, defaults ? 'unsupported call: update_plan' : 'Plan updated')

  const session = rows.find(r=>r.type === 'session_meta').payload.id
  const data = readSession(session)
  assert.equal(data.state,'ready')
  assert.equal(data.turn.status,'Completed')
  if (defaults) assert.deepEqual(data.plans,[])
  if (activity) {
    assert.equal(live.turn.status,'Working')
    assert.equal(live.turn.tokens,32)
    assert.deepEqual(live.plans,[])
    assert.match(live.turn.events[0], /^Command · (Completed|Failed|Declined|Ended)$/)
    assert.ok(!JSON.stringify([live,data]).includes(home))
  }
  if (!defaults) {
    assert.equal(data.plans[0].outcome, 'incomplete')
    assert.deepEqual(data.plans[0].steps.map(s=>s.status),['completed','inProgress','pending'])
  }
  const lists = parse(stdout).filter(e => e.item?.type === 'todo_list')
  assert.deepEqual(lists.map(e => e.type), defaults ? [] : ['item.started', 'item.completed'])
  for (const { item } of lists) {
    assert.deepEqual(item.items, plan.map(({ step, status }) => ({
      text: step, completed: status === 'completed',
    })))
  }
  console.log(activity ? 'Verified live and completed Codex turns without a plan' : defaults ? 'Verified default rejection' : 'Verified accepted update_plan and todo_list')
} finally {
  server.close()
  server.closeAllConnections()
  rmSync(home, { recursive: true, force: true })
}
