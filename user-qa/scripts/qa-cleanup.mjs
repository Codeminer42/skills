#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { QA_BROWSER_SWITCH, readConfig } from './lib.mjs'

const QA_PORTS = readConfig().scratchPorts ?? []
const QA_WORKTREE = /\/user-qa-(pr-\d+|branch-[\w.-]+)\//
const QA_LABEL = 'user-qa'

const run = (cmd, args) => {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return null
  }
}
const lines = (output) => (output ? output.split('\n').filter(Boolean) : [])
const done = []

const kill = (pids, what) => {
  const live = pids.filter((pid) => run('kill', [pid]) !== null)
  if (live.length) done.push(`killed ${what} (pid ${live.join(', ')})`)
}

for (const port of QA_PORTS) kill(lines(run('lsof', ['-ti', `tcp:${port}`, '-sTCP:LISTEN'])), `the server on ${port}`)

const processes = lines(run('ps', ['-axo', 'pid=,command='])).map((line) => {
  const [, pid, command] = line.match(/^\s*(\d+)\s+(.*)$/)
  return { pid, command }
})
const QA_RUN = /^\S*node\s+\S*user-qa\/scripts\/qa-run\.mjs(\s|$)/
kill(processes.filter((p) => QA_RUN.test(p.command)).map((p) => p.pid), 'a stale qa-run')
kill(processes.filter((p) => p.command.includes('ms-playwright') && p.command.includes(QA_BROWSER_SWITCH)).map((p) => p.pid), 'a leftover QA browser')

const worktrees = lines(run('git', ['worktree', 'list', '--porcelain']))
  .filter((line) => line.startsWith('worktree '))
  .map((line) => line.slice('worktree '.length))
  .filter((path) => QA_WORKTREE.test(`${path}/`))
for (const path of worktrees) {
  if (run('git', ['worktree', 'remove', '--force', path]) !== null) done.push(`removed the worktree ${path}`)
}
run('git', ['worktree', 'prune'])

const stoppedQaContainers = run('docker', ['ps', '-a', '--filter', `label=${QA_LABEL}`,
  '--filter', 'status=exited', '--filter', 'status=created', '--filter', 'status=dead', '--format', '{{.ID}}\t{{.Names}}\t{{.State}}'])
if (stoppedQaContainers === null) {
  done.push('skipped Docker: not installed or the daemon is not running')
} else {
  for (const [id, name, state] of lines(stoppedQaContainers).map((line) => line.split('\t'))) {
    if (run('docker', ['rm', id]) !== null) done.push(`removed the ${state} container ${name}`)
  }
}

console.log(done.length ? done.map((line) => `- ${line}`).join('\n') : 'nothing to clean up')
