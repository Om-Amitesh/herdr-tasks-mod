import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { connect } from 'node:net'
import { createInterface } from 'node:readline'
import { isAbsolute } from 'node:path'

const run = promisify(execFile)
export async function json(command, args, signal) {
  const { stdout } = await run(command, args, { signal, timeout: 5000, maxBuffer: 4 * 1024 * 1024 })
  return JSON.parse(stdout)
}

export function target(pane, processInfo) {
  const ref = pane.agent_session
  const source = [pane.agent, ref?.agent, pane.display_agent]
    .map(value => value?.toLowerCase()).find(name => ['codex', 'opencode', 'pi'].includes(name)) ||
    (pane.tokens?.tasks_pi ? 'pi' : undefined)
  const processes = processInfo?.foreground_processes || []
  const agent = processes.find(p => source && p.name?.toLowerCase() === source)
  const session = ref?.kind === 'id' && (ref.agent?.toLowerCase() === source || (source === 'pi' && !ref.agent)) ? ref.value : undefined
  const pi = source === 'pi' && (!ref?.agent || ref.agent.toLowerCase() === 'pi')
  const sessionPath = pi && ref?.kind === 'path' && typeof ref.value === 'string' && isAbsolute(ref.value) ? ref.value : undefined
  const binding = pi && typeof pane.tokens?.tasks_pi === 'string' ? pane.tokens.tasks_pi : undefined
  const bindingPid = binding && Number(binding.split(':')[1])
  const member = binding && processes.find(p => p.pid === bindingPid)
  return {
    terminal: pane.terminal_id,
    pinned: false,
    source,
    session,
    hostSession: pi ? session : undefined,
    sessionPath,
    binding,
    cwd: pane.foreground_cwd || pane.cwd,
    status: pane.agent_status,
    title: pane.terminal_title_stripped || pane.terminal_title,
    pid: member?.pid || agent?.pid || processInfo?.foreground_process_group_id,
  }
}

// Keep the current pane's native identity separate from the user's selection.
// Only the reader decides whether its live branch and status apply to a pin.
export function applyPin(current, pin) {
  if (!pin) return current
  const selected = { ...current, pinned:true, session:pin.session, source:pin.source }
  if (pin.source !== current.source) selected.status = undefined
  if (pin.source !== 'pi') {
    selected.binding = undefined
    selected.sessionPath = undefined
    selected.hostSession = undefined
  }
  return selected
}

export function args(root, selected) {
  const argv = [root + '/bin/tasks.mjs', 'read', '--terminal', selected.terminal]
  for (const key of ['pid', 'source', 'session', 'hostSession', 'sessionPath', 'binding', 'title', 'cwd', 'status']) {
    if (!selected[key]) continue
    if (key === 'session' && selected.source === 'pi' && selected.pinned === false) continue
    const value = String(selected[key])
    if (value.startsWith('-')) argv.push('--' + key + '=' + value)
    else argv.push('--' + key, value)
  }
  return argv
}

export function subscribe(path, paneId, refresh, disconnected) {
  const socket = connect(path)
  const subscriptions = ['pane.updated', 'pane.focused', 'pane.closed', 'pane.created',
    'pane.moved', 'pane.agent_detected', 'tab.focused', 'workspace.focused'].map(type => ({ type }))
  if (paneId) subscriptions.push({ type: 'pane.agent_status_changed', pane_id: paneId })
  socket.write(JSON.stringify({ id: 'tasks', method: 'events.subscribe', params: { subscriptions } }) + '\n')
  socket.on('error', () => socket.destroy())
  socket.on('close', disconnected)
  const lines = createInterface({ input: socket })
  lines.on('line', line => {
    try {
      const message = JSON.parse(line)
      if (message.error) socket.destroy()
      if (message.event || message.result?.type === 'subscription_started') refresh(message)
    } catch { socket.destroy() }
  })
  return () => {
    socket.off('close', disconnected)
    lines.close()
    socket.destroy()
  }
}

// A manually entered ID overrides even a different foreground agent.
export function pinnedTarget(pane, session) {
  const pin = target(pane)
  if (session) {
    // A manual identity must never carry a path from the foreground session.
    pin.pinned = true
    pin.sessionPath = undefined
    pin.binding = undefined
    if (/^pi:/i.test(session)) {
      pin.source = 'pi'
      pin.session = session.slice(3)
    } else {
      pin.session = session
      if (/^ses_[a-zA-Z0-9_-]+$/.test(session)) pin.source = 'opencode'
      else if (/^[a-f0-9-]{36}$/i.test(session) && pin.source !== 'pi') pin.source = 'codex'
    }
  }
  return pin
}
