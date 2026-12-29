import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const sessionID = /^ses_[A-Za-z0-9_-]+$/

// Hex literals keep untrusted titles and paths out of SQL syntax.
function literal(value) {
  return "CAST(X'" + Buffer.from(value).toString('hex') + "' AS TEXT)"
}

async function query(sql) {
  const root = process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share')
  const db = join(root, 'opencode', 'opencode.db')
  const { stdout } = await run('sqlite3', [
    '-init', '/dev/null', '-readonly', '-bail', '-json', db,
    'PRAGMA query_only=ON; PRAGMA temp_store=MEMORY; ' + sql,
  ], { timeout: 1500, maxBuffer: 4 * 1024 * 1024 })
  return stdout.trim() ? JSON.parse(stdout) : []
}

// Only use after the caller identifies an OpenCode terminal. The TUI also
// uses this prefix for plugin views, so an explicit session ID takes priority.
export async function resolveSession({ title, cwd }) {
  if (typeof cwd !== 'string' || !cwd || typeof title !== 'string' ||
      !title.startsWith('OC | ')) return null
  const label = title.slice(5)
  if (!label || label.length > 40) return null
  const prefix = label.length === 38 && label.endsWith('…') ? label.slice(0, 37) : label
  try {
    const rows = await query(`
      SELECT id, title FROM session_v2
      WHERE directory = ${literal(cwd)} AND parent_id IS NULL AND time_archived IS NULL
        AND instr(title, ${literal(prefix)}) = 1 LIMIT 101`)
    if (rows.length > 100) return null
    const matches = rows.filter(({ title }) =>
      (title.length > 40 ? title.slice(0, 37) + '…' : title) === label)
    return matches.length === 1 ? matches[0].id : null
  } catch {
    return null
  }
}

// 2.5.1 stores live tool parts separately. Imported messages can instead
// carry inline content. Follow message sequence and ordinal, not wall time.
function snapshot(session) {
  return query(`
    WITH selected AS (
      SELECT id, version, time_busy, time_idle, idle_outcome,
        (SELECT seq FROM session_message WHERE session_id = s.id
          AND id = json_extract(s.revert, '$.messageID')) AS boundary
      FROM session_v2 s WHERE id = ${literal(session)}
    ), recent AS MATERIALIZED (
      SELECT m.id, m.seq FROM selected s JOIN session_message m ON m.session_id = s.id
      WHERE m.type = 'assistant' AND m.seq < coalesce(s.boundary, 9223372036854775807)
      ORDER BY m.seq DESC LIMIT 128
    ), tools AS MATERIALIZED (
      SELECT r.seq, p.ordinal, p.data AS part
      FROM recent r CROSS JOIN session_part p ON p.message_id = r.id
      WHERE p.type = 'tool' AND json_extract(p.data,'$.name') IN ('todowrite','skill')
      UNION ALL
      SELECT r.seq, j.key, j.value FROM recent r JOIN session_message m ON m.id = r.id
      JOIN json_each(m.data, '$.content') j
      WHERE j.type = 'object' AND json_extract(j.value,'$.type') = 'tool'
        AND json_extract(j.value,'$.name') IN ('todowrite','skill')
    ), latest AS (
      SELECT seq, json_type(part,'$.state.input.todos') AS kind,
        CASE WHEN json_type(part,'$.state.input.todos') = 'array'
          THEN json_extract(part,'$.state.input.todos') ELSE '[]' END AS todos FROM tools
      WHERE json_extract(part,'$.name') = 'todowrite'
        AND json_extract(part,'$.state.status') = 'completed'
      ORDER BY seq DESC, ordinal DESC LIMIT 1
    ), skills AS (
      SELECT seq, json_extract(m.data,'$.name') AS name, 'loaded' AS action
      FROM selected s JOIN session_message m ON m.session_id = s.id
      WHERE m.type = 'skill' AND m.seq < coalesce(s.boundary, 9223372036854775807)
      UNION ALL
      SELECT seq, coalesce(json_extract(part,'$.state.metadata.name'),
        json_extract(part,'$.state.input.id')), 'invoked' FROM tools
      WHERE json_extract(part,'$.name') = 'skill'
        AND json_extract(part,'$.state.status') IN ('running','completed','error')
      ORDER BY seq DESC LIMIT 32
    )
    SELECT version, time_busy, time_idle, idle_outcome,
      (SELECT count(*) FROM recent) AS inspected,
      (SELECT json_group_array(json_object('name',substr(name,1,120),'action',action))
        FROM skills WHERE typeof(name) = 'text' AND length(trim(name)) > 0) AS skills,
      (SELECT coalesce(kind,'invalid') FROM latest) AS kind,
      (SELECT json_group_array(json_object(
        'text', CASE WHEN j.type = 'object' THEN json_extract(j.value,'$.content') END,
        'status', CASE WHEN j.type = 'object' THEN json_extract(j.value,'$.status') END))
        FROM latest, json_each(latest.todos) j WHERE j.key < 1001) AS steps
    FROM selected`)
}

export async function read({ session, pid, terminal, cwd, status }) {
  // Neither a PID, a terminal ID nor a directory identifies a session.
  const empty = { source: 'opencode', session: session || null, plans: [], skills: [] }
  if (!session) return { ...empty, state: 'waiting' }
  if (typeof session !== 'string' || !sessionID.test(session)) return { ...empty, state: 'unsupported' }
  try {
    const [row] = await snapshot(session)
    if (!row) return { ...empty, state: 'disconnected' }
    if (row.version !== '2.5.1') return { ...empty, state: 'unsupported' }
    const result = { ...empty, skills: JSON.parse(row.skills).reverse(), state: 'ready' }
    if (!row.kind) return row.inspected === 128 ? { ...result, state: 'waiting' } : result
    const todos = JSON.parse(row.steps)
    if (row.kind !== 'array' || todos.length > 1000 ||
        todos.some(t => typeof t.text !== 'string' || !t.text.trim() ||
          !['pending', 'in_progress', 'completed', 'cancelled'].includes(t.status))) {
      return { ...result, state: 'unsupported' }
    }
    if (!todos.length) return result

    const steps = todos.map(({ text, status }) => ({
      text,
      status: status === 'in_progress' ? 'inProgress' : status,
      skills: [],
    }))
    const idle = row.time_idle != null && row.time_idle >= (row.time_busy ?? 0)
    let outcome = 'active'
    if (todos.every(t => t.status === 'completed')) outcome = 'finished'
    else if (todos.every(t => ['completed', 'cancelled'].includes(t.status))) outcome = 'cancelled'
    else if (idle && ['interrupted', 'failed'].includes(row.idle_outcome)) outcome = row.idle_outcome
    else if (idle || status === 'blocked') outcome = 'waiting'
    return { ...result, plans: [{ id: session, outcome, steps }] }
  } catch (error) {
    const unsupported = error.code === 'ENOENT' || /no such (table|column|function)/i.test(error.stderr)
    return { ...empty, state: unsupported ? 'unsupported' : 'disconnected' }
  }
}
