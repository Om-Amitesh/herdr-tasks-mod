// Optional Pi extension. Report identity only, never task text, paths or prompts.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
export default function tasks(pi) {
  const terminal = process.env.HC_TERMINAL_ID;
  const pane = process.env.HERDR_PANE_ID;
  const tui = process.env.HERDR_ENV === '1' && !!process.env.HERDR_SOCKET_PATH && !!pane;
  if (!tui && !/^t[a-z0-9]+$/.test(terminal ?? '')) return;

  let last;
  async function report(event, ctx) {
    if (ctx.mode !== 'tui') return;
    const manager = ctx.sessionManager;
    const id = manager.getSessionId();
    // During a run follow the newest persisted entry. Navigation and settlement
    // publish the exact leaf even if the switch appended no entry.
    const leaf = event.type === 'agent_start' ? '' : manager.getLeafId() ?? 'root';
    const value = event.type === 'session_shutdown' || !manager.getSessionFile()
      ? '' : id + ':' + process.pid + ':' + leaf;
    if (last === value) return;
    const command = tui ? 'herdr' : 'hc';
    const args = tui
      ? ['pane','report-metadata',pane,'--source','herdr-tasks',
        ...(value ? ['--token','tasks_pi='+value] : ['--clear-token','tasks_pi'])]
      : ['label',terminal,'tasks_pi='+value];
    try {
      await run(command,args,{timeout:1200});
      last = value;
    } catch { /* A missing host leaves manual pinning available. */ }
  }
  for (const event of ['session_start','session_tree','agent_start','agent_settled','session_shutdown'])
    pi.on(event,report);
}
