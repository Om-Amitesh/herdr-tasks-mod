import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { open, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, sep } from 'node:path';
import { empty } from '../../core/tasks/view.mjs';

const run = promisify(execFile);
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
const sqlText = s => "CAST(X'" + Buffer.from(s).toString('hex') + "' AS TEXT)";
const limit = 1024 * 1024;

async function query(db, sql) {
  const {stdout} = await run('sqlite3', ['-init','/dev/null','-readonly','-json',db,sql],
    {timeout:1200, maxBuffer:256*1024});
  return stdout.trim() ? JSON.parse(stdout) : [];
}

// Herdr preserves the visible Codex title, which may be shortened by the TUI.
export function matches(title, name) {
  if (!title || !name) return false;
  const label = title.replace(/^[\u2800-\u28ff✓✔✗✘●○⚠⏺!]+\s*/u,'').split(' | ')[0].trim();
  if (label.endsWith('...') || label.endsWith('…')) {
    const prefix = label.replace(/(\.\.\.|…)$/u,'');
    return prefix.length >= 16 && name.startsWith(prefix);
  }
  return label === name;
}

// Standalone Codex owns the writer lock. Daemon clients share a writer, so
// ambiguity or lack of permissions falls back to the visible terminal title.
async function writerSession(home, pid) {
  if (!Number.isSafeInteger(pid) || pid < 1) return;
  try {
    const prefix = 'n' + await realpath(join(home,'thread-writer-locks')) + sep;
    const {stdout} = await run('lsof',['-nP','-p',String(pid),'-Fn'],{timeout:400,maxBuffer:256*1024});
    const ids = stdout.split('\n').filter(x=>x.startsWith(prefix) && x.endsWith('.lock'))
      .map(x=>x.slice(prefix.length,-5)).filter(id=>uuid.test(id));
    if (ids.length === 1) return ids[0];
  } catch { /* lsof is optional. */ }
}

async function lookup(home, {session,cwd,title,pid}) {
  session ||= await writerSession(home,pid);
  if (session && !uuid.test(session)) return;
  if (!session && (!cwd || !title)) return;
  const where = session ? 'id=' + sqlText(session) : 'cwd=' + sqlText(cwd);
  const rows = await query(join(home,'state_5.sqlite'),
    "SELECT id, substr(coalesce(nullif(name,''),title),1,256) AS name, rollout_path FROM threads WHERE archived=0 AND " + where +
    ' ORDER BY updated_at_ms DESC LIMIT 257');
  if (rows.length > 256) return;
  const candidates = session ? rows : rows.filter(row => matches(title,row.name));
  if (candidates.length === 1 && uuid.test(candidates[0].id)) return candidates[0];
}

export function parseEvents(lines, session, {status, partial=false, indexed}={}) {
  let id = indexed?.turn_id, steps, outcome = 'active';
  let requireStamp = Boolean(id);
  const pending = new Map();
  let activity = [];
  for (const line of lines) {
    // Skip message bodies and command results before JSON decoding.
    if (!/^\s*[{].{0,100}"type":\s*"(event_msg|response_item)"/.test(line)) continue;
    if (!/(task_started|task_complete|turn_aborted|turn_failed|function_call)/.test(line.slice(0, 300))) continue;
    let record;
    try { record = JSON.parse(line); } catch { continue; }
    const p = record?.payload;
    if (!p) continue;
    if (record.type === 'event_msg') {
      if (p.type === 'task_started' && p.turn_id) {
        id = p.turn_id;
        requireStamp = false;
        steps = undefined;
        pending.clear();
        outcome = 'active';
        activity = [];
      }
      if (!id || (p.turn_id && p.turn_id !== id)) continue;
      if (p.type === 'turn_aborted') outcome = p.reason === 'cancelled' ? 'cancelled' : 'interrupted';
      if (p.type === 'task_complete' && outcome === 'active') outcome = 'ended';
      if (p.type === 'turn_failed') outcome = 'failed';
      continue;
    }
    if (record.type !== 'response_item') continue;
    const turn = p.internal_chat_message_metadata_passthrough?.turn_id;
    if (!id || ((turn || requireStamp) && turn !== id)) continue;
    if (p.type === 'function_call' && p.name === 'update_plan') {
      try {
        const {plan} = JSON.parse(p.arguments);
        if (p.call_id && Array.isArray(plan) && plan.every(s=>typeof s?.step === 'string' &&
          ['completed','pending','in_progress'].includes(s.status))) pending.set(p.call_id,plan);
      } catch { /* Ignore invalid calls. */ }
    }
    if (p.type === 'function_call_output' && pending.has(p.call_id)) {
      if (p.output === 'Plan updated')
        steps = pending.get(p.call_id).map(({step,status}) => ({
          text:step, status:status === 'in_progress' ? 'inProgress' : status, skills:[]
        }));
      pending.delete(p.call_id);
    }
    if (p.type === 'function_call' && p.name === 'skill') {
      try { activity.push({name:JSON.parse(p.arguments).name,action:'invoked'}); } catch {}
    }
  }
  const base = empty('codex',session,'waiting', !id && partial ?
    'Turn outside the bounded read window.' : 'No plan reported for this turn.');
  base.skills = activity.slice(-32);
  if (!steps?.length) return base;
  if (requireStamp && outcome === 'active') {
    outcome = {completed:'ended',interrupted:'interrupted',failed:'failed'}[indexed.status] ?? 'active';
  }
  if (outcome === 'ended') {
    outcome = steps.every(s => s.status === 'completed') ? 'finished' : 'incomplete';
  }
  if (outcome === 'active' && status === 'blocked') outcome = 'waiting';
  return {...base,state:'ready',reason:'',plans:[{id,outcome,steps}]};
}

export async function read(options) {
  const home = process.env.CODEX_HOME || join(homedir(),'.codex');
  const row = await lookup(home,options);
  if (!row) return empty('codex',null,'waiting','Select a Codex session ID to disambiguate.');
  const file = await realpath(row.rollout_path);
  const root = await realpath(join(home,'sessions'));
  if (!file.startsWith(root+sep) || !file.endsWith(row.id+'.jsonl')) throw new Error('Unexpected session file');
  const handle = await open(file,'r');
  try {
    const {size} = await handle.stat();
    const buffer = Buffer.alloc(Math.min(size,limit));
    const {bytesRead} = await handle.read(buffer,0,buffer.length,size-buffer.length);
    const lines = buffer.toString('utf8',0,bytesRead).split('\n');
    let indexed;
    if (size>limit) {
      lines.shift();
      // Large turns can start before our window. Use the harness index to scope
      // recent stamped updates, never carry a plan over from an earlier turn.
      if (!lines.some(line => line.slice(0,250).includes('"task_started"'))) {
        [indexed] = await query(join(home,'thread_history_1.sqlite'),
          'SELECT turn_id,status FROM thread_turns WHERE thread_id=' + sqlText(row.id) +
          ' ORDER BY rollout_ordinal DESC LIMIT 1').catch(()=>[]);
      }
    }
    return parseEvents(lines,row.id,{status:options.status,partial:size>limit,indexed});
  } finally { await handle.close(); }
}
