const filters = ['Active', 'Finished', 'Interrupted', 'All', 'Latest']
const outcomes = {
  active: 'Active', waiting: 'Waiting', finished: 'Finished',
  incomplete: 'Incomplete', interrupted: '⊘ Interrupted', cancelled: '− Cancelled', failed: '✕ Failed',
}
const statuses = { cancelled: '− Cancelled', completed: '✓ Completed', pending: '○ To do', inProgress: '◉ In progress' }
const messages = {
  disconnected: 'Disconnected · r retry', waiting: 'Waiting for plan updates',
  unsupported: 'Unsupported source', loading: 'Reading session…',
}

function clean(value) {
  return String(value ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
}

// Reserve two cells for wide characters, including emoji.
function wrap(value, width, single = false) {
  const lines = []
  let row = '', cells = 0
  for (const ch of clean(value)) {
    const size = /[\u1100-\u115f\u2329\u232a\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe6f\uff01-\uff60\uffe0-\uffe6\u{10000}-\u{10ffff}\p{Emoji_Presentation}]/u.test(ch) ? 2 : 1
    if (cells + size > width) {
      if (single) return [row + '…']
      lines.push(row)
      row = ''
      cells = 0
    }
    cells += size
    row += ch
  }
  return [...lines, row]
}

function activity(skills) {
  return skills.map(({ name, action }) => clean(name) + ' · ' + clean(action))
}

export class View {
  filter = 0
  graph = false
  rows = []
  index = 0
  follow = true
  detail = false
  offset = 0
  data = { state: 'loading' }

  select({ terminal, source, session, sessionPath, binding, pid }) {
    // The leaf and PID are refresh signals. A different session clears the old rows immediately.
    const fileId = sessionPath?.match(/_([a-f0-9-]{36})[.]jsonl$/i)?.[1]
    const id = session || fileId || sessionPath || binding?.split(':')[0]
    const key = JSON.stringify([terminal, source, id || pid])
    if (this.identity === key) return false
    this.identity = key
    this.update({ state: 'loading' })
    return true
  }

  update(data) {
    const previous = this.rows[this.index]
    if (data.session !== this.data.session || data.source !== this.data.source) {
      this.filter = ['codex', 'pi'].includes(data.source) ? 4 : 0
      this.current()
    }
    this.data = data
    this.rows = []
    if (data.state !== 'ready') return
    for (const plan of this.filter === 4 ? data.plans.slice(0, 1) : data.plans) {
      const group = ['active', 'waiting'].includes(plan.outcome) ? 0 : plan.outcome === 'finished' ? 1 : 2
      if (this.filter < 3 && this.filter !== group) continue
      const done = plan.steps.filter(s => s.status === 'completed').length
      const linked = plan.steps.some(s => s.dependsOn)
      const title = outcomes[plan.outcome] + ' · ' + done + '/' + plan.steps.length
      // An empty plan carries a turn outcome, never a synthetic step.
      if (!plan.steps.length) this.rows.push({ plan, title })
      const next = data.source !== 'pi' || plan.steps.some(s => s.status === 'inProgress') ? -1 : plan.steps.findIndex(s => s.status === 'pending')
      let stage
      plan.steps.forEach((step, i) => {
        if (!step.stage) stage = undefined
        else {
          if (stage?.name !== step.stage) stage = { name:step.stage, done:0, total:0 }
          stage.total++
          if (step.status === 'completed') stage.done++
        }
        this.rows.push({ plan, title, step, i, done, linked, stage, next: i === next })
      })
    }
    if (this.follow) this.current()
    else {
      const same = r => r?.plan.id === previous?.plan.id && r?.step?.text === previous?.step?.text
      const match = same(this.rows[this.index]) ? this.index : this.rows.findIndex(same)
      this.index = match >= 0 ? match : Math.max(0, Math.min(this.index, this.rows.length - 1))
      if (match < 0) this.detail = false
    }
  }

  current() {
    this.follow = true
    this.detail = false
    const active = r => ['waiting', 'active'].includes(r.plan.outcome)
    const running = this.rows.findIndex(r => active(r) && r.step?.status === 'inProgress')
    const next = this.rows.findIndex(r => active(r) && r.next)
    this.index = running >= 0 ? running : next >= 0 ? next : Math.max(0, this.rows.findIndex(active))
  }

  key(key) {
    if (key === 'g') this.graph = !this.graph
    if (key === 'f') {
      this.filter = (this.filter + 1) % (['codex', 'pi'].includes(this.data.source) ? filters.length : 4)
      this.current()
      this.update(this.data)
    }
    if (key === 'c') this.current()
    if (key === 'escape') this.detail = false
    if (key === 'return') {
      this.detail = !this.detail
      this.follow = false
      this.offset = 0
    }
    const delta = { j: 1, down: 1, k: -1, up: -1, home: -Infinity, end: Infinity,
      pagedown: this.page, pageup: -this.page }[key]
    if (typeof delta === 'number') {
      this.follow = false
      if (this.detail) this.offset = Math.max(0, Math.min(this.maxOffset, this.offset + delta))
      else this.index = Math.max(0, Math.min(this.rows.length - 1, this.index + delta))
    }
  }

  render(width, height, terminal, pinned, input) {
    const { data, rows, index } = this
    const row = rows[index]
    const filter = filters[this.filter]
    const mode = this.graph ? 'Graph' : 'List'
    const scope = !data.plans?.length || (row && outcomes[row.plan.outcome] === filter) ? '' : filter + ' · '
    const header = [
      (pinned ? 'Pinned ' : 'Tasks ') + terminal + ' · ' + (data.source || '') + ' ' + (data.session || ''),
      scope + mode + (row ? ' · ' + row.title : ''),
    ]
    if (row?.step && width >= 18 && height >= 10) {
      const total = row.plan.steps.length
      const cells = Math.min(width - 8, 60)
      const complete = Math.floor(cells * row.done / total)
      header.push('█'.repeat(complete) + '░'.repeat(cells - complete) + ' ' + Math.floor(100 * row.done / total) + '%')
    }
    const turn = data.turn
    if (turn) {
      const latest = turn.latest && width >= 42 ? '   Latest · ' + turn.latest : ''
      header.push('Turn · ' + turn.status + latest)
      if (turn.tokens != null && height >= 9) header.push('Last response · ' + turn.tokens + ' tokens')
    }
    const footer = input != null ? ['Session ID (Enter/Esc)', '> ' + input.slice(-Math.max(1, width - 4))]
      : this.detail ? ['↑↓ scroll · Enter back']
      : ['f filter · g view · c current · ↵ details', 's session · p pin · [] pane · r refresh · q quit']
    if (height < 6) footer.splice(0, 1)
    const size = Math.max(1, height - header.length - footer.length)
    this.page = size
    let body = []
    if (this.detail) {
      const lines = []
      if (row?.step) {
        lines.push(statuses[row.step.status], row.step.text)
        if (row.next) lines.push('Up next')
        if (typeof row.step.stage === 'string' && row.step.stage) lines.push('Stage · ' + row.step.stage)
        if (typeof row.step.todoId === 'number') lines.push('Todo ID · ' + row.step.todoId)
        if (row.step.dependsOn) lines.push('After #' + row.step.dependsOn.join(', #'))
        lines.push('', 'Task skills')
        lines.push(...(row.step.skills?.length ? activity(row.step.skills) : ['No linked skill reported']))
      }
      const action = turn?.preview
      if (action && ['Working', 'Waiting'].includes(turn.status)) {
        const facts = [action.title, action.state]
        if (Number.isInteger(action.exitCode)) facts.push('Exit ' + action.exitCode)
        if (Number.isInteger(action.durationMs)) facts.push(action.durationMs + ' ms')
        lines.push(facts.join(' · '))
        if (action.why) lines.push(action.why)
      }
      if (data.skills?.length) lines.push('', 'Session skills', ...activity(data.skills))
      if (!lines.length) lines.push('No details available')
      const full = lines.flatMap(line => wrap(line, Math.max(2, width - 2)))
      this.maxOffset = Math.max(0, full.length - size)
      this.offset = Math.min(this.offset, this.maxOffset)
      body = full.slice(this.offset, this.offset + size)
    } else if (!row) {
      if (!data.reason || !turn)
        body.push(messages[data.state] || (this.filter ? 'No matching plans reported' : 'No active tasks'))
    } else {
      const start = Math.max(0, Math.min(rows.length - size, index - Math.floor(size / 2)))
      body = rows.slice(start, start + size).map(({ step, i, plan, title, linked, stage:progress, next }, n) => {
        const prefix = n + start === index ? '› ' : '  '
        if (!step) return prefix + title + ' · No steps'
        const parents = step.dependsOn ? ' ← #' + step.dependsOn.join(', #') : ''
        const edge = !this.graph ? '' : linked ? '#' + (i + 1) + parents + ' · ' : plan.steps.length === 1 ? '─' :
          i === 0 ? '┌─' : i === plan.steps.length - 1 ? '└─' : '├─'
        const badge = step.skills?.length ? ' [' + step.skills.length + (step.skills.length === 1 ? ' skill]' : ' skills]') : ''
        const label = plan !== row.plan && !i ? title + ' · ' : ''
        const stage = progress ? '[' + step.stage + ' ' + progress.done + '/' + progress.total + '] ' : ''
        return prefix + edge + statuses[step.status][0] + ' ' + label + stage + step.text + (next ? ' · Up next' : '') + badge
      })
    }
    if (data.reason && !this.detail && body.length < size) {
      body.push(...wrap(data.reason, Math.max(2, width - 2)).slice(0, size - body.length))
    }
    if (!this.detail && body.length < size && data.skills?.length) body.push('Session skills · ' + data.skills.length + ' (Enter)')
    while (body.length < size) body.push('')
    return [...header, ...body, ...footer].slice(0, height).map(line =>
      wrap(line, Math.max(0, width - 2), true)[0])
  }
}
