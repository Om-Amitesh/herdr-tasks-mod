import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { withPanel } from '../herdr-app/layout.mjs';

const [operation, ...flags] = process.argv.slice(2);
const remove = operation === 'uninstall';
const home = homedir();
const root = resolve(process.env.XDG_DATA_HOME || join(home,'.local/share'),'herdr-tasks');
const app = resolve(process.env.HERDR_APP_HOME || join(home,'.config/herdr-app'));
const plugin = join(root,'herdr-tui');
const layout = join(app,'layouts/tasks.json');
const receipt = join(root,'installation.json');
const read = path => readFileSync(path,'utf8');
const hash = text => createHash('sha256').update(text).digest('hex');
const available = cmd => process.env.PATH.split(':').some(dir => existsSync(join(dir,cmd)));
const pluginCommand = (...args) => {
  const result = JSON.parse(execFileSync('herdr',['plugin',...args],{encoding:'utf8',timeout:10000}));
  if (!result.result) throw Error('Herdr plugin command failed');
  return result.result;
};
const common = ['bin/tasks.mjs','core/sessions/terminal.mjs','core/tasks/view.mjs','core/activity/skills.mjs',
  'adapters/codex/index.mjs','adapters/codex/activity.mjs','adapters/opencode/index.mjs','adapters/pi/index.mjs','LICENSE'];
const tuiFiles = ['herdr-plugin.toml','tasks/host.mjs','tasks/view.mjs','tasks/open.mjs','tasks/pane.mjs'];
const desktopFiles = ['tasks/main.js','tasks/model.js','tasks/dots.svg','tasks/mod.json','tasks-toggle/main.js','tasks-toggle/mod.json'];

function write(path, text) {
  mkdirSync(dirname(path),{recursive:true});
  const tmp = path + '.new-' + process.pid;
  writeFileSync(tmp,text,{flag:'wx'});
  renameSync(tmp,path);
}

function setup() {
  if (!['install','uninstall'].includes(operation) || flags.some(f=> !['--app','--tui','--pi'].includes(f)))
    throw Error('Usage: ./install.sh [--app] [--tui] [--pi] or ./uninstall.sh');
  if (+process.versions.node.split('.')[0]<20) throw Error('Node 20 or newer required.');
  const previous = existsSync(receipt) ? JSON.parse(read(receipt)) : null;
  if (previous && (previous.format !== 1 || previous.root !== root || previous.app !== app))
    throw Error('Installation location changed. Use the original HOME and Herdr paths.');
  if (remove && !previous) return console.log('No managed installation found.');
  const pi = previous?.pi || (!remove && flags.includes('--pi'));
  const explicit = flags.includes('--app') || flags.includes('--tui');
  const desktop = previous?.desktop || (!remove && (explicit ? flags.includes('--app') : existsSync(join(app,'layouts/main.json'))));
  const tui = previous?.tui || (!remove && (explicit ? flags.includes('--tui') : available('herdr')));
  if (!desktop && !tui) throw Error('Tasks requires a Herdr client. Open Herdr App once or install the Herdr TUI.');
  if (!remove && !available('sqlite3')) throw Error('Install sqlite3 with JSON support first.');
  const files = new Map();
  const add = (src, path, transform = x=>x) => files.set(path, remove ? null : transform(read(src)));
  if (pi) add('integrations/pi/herdr-tasks.js',join(home,'.pi/agent/extensions/herdr-tasks.js'));
  for (const file of common) add(file,join(root,file));
  if (desktop) {
    for (const file of desktopFiles)
      add('herdr-app/'+file,join(app,'mods',file),s=>s.replace('"__TASKS_ROOT__"',()=>JSON.stringify(root)));
    add(join(app,'layouts/main.json'),layout,s=>JSON.stringify(withPanel(JSON.parse(s)),null,2)+'\n');
  }
  if (tui) for (const file of tuiFiles)
    add('herdr-tui/'+file,join(plugin,file),s=>s.replace('"__TASKS_ROOT__"',()=>JSON.stringify(root)));

  const old = new Map();
  for (const path of files.keys()) {
    const stat = lstatSync(path,{throwIfNoEntry:false});
    if (!stat) continue;
    if (!stat.isFile() || !previous?.hashes?.[path]) throw Error('Unmanaged file, stopping: '+path);
    const content = read(path);
    if (hash(content) !== previous.hashes[path]) {
      if (path !== layout) throw Error('Modified file, stopping: '+path);
      console.log('Preserving personal layout edits. If the Tasks button is missing, see herdr-app/README.md.');
      files.delete(path);
    }
    old.set(path,content);
  }
  let disabled = false;
  if (tui) {
    const existing = pluginCommand('list','--json').plugins.find(p=>p.plugin_id==='herdr.tasks');
    if (existing && (!previous?.tui || existing.plugin_root !== plugin))
      throw Error('A different herdr.tasks plugin is installed.');
    disabled = existing?.enabled === false;
    if (remove && existing) pluginCommand('unlink','herdr.tasks');
  }
  if (remove) {
    for (const path of files.keys()) if (old.has(path)) unlinkSync(path);
    unlinkSync(receipt);
    for (const dir of ['herdr-tui/tasks','herdr-tui','core/activity','core/sessions','core/tasks','core',
      'adapters/codex','adapters/opencode','adapters/pi','adapters','bin','']) {
      try { rmdirSync(join(root,dir)); } catch (e) { if (!['ENOTEMPTY','ENOENT'].includes(e.code)) throw e; }
    }
    if (desktop) for (const mod of ['tasks','tasks-toggle']) try { rmdirSync(join(app,'mods',mod)); } catch (e) { if (!['ENOTEMPTY','ENOENT'].includes(e.code)) throw e; }
    return console.log('Removed managed files. Personal settings were preserved.');
  }
  const changed = [];
  const hashes = {...previous?.hashes};
  try {
    for (const [path,text] of files) {
      hashes[path] = hash(text);
      if (old.get(path) === text) continue;
      write(path,text);
      changed.push(path);
    }
    if (tui) pluginCommand('link',plugin,...(disabled ? ['--disabled'] : []));
    write(receipt,JSON.stringify({format:1,root,app,desktop,tui,pi,hashes},null,2)+'\n');
  } catch (error) {
    for (const path of changed.reverse()) old.has(path) ? write(path,old.get(path)) : unlinkSync(path);
    throw error;
  }
  console.log('Installed Herdr Tasks in '+root);
  if (desktop) console.log('Switch to the tasks layout (herdr-app do layout.switch --name tasks), then click Tasks on the right.');
  if (tui) console.log('Open using herdr plugin action invoke herdr.tasks.open');
  for (const name of ['codex','opencode']) if (!available(name)) console.log(name+' not on PATH. Its adapter will remain available.');
}
try { setup(); } catch (error) { console.error(error.message); process.exitCode = 1; }
