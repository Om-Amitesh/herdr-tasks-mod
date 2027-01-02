import { readSync } from 'node:fs';
import { open, realpath, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, isAbsolute, join, sep } from 'node:path';
import { actionDetail } from '../codex/activity.mjs';
import { empty } from '../../core/tasks/view.mjs';

const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
const maxBytes = 128 * 1024 * 1024;
const maxEntries = 100000;
const tools = new Map([
  ['bash',['Command','Shell command']], ['read',['Tool','Read file']], ['write',['File edit','Write file']],
  ['edit',['File edit','Edit file']], ['grep',['Search','Search files']], ['find',['Search','Find files']],
  ['ls',['Tool','List directory']], ['todo',['Tool','Todo']],
]);

// Search all session directories, never infer a session from cwd or a title.
async function lookup(root, session) {
  const dirs = [root], found = [];
  let inspected = 0;
  while (dirs.length) {
    const dir = dirs.pop();
    for (const entry of await readdir(dir, {withFileTypes:true})) {
      if (++inspected > maxEntries) return;
      const path = join(dir,entry.name);
      if (entry.isDirectory()) dirs.push(path);
      else if (entry.isFile() && entry.name.endsWith('_' + session + '.jsonl')) found.push(path);
      if (found.length > 1) return;
    }
  }
  return found[0];
}

// Index the tree without keeping every copy of a growing checklist in memory.
// Each successful Todo operation includes the whole list. Re-read only the
// newest valid snapshot on the selected branch.
function* records(fd, size) {
  const limit = 2 * 1024 * 1024;
  const bytes = Buffer.alloc(limit);
  let offset = 0, carry = 0;
  while (offset < size) {
    const n = readSync(fd,bytes,carry,Math.min(size-offset,limit-carry),offset);
    if (!n) throw Error('Short read or oversized record');
    const end = carry + n;
    let start = 0;
    while (start < end) {
      const stop = bytes.subarray(0,end).indexOf(10,start);
      if (stop < 0) break;
      const entry = JSON.parse(bytes.toString('utf8',start,stop));
      yield {entry,offset:offset-carry+start,length:stop-start};
      start = stop+1;
    }
    offset += n;
    carry = end-start;
    if (carry) bytes.copy(bytes,0,start,end);
  }
  if (carry) throw Error('Partial session record');
}

function compact({entry,offset,length}) {
  const {id,parentId,timestamp} = entry;
  const node = {id,parentId,timestamp};
  const m = entry.type === 'message' && entry.message;
  if (!m) return node;
  node.role = m.role;
  if (m.role === 'assistant') {
    node.tokens = m.usage?.totalTokens;
    node.stop = m.stopReason;
    node.calls = [];
    for (const call of Array.isArray(m.content) ? m.content : []) {
      if (call?.type !== 'toolCall' || typeof call.id !== 'string' || !call.id || !tools.has(call.name)) continue;
      const [kind,title] = tools.get(call.name);
      const args = call.arguments;
      const detail = actionDetail({command:call.name === 'bash' ? args?.command : undefined,
        description:args?.description,justification:args?.justification},kind) ?? {};
      if (call.name !== 'bash' || !detail.title) detail.title = title;
      node.calls.push({id:call.id,name:call.name,kind,detail});
    }
  } else if (m.role === 'toolResult') {
    node.callId = m.toolCallId;
    node.name = m.toolName;
    node.error = m.isError || (m.toolName === 'todo' && !!m.details?.error);
    node.duration = m.durationMs;
    if (m.toolName === 'todo' && m.isError === false && !node.error && Array.isArray(m.details?.todos))
      node.snapshot = {offset,length};
  }
  return node;
}

function latestTodos(fd, candidates) {
  for (const {id,snapshot:{offset,length}} of candidates.reverse()) {
    const bytes = Buffer.alloc(length);
    if (readSync(fd,bytes,0,length,offset) !== length) throw Error('Short read');
    const entry = JSON.parse(bytes.toString());
    if (entry.id !== id) throw Error('Session changed during read');
    const list = entry.message.details.todos;
    if (list.length > 2000) throw Error('Too many todos');
    const ids = new Set();
    if (list.every(t => {
      if (!Number.isSafeInteger(t?.id) || t.id <= 0 || ids.has(t.id)) return false;
      ids.add(t.id);
      return typeof t.text === 'string' && t.text.trim() && t.text.length <= 16384 && typeof t.done === 'boolean';
    })) return list.map(t => ({todoId:t.id,text:t.text,status:t.done ? 'completed' : 'pending',skills:[]}));
  }
}

