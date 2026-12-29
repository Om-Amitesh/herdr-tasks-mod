import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readSync } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, sep } from 'node:path';
import { actionDetail } from './activity.mjs';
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
  // Codex alternates the marker while waiting for user input.
  const label = title.replace(/^\[ [!.] \] Action Required \| /,'')
    .replace(/^[\u2800-\u28ff✓✔✗✘●○⚠⏺!]+\s*/u,'').split(' | ')[0].trim();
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

// Keys are used only to correlate events in memory. Neither identifiers nor
// tool names, arguments, messages, paths or outputs enter the activity feed.
const callKinds = new Map([
  ['exec_command','Command'], ['shell','Command'], ['shell_command','Command'],
  ['apply_patch','File edit'], ['web_search','Search'], ['skill','Skill'],
]);
const itemKinds = new Map([
  ['CommandExecution','Command'], ['FileChange','File edit'], ['WebSearch','Search'],
  ['McpToolCall','Tool'], ['AgentMessage','Response'],
]);
const results = new Map([
  ['completed','Completed'], ['failed','Failed'], ['declined','Declined'],
  ['cancelled','Cancelled'], ['in_progress','Started'],
]);

// Only the complete, explicitly addressed assistant update is a checklist.
// Never scan arbitrary prose, user messages, tool arguments or output for steps.
function markedChecklist(item) {
  if (item?.type !== 'AgentMessage' || item.phase !== 'commentary' || item.questions || item.delivery ||
      !Array.isArray(item.content) || item.content.length !== 1 || item.content[0]?.type !== 'Text') return;
  const text = item.content[0].text;
  const header = '**Herdr Tasks**\n\n';
  if (typeof text !== 'string' || !text.startsWith(header) || text.length > 16384) return;
  const steps = [];
  let current = false;
  for (const line of text.slice(header.length).split('\n')) {
    const match = /^- \[([x> ])\] (.{1,240})$/u.exec(line);
    if (!match || match[2].trim() !== match[2] || /[\p{Cc}\p{Cf}]/u.test(line)) return;
    const status = {x:'completed','>':'inProgress',' ':'pending'}[match[1]];
    if (status === 'inProgress') {
      if (current) return;
      current = true;
    }
    steps.push({text:match[2],status,skills:[]});
  }
  return steps;
}

