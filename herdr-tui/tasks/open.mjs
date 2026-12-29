import { execFileSync } from 'node:child_process'

execFileSync(process.env.HERDR_BIN_PATH || 'herdr', [
  'plugin', 'pane', 'open', '--plugin', 'herdr.tasks',
  '--entrypoint', 'tasks', '--direction', 'right',
], { stdio: 'inherit' })
