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

  update(data) {
    const previous = this.rows[this.index]
    if (data.session !== this.data.session || data.source !== this.data.source) {
      this.filter = data.source === 'codex' ? 4 : 0
      this.current()
    }
    this.data = data
    this.rows = []
    if (data.state !== 'ready') return
    for (const plan of this.filter === 4 ? data.plans.slice(0, 1) : data.plans) {
      const group = ['active', 'waiting'].includes(plan.outcome) ? 0 : plan.outcome === 'finished' ? 1 : 2
      if (this.filter < 3 && this.filter !== group) continue
      const done = plan.steps.filter(s => s.status === 'completed').length
      const title = outcomes[plan.outcome] + ' · ' + done + '/' + plan.steps.length
      // An empty plan carries a turn outcome, never a synthetic step.
      if (!plan.steps.length) this.rows.push({ plan, title })
      plan.steps.forEach((step, i) => this.rows.push({ plan, title, step, i, done }))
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
    this.index = running >= 0 ? running : Math.max(0, this.rows.findIndex(active))
  }

  key(key) {
    if (key === 'g') this.graph = !this.graph
    if (key === 'f') {
      this.filter = (this.filter + 1) % (this.data.source === 'codex' ? filters.length : 4)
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
    const actions = turn?.events.map((event,i) => {
      const d = turn.details?.[i]
      const summary = d?.title ? d.title + ' · ' + event.split(' · ')[1] : event
      if (!this.detail || !d) return summary
      const facts = []
      if (Number.isInteger(d.exitCode)) facts.push('Exit ' + d.exitCode)
      if (Number.isInteger(d.durationMs)) facts.push(d.durationMs + ' ms')
      if (d.why) facts.push(d.why)
      return [summary,...facts].join(' · ')
    }) || []
    const recent = actions.length ? ['Recent activity', ...actions] : []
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
        lines.push(statuses[row.step.status], row.step.text, '', 'Task skills')
        lines.push(...(row.step.skills?.length ? activity(row.step.skills) : ['No linked skill reported']))
      }
      if (recent.length) lines.push(...recent)
      lines.push('', 'Session activity', ...(data.skills?.length ? activity(data.skills) : ['Skill activity unavailable']))
      const full = lines.flatMap(line => wrap(line, Math.max(2, width - 2)))
      this.maxOffset = Math.max(0, full.length - size)
      this.offset = Math.min(this.offset, this.maxOffset)
      body = full.slice(this.offset, this.offset + size)
    } else if (!row) {
      if (!data.plans?.length && turn && recent.length) body.push(...(size < 3 ? actions.slice(0,1) : recent.slice(0,size-1)))
      if (!data.reason || !turn)
        body.push(messages[data.state] || (this.filter ? 'No matching plans reported' : 'No active tasks'))
    } else {
      const start = Math.max(0, Math.min(rows.length - size, index - Math.floor(size / 2)))
      body = rows.slice(start, start + size).map(({ step, i, plan, title }, n) => {
        const prefix = n + start === index ? '› ' : '  '
        if (!step) return prefix + title + ' · No steps'
        const edge = !this.graph ? '' : plan.steps.length === 1 ? '─' :
          i === 0 ? '┌─' : i === plan.steps.length - 1 ? '└─' : '├─'
        const badge = step.skills?.length ? ' [' + step.skills.length + (step.skills.length === 1 ? ' skill]' : ' skills]') : ''
        const label = plan !== row.plan && !i ? title + ' · ' : ''
        return prefix + edge + statuses[step.status][0] + ' ' + label + step.text + badge
      })
    }
    if (data.reason && !this.detail && body.length < size) {
      body.push(...wrap(data.reason, Math.max(2, width - 2)).slice(0, size - body.length))
    }
    if (!this.detail && body.length < size) {
      body.push(data.skills?.length ? 'Session activity · ' + data.skills.length + ' (Enter)' : 'Skill activity unavailable')
    }
    while (body.length < size) body.push('')
    return [...header, ...body, ...footer].slice(0, height).map(line =>
      wrap(line, Math.max(0, width - 2), true)[0])
  }
}