function snapshot(fd, entries, session, status) {
  let tokens, outcome = 'active';
  const calls = new Map(), recent = new Map(), candidates = [];
  for (const entry of entries) {
    if (entry.role === 'user') {
      calls.clear(); recent.clear(); tokens = undefined; outcome = 'active';
    } else if (entry.role === 'assistant') {
      if (Number.isSafeInteger(entry.tokens) && entry.tokens >= 0) tokens = entry.tokens;
      outcome = ({stop:'ended',length:'ended',error:'failed',aborted:'interrupted'})[entry.stop] ?? 'active';
      for (const {id,name,kind,detail} of entry.calls) {
        calls.set(id,name);
        recent.set(id,{kind,state:'Started',timestamp:entry.timestamp,detail});
      }
    } else if (entry.role === 'toolResult') {
      const event = recent.get(entry.callId);
      if (!event || calls.get(entry.callId) !== entry.name) continue;
      calls.delete(entry.callId);
      recent.delete(entry.callId);
      if (Number.isSafeInteger(entry.duration) && entry.duration >= 0) event.detail.durationMs = entry.duration;
      recent.set(entry.callId,{...event,state:entry.error ? 'Failed' : 'Returned',timestamp:entry.timestamp});
      if (entry.snapshot) candidates.push(entry);
    }
  }
  const todos = latestTodos(fd,candidates);
  if (status === 'blocked') outcome = 'waiting';
  else if (status === 'working') outcome = 'active';
  else if (status === 'error') outcome = 'failed';
  else if (['idle','done'].includes(status) && outcome === 'active') outcome = 'ended';
  const result = empty('pi',session,'ready',todos?.length ? '' : 'No checklist reported for this session.');
  result.turn = {status:outcome,tokens,events:[...recent.values()].slice(-5).reverse()};
  if (todos?.length) result.plans = [{id:session,outcome:todos.every(t=>t.status === 'completed') ? 'finished' : 'active',steps:todos}];
  return result;
}

function fromFile(fd,size,session,leaf,status) {
  const rows = records(fd,size);
  const header = rows.next().value?.entry;
  if (header?.type !== 'session' || header.version !== 3 || header.id !== session)
    return empty('pi',session,'unsupported','Invalid Pi session header.');
  const byId = new Map();
  let latest;
  for (const row of rows) {
    const {id,parentId} = row.entry;
    if (byId.size >= maxEntries || typeof id !== 'string' || !id || id.length > 256 ||
        (parentId !== null && !byId.has(parentId)) || byId.has(id)) throw Error('Invalid tree');
    byId.set(id,compact(row));
    latest = id;
  }
  const branch = [];
  for (let cursor = leaf ?? latest; cursor != null;) {
    const node = byId.get(cursor);
    if (!node) throw Error('Missing branch');
    branch.push(node);
    cursor = node.parentId;
  }
  return snapshot(fd,branch.reverse(),session,status);
}

export async function read({session, sessionPath, leaf, status} = {}) {
  if (typeof session !== 'string' || !uuid.test(session)) return empty('pi',null,'waiting','Select a Pi session ID.');
  if (leaf === 'root') return empty('pi',session,'ready','No tasks on this branch.');
  if (leaf != null && (typeof leaf !== 'string' || !leaf || leaf.length > 256)) return empty('pi',session,'waiting','Invalid branch leaf.');
  const rootPath = process.env.PI_CODING_AGENT_SESSION_DIR || join(process.env.PI_CODING_AGENT_DIR || join(homedir(),'.pi','agent'),'sessions');
  try {
    const root = await realpath(rootPath);
    if (sessionPath != null && (typeof sessionPath !== 'string' || !isAbsolute(sessionPath))) throw new Error('Invalid path');
    const candidate = sessionPath ?? await lookup(root,session);
    if (!candidate) return empty('pi',session,'waiting','Session not found or ambiguous.');
    const file = await realpath(candidate);
    if (!file.startsWith(root + sep) || !basename(file).endsWith('_' + session + '.jsonl')) throw new Error('Invalid path');
    const handle = await open(file,'r');
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > maxBytes) return empty('pi',session,'waiting','Session exceeds the read limit.');
      return fromFile(handle.fd,stat.size,session,leaf,status);
    } finally { await handle.close(); }
  } catch {
    return empty('pi',session,'waiting','Pi session unavailable or invalid.');
  }
}
