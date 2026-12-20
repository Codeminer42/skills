import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const TARGET_IDENTITY = ['role', 'name', 'label', 'placeholder', 'text']
const TARGET_VERBS = ['click', 'tick', 'fill', 'select']
const SCENARIO_FIELDS = ['id', 'name', 'fullFlow', 'role', 'app', 'viewport', 'serial', 'startAt']
const STEP_FIELDS = ['do', 'check', 'action', 'expected', 'shot', 'fullPage']
const RUN_FIELDS = ['key', 'title', 'branch', 'base', 'mode', 'modeReason', 'driver', 'date', 'apps', 'login', 'readFirst', 'setup', 'accounts', 'notTestable', 'needsLive']
const CHANGED_FILES_SHOWN = 40

const pick = (source, fields) => Object.fromEntries(fields.filter((field) => source[field] !== undefined).map((field) => [field, source[field]]))

const stable = (value) =>
  Array.isArray(value) ? `[${value.map(stable).join(',')}]`
    : value && typeof value === 'object' ? `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`
    : JSON.stringify(value)

const asTarget = (target) => (typeof target === 'string' ? { text: target } : target)

export const targetKey = (target) => stable(pick(asTarget(target), TARGET_IDENTITY))

const label = (target) => {
  if (typeof target === 'string') return `**${target}**`
  const name = target.name ?? target.label ?? target.placeholder ?? target.text
  return target.role && !target.name ? `the ${target.role}` : `**${name}**`
}

const shownValue = (value = '') =>
  /\$\{password\}/.test(value) ? 'the password' : /\$\{\w+\}/.test(value) ? `the ${value.match(/\$\{(\w+)\}/)[1]}` : `\`${value}\``

export const describeOp = (op) => {
  if ('login' in op) return `Log in as the **${op.login}**`
  if ('goto' in op) return `Open \`${op.goto}\``
  if ('click' in op) return `Click ${label(op.click)}`
  if ('tick' in op) return `Tick ${label(op.tick)}`
  if ('fill' in op) return `Type ${shownValue(op.value)} in ${label(op.fill)}`
  if ('select' in op) return `Choose **${op.option}** in ${label(op.select)}`
  if ('press' in op) return `Press **${op.press}**`
  if ('reload' in op) return 'Reload the page'
  if ('back' in op) return "Press the browser's **Back** button"
  if ('wait' in op) return null
  if ('see' in op) return `${label(op.see)} is shown`
  if ('notSee' in op) return `${label(op.notSee)} is not shown`
  if ('url' in op) return `The address contains \`${op.url}\``
  return null
}

export const describe = (ops = []) => ops.map(describeOp).filter(Boolean).join(', then ')

function* steps(data) {
  for (const scenario of data.scenarios ?? []) {
    for (const [index, step] of (scenario.steps ?? []).entries()) yield { id: `${scenario.id}.${index + 1}`, scenario, step }
  }
}

const shownTargets = (step) => [
  ...(step.check ?? []).filter((assertion) => 'see' in assertion).map((assertion) => assertion.see),
  ...(step.do ?? []).flatMap((op) => TARGET_VERBS.filter((verb) => verb in op).map((verb) => op[verb])),
]

export const negativeChecks = (data) =>
  [...steps(data)].flatMap(({ id, step }) =>
    (step.check ?? []).filter((assertion) => 'notSee' in assertion).map((assertion) => ({ step: id, status: step.status, assertion })))

export const uncontrolledNegatives = (data, { passedOnly = false } = {}) => {
  const shown = new Set([...steps(data)]
    .filter(({ step }) => !passedOnly || step.status === 'pass')
    .flatMap(({ step }) => shownTargets(step).map(targetKey)))
  return negativeChecks(data)
    .filter(({ assertion, status }) => !assertion.noControl && (!passedOnly || status === 'pass') && !shown.has(targetKey(assertion.notSee)))
    .map(({ step, assertion }) => ({ step, target: assertion.notSee }))
}

export const assumedAbsent = (data) =>
  negativeChecks(data).filter(({ assertion }) => assertion.noControl)
    .map(({ step, assertion }) => ({ step, check: describeOp(assertion), why: assertion.noControl }))

const checksOf = (scenario) => (scenario.steps ?? []).flatMap((step) => step.check ?? [])

export const rememberFirstChecks = (first, scenarios) => {
  const remembered = { ...first }
  for (const scenario of scenarios) {
    const checks = checksOf(scenario)
    if (!remembered[scenario.id] && checks.length) remembered[scenario.id] = checks
  }
  return remembered
}

const without = (from, taken) => {
  const left = taken.map(stable)
  return from.filter((item) => {
    const at = left.indexOf(stable(item))
    if (at === -1) return true
    left.splice(at, 1)
    return false
  })
}

export const checkChanges = (first, data) => {
  const earlier = new Map((data.checkChanges ?? []).map((change) => [change.scenario, change]))
  return Object.entries(first).flatMap(([id, firstChecks]) => {
    const scenario = (data.scenarios ?? []).find((candidate) => candidate.id === id)
    const now = scenario ? checksOf(scenario) : []
    const removed = without(firstChecks, now)
    if (!removed.length) return []
    const removedNow = removed.map(describeOp)
    const before = earlier.get(id)
    const why = stable(before?.removed) === stable(removedNow) ? before.why : undefined
    return [{
      scenario: id,
      ...(scenario ? {} : { scenarioRemoved: true }),
      removed: removedNow,
      added: without(now, firstChecks).map(describeOp),
      ...(why ? { why } : {}),
    }]
  })
}

