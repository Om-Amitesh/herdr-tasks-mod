import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { basename } from 'node:path';

const run = promisify(execFile);
const sources = ['codex','opencode','pi'];
const piFile = /_([a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12})\.jsonl$/i;

// hc reports the leader of the foreground process group. A wrapper may
// have launched Pi in that group. Liveness alone never establishes ownership.
async function foregroundMember(pid, foreground) {
  if (!Number.isSafeInteger(foreground) || foreground <= 0 || pid > 2147483647) return false;
  try {
    process.kill(pid,0);
    if (pid === foreground) return true;
    const {stdout} = await run('/bin/ps',['-o','pgid=','-p',String(pid)],{timeout:500,maxBuffer:128});
    return Number(stdout.trim()) === foreground;
  } catch { return false; }
}

// The UUID identifies a session. A leaf only has meaning within that UUID.
// If the native report and extension disagree, wait for the switch to finish.
async function piSession({binding, pid, hostSession, sessionPath}) {
  const fileId = piFile.exec(sessionPath ?? '')?.[1];
  if (sessionPath && (!fileId || (hostSession && hostSession !== fileId))) return;
  const session = hostSession || fileId;
  if (!binding) return session ? {session,sessionPath} : undefined;
  const match = /^([a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}):([1-9]\d{0,9}):([a-f\d]{8}|root)$/i.exec(binding);
  if (!match || (session && session !== match[1])) return;
  if (!await foregroundMember(Number(match[2]),Number(pid))) return;
  return {session:match[1],leaf:match[3],sessionPath};
}

function piHost(info) {
  const ref = info.agent_session;
  const app = basename(info.foreground?.name ?? '');
  if ([app, info.status?.app, ref?.agent].some(name => sources.includes(name) && name !== 'pi')) return {};
  const reported = info.status?.session_id ?? info.agent_session_id;
  if (ref?.kind === 'id' && reported && ref.value !== reported) return {};
  return {
    hostSession:ref?.kind === 'id' ? ref.value : reported,
    sessionPath:ref?.kind === 'path' ? ref.value : undefined,
    binding:info.labels?.tasks_pi, pid:info.foreground?.pid,
  };
}

export async function terminalInfo(input) {
  let {terminal, pid, title, source, session, cwd, status, sessionPath, binding, hostSession} = input;
  let tracker;
  // TUI targets expose their native session for navigation. Only an explicit
  // pin or CLI --session may override a conflicting foreground report.
  if (input.pinned === false && source === 'pi') session = undefined;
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
    ({binding,hostSession,sessionPath} = kind === 'pi' ? piHost(info) : {});
    pid = fg?.pid;
    title = info.title;
    status = info.status?.state;
    cwd = fg?.cwd ?? info.cwd;
  }
  if (!source && session) source = session.startsWith('ses_') ? 'opencode' : 'codex';
  const info = {source, session, tracker, pid:pid ? Number(pid) : undefined, terminal, cwd, title, status};
  if (source === 'pi') {
    const ref = await piSession({binding,pid,hostSession,sessionPath});
    if (ref && (!session || ref.session === session)) Object.assign(info,ref);
    else {
      info.status = undefined;
      if (!session && (binding || hostSession || sessionPath)) info.ambiguous = true;
    }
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
    const host = piHost(info);
    if (!host.binding) return;
    const ref = await piSession(host);
    if (ref?.session === expected) return {...ref,terminal:child,status:info.status.state};
  } catch { /* The child may have closed between reads. */ }
}
