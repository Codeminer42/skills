#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compareRuns, emptyLogins, loginFields, readTested, remoteApps, sameCode, shortCommit } from './evidence.mjs'
import { fail as failWith } from './lib.mjs'

const RUNNER = join(dirname(fileURLToPath(import.meta.url)), 'qa-run.mjs')
const RUNNER_VALUE_FLAGS = ['--only', '--workers', '--browser']
const RUNNER_SWITCHES = ['--headed', '--no-trace']

const usage = `usage:
  qa-replay.mjs <scenarios.json> --served-from <checkout> [--apps <app>=<URL>,...]
                                                               replay on apps you brought up yourself from that checkout
  also: [--out <folder>] [--other-code] [--only A,B] [--workers N] [--browser chromium|firefox] [--headed] [--no-trace]

Plays the scenario file a QA page published, on your machine and with your own logins, and
compares every step with what the author's run recorded. Exits 1 when any step ended differently.`

const fail = (message) => failWith('qa-replay', message)

const [filePath, ...flags] = process.argv.slice(2)
if (!filePath || filePath.startsWith('--')) fail(usage)
const valueOf = (flag) => (flags.includes(flag) ? flags[flags.indexOf(flag) + 1] : undefined)

if (!existsSync(filePath)) fail(`no file at ${filePath}`)
const published = JSON.parse(readFileSync(filePath, 'utf8'))
if (!published.recorded || !published.tested?.commit) {
  fail(`${filePath} is not a scenario file from a QA page: it has no "recorded" results or no "tested.commit". Download scenarios.json from the page.`)
}

const servedFrom = valueOf('--served-from')
if (!servedFrom) fail(`say which checkout the apps serve, with --served-from <checkout>\n${usage}`)
if (!existsSync(servedFrom)) fail(`no checkout at ${servedFrom}`)

const apps = { ...published.apps }
const chosen = {}
for (const pair of (valueOf('--apps') ?? '').split(',').filter(Boolean)) {
  const [name, ...url] = pair.split('=')
  if (!(name in apps) || !url.length) fail(`--apps takes ${Object.keys(apps).map((app) => `${app}=<URL>`).join(',')}, got "${pair}"`)
  chosen[name] = url.join('=')
}
Object.assign(apps, chosen)
const remote = remoteApps(published.apps, chosen)
if (remote.length) {
  fail(`the scenario file points ${remote.map(({ name, url }) => `${name} at ${url}`).join(', ')}, which is not on this machine. Your own logins are typed into these apps, so a replay plays only on this machine or on addresses you name yourself. Bring the apps up from the checkout and pass --apps ${remote.map(({ name }) => `${name}=<URL>`).join(',')}, taking the URLs from your .claude/user-qa.json, never from the file.`)
}

const here = readTested(servedFrom)
const match = sameCode(published.tested, here)
const recordedOn = `${shortCommit(published.tested.commit)}${published.tested.changedFileCount ? ` plus local changes to ${published.tested.changedFileCount} files` : ''}`
if (match === 'different' && !flags.includes('--other-code')) {
  fail(`the author's run was on ${recordedOn}; ${servedFrom} is at ${shortCommit(here.commit)}${here.changedFileCount ? ' plus local changes' : ''}. Check out the same commit, or pass --other-code to replay on this one and have the result say so.`)
}

const outDir = resolve(valueOf('--out') ?? join('qa-runs', `qa-replay-${published.key}`))
mkdirSync(outDir, { recursive: true })
const roles = [...new Set(published.scenarios.flatMap((scenario) => scenario.steps.flatMap((step) => (step.do ?? []).filter((op) => 'login' in op).map((op) => op.login))))]
const credentialsPath = join(outDir, '.credentials.json')
const fields = loginFields(published.login)
const credentials = existsSync(credentialsPath) ? JSON.parse(readFileSync(credentialsPath, 'utf8')) : {}
const empty = emptyLogins(credentials, roles, fields)
if (empty.length) {
  fail(`fill in your own logins for ${empty.join(', ')} first. Run node ${join(dirname(RUNNER), 'qa-logins.mjs')} ${outDir} ${roles.join(' ')}, then open ${credentialsPath} in your editor. Don't paste a password in the chat.`)
}

const { recorded, ...scenarios } = published
const qaPath = join(outDir, 'qa.json')
const earlier = flags.includes('--only') && existsSync(qaPath) ? { scenarios: JSON.parse(readFileSync(qaPath, 'utf8')).scenarios } : {}
writeFileSync(qaPath, `${JSON.stringify({ ...scenarios, ...earlier, apps, tested: { from: servedFrom } }, null, 2)}\n`)

const runnerArgs = [
  ...RUNNER_VALUE_FLAGS.flatMap((flag) => (flags.includes(flag) ? [flag, valueOf(flag)] : [])),
  ...RUNNER_SWITCHES.filter((flag) => flags.includes(flag)),
]
const played = spawnSync(process.execPath, [RUNNER, qaPath, ...runnerArgs], { stdio: 'inherit' })
if (played.status !== 0) fail('qa-run.mjs stopped before the scenarios finished; nothing was compared')

const replayed = JSON.parse(readFileSync(qaPath, 'utf8'))
const comparison = compareRuns(recorded, replayed)
const report = {
  key: published.key,
  recorded: { commit: published.tested.commit, changedFileCount: published.tested.changedFileCount ?? 0, driver: published.driver, date: published.date },
  replayed: { commit: replayed.tested.commit, changedFileCount: replayed.tested.changedFileCount ?? 0, driver: replayed.driver, at: replayed.tested.at },
  code: match,
  ...comparison,
}
writeFileSync(join(outDir, 'replay.json'), `${JSON.stringify(report, null, 2)}\n`)

console.log(`\nreplay of ${published.key}: ${comparison.same} of ${comparison.compared} steps ended as the author's run recorded`)
console.log(`author:  ${recordedOn}, ${published.driver}`)
console.log(`replay:  ${shortCommit(replayed.tested.commit)}${replayed.tested.changedFileCount ? ' plus local changes' : ''}, ${replayed.driver}`)
if (match === 'same-commit-with-changes') {
  console.log(`! the author's run had local changes to ${published.tested.changedFileCount} files (${(published.tested.changedFiles ?? []).join(', ')}); the page's Setup says how to make them`)
}
if (match === 'same-commit-changed-here') {
  console.log(`! ${servedFrom} has local changes to ${here.changedFileCount ?? 'some'} files (${(here.changedFiles ?? []).join(', ')}) that the author's run did not have, so a difference may come from them`)
}
if (match === 'different') console.log('! replayed on other code (--other-code), so a difference may come from the code and not from the run')
for (const difference of comparison.different) {
  console.log(`  ${difference.step}: recorded ${difference.recorded}, replayed ${difference.replayed}${difference.error ? `\n     ${difference.error}` : ''}`)
}
console.log(`evidence: ${outDir}`)
process.exit(comparison.different.length ? 1 : 0)
