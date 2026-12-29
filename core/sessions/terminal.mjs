import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { basename } from 'node:path';

const run = promisify(execFile);
export async function terminalInfo(input) {
  let {terminal, pid, title, source, session, cwd} = input;
  let status = input.status;
  // TUI pane IDs are not hc addresses. Never accidentally resolve a remote address locally.
  if (terminal?.includes('/')) return {terminal};
  if (/^t[a-z0-9]+$/.test(terminal ?? '')) {
    const {stdout} = await run('hc', ['get',terminal,'--json'], {timeout:1200,maxBuffer:256*1024});
    const info = JSON.parse(stdout);
    if (info.address !== terminal || info.state !== 'live') throw new Error('Terminal closed');
    const fg = info.foreground;
    const app = basename(fg?.name ?? '');
    const kind = ['codex','opencode'].includes(app) ? app : info.status?.app;
    if (!session && !['codex','opencode'].includes(kind)) return {terminal};
    source = session ? (source ?? (session.startsWith("ses_") ? "opencode" : "codex")) : kind;
    pid = fg?.pid;
    title = info.title;
    status = info.status?.state;
    cwd = fg?.cwd ?? info.cwd;
  }
  if (!source && session) source = session.startsWith('ses_') ? 'opencode' : 'codex';
  return {source, session, pid: pid ? Number(pid) : undefined, terminal, cwd, title, status};
}
