import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { basename } from 'node:path';

const run = promisify(execFile);
const sources = ['codex','opencode','pi'];
const piFile = /_([a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12})\.jsonl$/i;

// Pi and Codex both use UUIDs. Use the terminal's binding or an explicit
// source, never the newest transcript from a shared working directory.
function piBinding(value, pid) {
  const match = /^([a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}):([1-9]\d{0,9}):([a-f\d]{8}|root)?$/i.exec(value ?? '');
  if (!match) return;
  if (Number(match[2]) !== pid) {
    try { process.kill(Number(match[2]),0); } catch { return; }
  }
  return {session:match[1],leaf:match[3]};
}

export async function terminalInfo(input) {
  let {terminal, pid, title, source, session, cwd, status, sessionPath, binding} = input;
  let tracker;
  if (session?.startsWith('pi:')) {
    source = 'pi';
    session = session.slice(3);
  }
  // TUI pane IDs are not hc addresses. Never accidentally resolve a remote address locally.
  if (terminal?.includes('/')) return {terminal};
  if (/^t[a-z0-9]+$/.test(terminal ?? '')) {
    const {stdout} = await run('hc', ['get',terminal,'--json'], {timeout:1200,maxBuffer:256*1024});
    const info = JSON.parse(stdout);
    if (info.address !== terminal || info.state !== 'live') throw Error('Terminal closed');
    const fg = info.foreground;
    const app = basename(fg?.name ?? '');
    const kind = sources.includes(app) ? app : info.status?.app;
    if (!session && !sources.includes(kind)) return {terminal};
    source = session ? (source ?? (session.startsWith('ses_') ? 'opencode' : kind === 'pi' ? 'pi' : 'codex')) : kind;
    if (kind === 'codex' && source === kind) tracker = info.labels?.tasks_from;
    binding = kind === 'pi' ? info.labels?.tasks_pi : undefined;
    pid = fg?.pid;
    title = info.title;
    status = info.status?.state;
    cwd = fg?.cwd ?? info.cwd;
  }
  if (!source && session) source = session.startsWith('ses_') ? 'opencode' : 'codex';
  const info = {source, session, tracker, pid:pid ? Number(pid) : undefined, terminal, cwd, title, status};
  if (source === 'pi') {
    const ref = piBinding(binding, info.pid);
    const fileId = piFile.exec(sessionPath ?? '')?.[1];
    info.session = session || fileId || ref?.session;
    if (sessionPath && (!session || fileId === session)) info.sessionPath = sessionPath;
    if (ref && ref.session === info.session) info.leaf = ref.leaf;
    else if (session && session !== fileId) info.status = undefined;
  }
  return info;
}

// The parent must opt in for one exact pair of sessions. No inherited links,
// shell commands or file paths are accepted from a terminal label.
export async function linkedPi({terminal, tracker}, session) {
  if (!session || typeof tracker !== 'string') return;
  const parts = tracker.split(':');
  const [owner,child,expected] = parts;
  if (parts.length !== 3 || owner !== session || !/^t[a-z0-9]+$/.test(child)) return;
  try {
    const {stdout} = await run('hc',['get',child,'--json'],{timeout:1200,maxBuffer:256*1024});
    const info = JSON.parse(stdout);
    if (info.address !== child || info.parent !== terminal || info.state !== 'live' || info.status?.app !== 'pi') return;
    const ref = piBinding(info.labels?.tasks_pi,info.foreground?.pid);
    if (ref?.session === expected) return {...ref,terminal:child,status:info.status.state};
  } catch { /* The child may have closed between reads. */ }
}
