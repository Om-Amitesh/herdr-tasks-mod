import { emitKeypressEvents } from 'node:readline'
import { View } from './view.mjs'
import { args, json, subscribe, target, pinnedTarget } from './host.mjs'

const { stdin, stdout, env } = process
const herdr = env.HERDR_BIN_PATH || 'herdr'
const origin = JSON.parse(env.HERDR_PLUGIN_CONTEXT_JSON || '{}').focused_pane_id
const view = new View()
let panes = [], selected, pin, input, watchId, stop, timer, retry, controller, pending
let last = '', identity, lastFocus = origin

function draw() {
  const rows = view.render(stdout.columns, stdout.rows, selected?.pane_id || '—', !!pin, input)
  const frame = rows.map((line, i) => i === 0 || line.startsWith('› ')
    ? '\x1b[1m' + line + '\x1b[0m' : line).join('\r\n')
  if (last !== frame) stdout.write('\x1b[H\x1b[2J' + frame)
  last = frame
}

function show(data) {
  view.update(data)
  draw()
}

function watch(id) {
  if (stop && watchId === id) return
  stop?.()
  watchId = id
  stop = subscribe(env.HERDR_SOCKET_PATH, id, message => {
    const paneId = message.data?.pane?.pane_id ?? message.data?.pane_id
    if (message.event === 'pane_updated' && paneId !== watchId) return
    if (message.event === 'pane_focused' && paneId && paneId !== env.HERDR_PANE_ID) {
      lastFocus = paneId
      if (pin) return
      selected = panes.find(p => p.pane_id === paneId)
      invalidate()
    } else schedule()
  }, () => {
    stop = undefined
    controller?.abort()
    clearTimeout(timer)
    show({ state: 'disconnected' })
    retry = setTimeout(() => watch(undefined), 2000)
  })
}

function schedule() {
  if (controller) pending = true
  else {
    clearTimeout(timer)
    timer = setTimeout(refresh, 80)
  }
}

function invalidate() {
  controller?.abort()
  show({ state: 'loading' })
  schedule()
}

async function refresh() {
  controller = new AbortController()
  const { signal } = controller
  let working = false
  try {
    const { result } = await json(herdr, ['pane', 'list'], signal)
    panes = result.panes.filter(p => p.pane_id !== env.HERDR_PANE_ID && p.terminal_id)
    const focused = panes.find(p => p.focused)
    if (focused) lastFocus = focused.pane_id
    const previous = panes.find(p => p.terminal_id === selected?.terminal_id)
    selected = pin ? panes.find(p => p.terminal_id === pin.terminal)
      : panes.find(p => p.pane_id === lastFocus) || previous
    watch(selected?.pane_id)
    if (!selected) return show({ state: 'disconnected' })
    working = selected.agent_status === 'working'
    const processInfo = await json(herdr, ['pane', 'process-info', '--pane', selected.pane_id], signal)
      .then(response => response.result.process_info).catch(() => undefined)
    signal.throwIfAborted()
    const current = target(selected, processInfo)
    if (pin) {
      current.session = pin.session
      current.source = pin.source
      current.sessionPath = pin.sessionPath
      // The reader validates a live leaf against the pinned UUID. A frozen
      // binding would otherwise hide later branch changes in the same session.
      if (pin.source !== 'pi') current.binding = undefined
    }
    const key = JSON.stringify([current.terminal, current.source, current.session, current.sessionPath, current.binding, current.pid])
    if (identity !== key) show({ state: 'loading' })
    identity = key
    const data = await json(process.execPath, args(process.argv[2], current), signal)
    signal.throwIfAborted()
    if (pin?.session && data.session && data.session !== pin.session) return show({ state: 'disconnected' })
    if (pin && !pin.session && data.session) {
      pin.session = data.session
      pin.source ||= data.source
      pin.binding = undefined
    }
    if (!current.status || current.status === 'unknown') working = data.turn?.status === 'Working'
    show(data)
  } catch {
    if (!signal.aborted) show({ state: 'disconnected' })
  } finally {
    controller = undefined
    if (pending) {
      pending = false
      schedule()
    } else if (working && !signal.aborted) timer = setTimeout(refresh, 750)
  }
}

function pinPane(pane, session) {
  selected = pane
  const matchingPi = session && session === view.data.session && view.data.source === 'pi'
  pin = pinnedTarget(pane, matchingPi ? 'pi:' + session : session)
  if (session && session === view.data.session) pin.source ||= view.data.source
  invalidate()
}

function close() {
  stop?.()
  controller?.abort()
  clearTimeout(retry)
  clearTimeout(timer)
  stdin.setRawMode(false)
  stdout.write('\x1b[0m\x1b[?25h\x1b[?1049l')
  process.exit()
}

emitKeypressEvents(stdin)
stdin.setRawMode(true)
stdout.write('\x1b[?1049h\x1b[?25l')
stdin.on('keypress', (ch, key) => {
  if (key.ctrl && key.name === 'c') close()
  if (input != null) {
    if (key.name === 'return' || key.name === 'escape') {
      const session = input
      input = undefined
      if (key.name === 'return' && session && selected && !/^pi:$/i.test(session)) pinPane(selected, session)
    } else if (key.name === 'backspace') input = input.slice(0, -1)
    else if (ch && /^[\w.:-]$/.test(ch) && input.length < 256) input += ch
  } else if (ch === 'q') close()
  else if (ch === 's' && selected) input = ''
  else if (ch === 'p') {
    if (pin) {
      pin = undefined
      invalidate()
    } else if (selected) pinPane(selected, view.data.session)
  } else if ((ch === '[' || ch === ']') && panes.length) {
    const i = panes.indexOf(selected)
    pinPane(panes[(i + panes.length + (ch === ']' ? 1 : -1)) % panes.length])
  } else if (ch === 'r') schedule()
  else view.key(key.name)
  draw()
})
stdout.on('resize', draw)
for (const event of ['SIGTERM', 'SIGHUP', 'SIGINT']) process.on(event, close)
draw()
watch(undefined)