export const secretsIn = (text, credentials) =>
  Object.entries(credentials ?? {}).flatMap(([role, fields]) =>
    Object.entries(fields ?? {})
      .filter(([field, value]) => field !== 'email' && typeof value === 'string' && value.length >= 4 && (text.includes(value) || text.includes(JSON.stringify(value).slice(1, -1))))
      .map(([field]) => `${role}.${field}`))

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '0.0.0.0'])

export const isLocalAddress = (address) => {
  let url
  try {
    url = new URL(address)
  } catch {
    return false
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
  return LOCAL_HOSTS.has(url.hostname) || url.hostname.endsWith('.localhost') || /^127\.\d+\.\d+\.\d+$/.test(url.hostname)
}

export const remoteApps = (apps, chosen = {}) =>
  Object.entries(apps ?? {})
    .filter(([name, url]) => !(name in chosen) && !isLocalAddress(url))
    .map(([name, url]) => ({ name, url }))

export const originOf = (address) => {
  try {
    const { origin } = new URL(address)
    return origin === 'null' ? null : origin
  } catch {
    return null
  }
}

export const credentialFields = (value) => [...String(value ?? '').matchAll(/\$\{(\w+)\}/g)].map((match) => match[1])

export const loginFields = (login) => {
  const fields = [...new Set((login?.do ?? []).flatMap((op) => credentialFields(op.value)))]
  return fields.length ? fields : ['email', 'password']
}

export const emptyLogins = (credentials, roles, fields) =>
  roles.flatMap((role) => fields.filter((field) => typeof credentials?.[role]?.[field] !== 'string' || credentials[role][field] === '').map((field) => `${role}.${field}`))

export const publishedTested = (tested) => {
  if (!tested?.commit) return undefined
  const { from, ...shareable } = tested
  return shareable
}

export const scenarioFile = (data) => ({
  ...pick(data, RUN_FIELDS),
  ...(data.pr ? { pr: pick(data.pr, ['number', 'url']) } : {}),
  tested: publishedTested(data.tested),
  result: { summary: data.result.summary },
  scenarios: data.scenarios.map((scenario) => ({
    ...pick(scenario, SCENARIO_FIELDS),
    steps: scenario.steps.map((step) => pick(step, STEP_FIELDS)),
  })),
  recorded: Object.fromEntries([...steps(data)].filter(({ step }) => step.status).map(({ id, step }) => [id, step.status])),
})

export const compareRuns = (recorded, replayed) => {
  const ran = [...steps(replayed)].filter(({ scenario }) => scenario.result)
  const different = ran
    .filter(({ id, step }) => recorded[id] !== step.status)
    .map(({ id, step }) => ({ step: id, recorded: recorded[id] ?? 'not recorded', replayed: step.status, ...(step.error ? { error: step.error } : {}) }))
  return { compared: ran.length, same: ran.length - different.length, different }
}

export const sameCode = (recorded, other) => {
  if (!recorded?.commit) return 'unknown'
  if (recorded.tree && recorded.tree === other.tree) return 'same'
  if (recorded.commit !== other.commit) return 'different'
  if (recorded.changedFiles?.length) return 'same-commit-with-changes'
  return recorded.tree && other.tree ? 'same-commit-changed-here' : 'same'
}

export const shortCommit = (commit) => String(commit ?? '').slice(0, 9)

export const testedLine = (tested) => {
  if (!tested?.commit) return null
  const changes = tested.changedFileCount ?? tested.changedFiles?.length ?? 0
  return `\`${shortCommit(tested.commit)}\`${changes ? ` plus local changes to ${changes} ${changes === 1 ? 'file' : 'files'}` : ''}`
}

const gitOutput = (dir, args, env = {}) =>
  execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })

const git = (dir, args, env) => gitOutput(dir, args, env).trim()

export const treeOf = (dir, commit) => {
  try {
    return git(dir, ['rev-parse', `${commit}^{tree}`])
  } catch {
    return null
  }
}

export const readTested = (from) => {
  const dir = resolve(from)
  if (!existsSync(dir)) throw new Error(`"tested.from" is ${dir}, which does not exist`)
  const commit = git(dir, ['rev-parse', 'HEAD'])
  const scratch = mkdtempSync(join(tmpdir(), 'user-qa-index-'))
  try {
    // Never copy the real index here: its cached file stats make git skip a file edited
    // in the same second as the last index write, leaving that edit out of the tree.
    const scratchIndex = join(scratch, 'index')
    git(dir, ['read-tree', 'HEAD'], { GIT_INDEX_FILE: scratchIndex })
    git(dir, ['add', '-A'], { GIT_INDEX_FILE: scratchIndex })
    const tree = git(dir, ['write-tree'], { GIT_INDEX_FILE: scratchIndex })
    const changed = gitOutput(dir, ['status', '--porcelain']).split('\n').filter(Boolean).map((line) => line.slice(3))
    return {
      from,
      commit,
      tree,
      ...(changed.length ? { changedFiles: changed.slice(0, CHANGED_FILES_SHOWN), changedFileCount: changed.length } : {}),
      at: new Date().toISOString(),
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}