export function parseEvents(lines, session, {status, partial=false, indexed}={}) {
  let id = indexed?.turn_id, steps, marked, outcome = 'active';
  let requireStamp = Boolean(id);
  // A plan belongs to the session. Only its updates and outcome are turn-local.
  const plans = [];
  function remember(result) {
    const list = steps ?? marked;
    if (!list) return;
    if (!list.length) {
      plans.length = 0;
      return;
    }
    if (result === 'ended') result = list.every(s=>s.status === 'completed') ? 'finished' : 'incomplete';
    // A repeated list with updated statuses represents the same work.
    const last = plans[0];
    if (last?.steps.length === list.length && list.every((s,i)=>s.text === last.steps[i].text))
      plans.shift();
    plans.unshift({id,outcome:result,steps:list});
    if (plans.length > 32) plans.pop();
  }
  const pending = new Map();
  const recent = new Map();
  let tokens, skillEvents = [];
  function recordItem(key, kind, state, timestamp, item) {
    if (typeof key !== 'string' || !key || !kind) return;
    const previous = recent.get(key);
    if (previous && (state === 'Started' || (state === 'Returned' && previous.state !== 'Started'))) return;
    recent.delete(key);
    const detail = {...previous?.detail,...(item && actionDetail(item,kind))};
    if (detail.title === 'Shell command' && previous?.detail.title)
      detail.title = previous.detail.title;
    recent.set(key,{kind,state,timestamp,detail});
  }
  for (const entry of lines) {
    const line = typeof entry === 'string' ? entry : entry.line;
    const historical = entry.historical;
    // Skip unrelated rollout records before decoding. Never forward raw items.
    if (!/^\s*[{].{0,100}"type":\s*"(event_msg|response_item)"/.test(line)) continue;
    if (!/(task_started|task_complete|turn_aborted|turn_failed|function_call|custom_tool_call|item_completed|item_started|token_count)/.test(line.slice(0, 300))) continue;
    let record;
    try { record = JSON.parse(line); } catch { continue; }
    const p = record?.payload;
    if (!p) continue;
    if (record.type === 'event_msg') {
      if (p.type === 'task_started' && typeof p.turn_id === 'string' && p.turn_id) {
        if (id === p.turn_id && !requireStamp) continue;
        if (id) remember(outcome === 'active' ? 'ended' : outcome);
        id = p.turn_id;
        requireStamp = false;
        steps = undefined;
        marked = undefined;
        pending.clear();
        recent.clear();
        tokens = undefined;
        outcome = 'active';
        skillEvents = [];
      }
      if (!id || ((p.turn_id != null || requireStamp) && p.turn_id !== id)) continue;
      if (p.type === 'item_completed' || p.type === 'item_started') {
        const item = p.item;
        if (steps === undefined && p.type === 'item_completed' && p.turn_id === id)
          marked = markedChecklist(item) ?? marked;
        if (historical) continue;
        const state = p.type === 'item_started' ? 'Started' : results.get(item?.status) ?? 'Ended';
        recordItem(item?.id, itemKinds.get(item?.type), state, record.timestamp, item);
      }
      if (p.type === 'token_count') {
        const total = p.info?.last_token_usage?.total_tokens;
        if (Number.isSafeInteger(total) && total >= 0) tokens = total;
      }
      if (p.type === 'turn_aborted') outcome = p.reason === 'cancelled' ? 'cancelled' : 'interrupted';
      if (p.type === 'task_complete' && outcome === 'active') outcome = 'ended';
      if (p.type === 'turn_failed') outcome = 'failed';
      continue;
    }
    if (record.type !== 'response_item') continue;
    const turn = p.internal_chat_message_metadata_passthrough?.turn_id;
    if (!id || ((turn != null || requireStamp) && turn !== id)) continue;
    if (!historical && (p.type === 'function_call' || p.type === 'custom_tool_call') && p.name !== 'update_plan') {
      recordItem(p.call_id, callKinds.get(p.name) ?? 'Tool', 'Started', record.timestamp, p);
    }
    if (!historical && (p.type === 'function_call_output' || p.type === 'custom_tool_call_output')) {
      recordItem(p.call_id, recent.get(p.call_id)?.kind, 'Returned', record.timestamp);
    }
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
    if (!historical && p.type === 'function_call' && p.name === 'skill') {
      try { skillEvents.push({name:JSON.parse(p.arguments).name,action:'invoked'}); } catch {}
    }
  }
  if (!id) return empty('codex',session,'waiting',partial ?
    'Turn outside the bounded read window.' : 'No turn reported yet.');
  const base = empty('codex',session,'ready','');
  base.skills = skillEvents.slice(-32);
  if (requireStamp && outcome === 'active') {
    outcome = {completed:'ended',interrupted:'interrupted',failed:'failed'}[indexed.status] ?? 'active';
  }
  if (outcome === 'active' && status === 'blocked') outcome = 'waiting';
  base.turn = {status:outcome, tokens, events:[...recent.values()].slice(-5).reverse()};
  remember(outcome);
  return {...base,plans,reason:plans.length ? '' : 'No checklist reported for this session.'};
}

// Read a stable snapshot in bounded chunks. Older records only contribute
// checklist updates and turn boundaries. Never buffer an oversized JSONL row.
function* sessionLines(fd, size) {
  const buffer = Buffer.allocUnsafe(2 * limit);
  let offset = 0, carry = 0, skipping = false;
  while (offset < size) {
    const bytes = readSync(fd,buffer,carry,Math.min(limit,size-offset),offset);
    if (!bytes) break;
    offset += bytes;
    const block = buffer.subarray(0,carry+bytes);
    let start = 0;
    while (start < block.length) {
      let end = block.indexOf(10,start);
      if (end < 0) {
        if (offset < size) break;
        end = block.length;
      }
      if (!skipping && end-start <= limit) {
        const row = block.subarray(start,end);
        const historical = offset-block.length+end < size-limit;
        if (!historical || /task_started|task_complete|turn_aborted|turn_failed/.test(row.toString('utf8',0,300)) ||
            row.includes('update_plan') || row.includes('Plan updated') || row.includes('**Herdr Tasks**'))
          yield {line:row.toString('utf8'),historical};
      }
      skipping = false;
      start = end+1;
    }
    if (block.length-start > limit) skipping = true;
    carry = skipping ? 0 : Math.max(0,block.length-start);
    if (carry) block.copy(buffer,0,start);
  }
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
    const data = parseEvents(sessionLines(handle.fd,size),row.id,{status:options.status});
    if (data.state !== 'waiting' || size <= limit) return data;
    // A truncated rollout may have no start record. Require matching stamps
    // for every recovered item in that case.
    const [indexed] = await query(join(home,'thread_history_1.sqlite'),
      'SELECT turn_id,status FROM thread_turns WHERE thread_id=' + sqlText(row.id) +
      ' ORDER BY rollout_ordinal DESC LIMIT 1').catch(()=>[]);
    if (!indexed) return data;
    return parseEvents(sessionLines(handle.fd,size),row.id,{status:options.status,partial:true,indexed});
  } finally { await handle.close(); }
}
