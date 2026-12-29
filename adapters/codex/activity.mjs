// Display only known tool names and command words. Never evaluate a shell
// string or forward paths, environment values, flags, queries or script bodies.
const commands = new Map([
  ['git','add branch checkout clone commit diff fetch log merge pull push rebase restore rev-parse show status switch tag'],
  ['gh','api auth issue pr repo run workflow'], ['npm','ci install pack run test view'],
  ['pnpm','build install run test'], ['yarn','build install run test'], ['cargo','build check test'],
  ['go','build run test'], ['docker','build compose ps run'], ['herdr','pane plugin server workspace'],
  ['herdr-app','commands do ls status'], ['hc','get ls'], ['node','--test'], ['codex','app-server exec'],
]);
const third = new Map([
  ['gh pr','checks create diff edit list view'], ['gh run','list rerun view watch'],
  ['npm run','build check dev lint test typecheck'], ['herdr plugin','action list'],
]);
const binaries = new Set(('awk bash cat cd chmod cmp cp curl date find grep head jq ls make mkdir mv ' +
  'npx perl pwd python python3 rg sed sh sleep sort sqlite3 tail tar tsc unzip wc which xargs zsh').split(' '));
const tools = new Map([
  ['exec_command','exec_command'], ['shell_command','shell_command'], ['exec','functions.exec'], ['wait','functions.wait'], ['sleep','clock.sleep'],
  ['apply_patch','apply_patch'], ['view_image','view_image'], ['write_stdin','write_stdin'],
  ['web_search','web_search'], ['request_user_input_async','Request user input'],
  ['send_message_to_user_async','Send update'], ['skill','Invoke skill'],
  ['read_file','read_file'], ['list_files','list_files'], ['search_files','search_files'],
  ['list_mcp_resources','list_mcp_resources'], ['read_mcp_resource','read_mcp_resource'],
  ['get_issue','get_issue'], ['get_pull_request','get_pull_request'], ['search_code','search_code'],
]);

function commandTitle(command) {
  if (Array.isArray(command)) {
    const [bin,flag,script] = command;
    if (!command.slice(0,3).every(x=>typeof x === 'string')) return;
    command = /^(?:\/bin\/)?(?:ba|z)?sh$/.test(bin) && /^-l?c$/.test(flag)
      ? script : command.slice(0,3).join(' ');
  }
  if (typeof command !== 'string') return;
  const text = command.slice(0,2048).trim();
  // Skip common setup prefixes, without inspecting pipelines or script bodies.
  const body = text.replace(/^(?:(?:export [A-Za-z_]\w*=[^;\n]*|set -[euox]+|cd [^;&\n]+)(?:;|&&|\n)\s*)+/,'');
  const words = body.split(/[;&|\n<>]/,1)[0].split(/\s+/);
  if (words[0] === 'env') {
    words.shift();
    if (words[0] === '-i') words.shift();
  }
  while (/^[a-zA-Z_]\w*=/.test(words[0])) words.shift();
  const [bin,arg,sub] = words;
  if (bin === './install.sh' || bin === './uninstall.sh') return bin;
  if (binaries.has(bin)) return bin;
  if (!commands.has(bin)) return 'Shell command';
  if (!commands.get(bin).split(' ').includes(arg)) return bin;
  const pair = bin+' '+arg;
  return third.get(pair)?.split(' ').includes(sub) ? pair+' '+sub : pair;
}

// Explanations are optional public tool metadata. Never use model reasoning,
// chat text, raw command text or output to guess a purpose.
function publicReason(value) {
  if (typeof value !== 'string' || value.length > 200 || !value.trim()) return;
  if (/[\p{Cc}\p{Cf}\\/@`$=<>|]/u.test(value) || /[\w.-]{24,}|\w\.\w|\d{6}/u.test(value)) return;
  if (/\b(?:auth(?:orization)?|bearer|token|secret|password|credential|api[-_ ]?key|private key)\b/i.test(value)) return;
  return value.trim();
}

export function actionDetail(item,kind) {
  if (!kind) return;
  let args;
  if (item.type === 'function_call' && typeof item.arguments === 'string' && item.arguments.length <= 65536) {
    try { args = JSON.parse(item.arguments); } catch { /* optional metadata */ }
  }
  const result = {};
  const name = item.type === 'McpToolCall' ? item.invocation?.tool ?? item.tool : item.name;
  const title = kind === 'Command' ? commandTitle(item.command ?? args?.cmd ?? args?.command) ?? tools.get(name)
    : kind === 'Response' ? (item.phase === 'commentary' ? 'Progress update' : 'Assistant message')
    : tools.get(name) ?? ({'File edit':'File changes',Search:'Web search',Skill:'Invoke skill'}[kind]);
  if (title) result.title = title;
  const why = publicReason(item.justification ?? args?.justification ?? item.description ?? args?.description);
  if (why) result.why = why;
  if (Number.isSafeInteger(item.exit_code)) result.exitCode = item.exit_code;
  const duration = item.duration;
  const ms = item.duration_ms ?? (Number.isInteger(duration?.secs) && Number.isInteger(duration?.nanos)
    ? duration.secs*1000+Math.round(duration.nanos/1e6) : null);
  if (Number.isSafeInteger(ms) && ms >= 0) result.durationMs = ms;
  return result;
}
