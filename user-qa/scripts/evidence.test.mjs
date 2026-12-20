import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import {
  assumedAbsent,
  checkChanges,
  compareRuns,
  credentialFields,
  emptyLogins,
  isLocalAddress,
  loginFields,
  originOf,
  remoteApps,
  readTested,
  rememberFirstChecks,
  sameCode,
  scenarioFile,
  secretsIn,
  testedLine,
  treeOf,
  uncontrolledNegatives,
} from './evidence.mjs'

const deleteButton = { role: 'button', name: 'Delete project' }

const run = (scenarios) => ({
  key: 'PR-1',
  title: 'Delete a project',
  branch: 'feat/delete-project',
  base: 'main',
  mode: 'live',
  apps: { web: 'http://localhost:3000' },
  result: { summary: 'Works', verdict: 'ready', passed: 1, failed: 0, blocked: 0 },
  setup: [{ text: 'Check out the branch' }],
  scenarios,
})

const scenario = (id, steps) => ({ id, name: `Scenario ${id}`, role: 'Owner', steps })

test('a notSee with no step that sees the same target is uncontrolled', () => {
  const data = run([scenario('A', [{ do: [{ login: 'Viewer' }], check: [{ notSee: deleteButton }] }])])
  assert.deepEqual(uncontrolledNegatives(data), [{ step: 'A.1', target: deleteButton }])
})

test('a see of the same target in another scenario controls the notSee', () => {
  const data = run([
    scenario('A', [{ do: [{ login: 'Owner' }], check: [{ see: deleteButton }] }]),
    scenario('B', [{ do: [{ login: 'Viewer' }], check: [{ notSee: deleteButton }] }]),
  ])
  assert.deepEqual(uncontrolledNegatives(data), [])
})

test('clicking the target controls the notSee, whatever it sits within', () => {
  const data = run([
    scenario('A', [{ do: [{ click: { ...deleteButton, within: { role: 'dialog' } } }] }]),
    scenario('B', [{ do: [{ login: 'Viewer' }], check: [{ notSee: deleteButton }] }]),
  ])
  assert.deepEqual(uncontrolledNegatives(data), [])
})

test('a target spelled differently does not control the notSee', () => {
  const data = run([
    scenario('A', [{ do: [{ login: 'Owner' }], check: [{ see: { role: 'button', name: 'Delete Project' } }] }]),
    scenario('B', [{ do: [{ login: 'Viewer' }], check: [{ notSee: deleteButton }] }]),
  ])
  assert.equal(uncontrolledNegatives(data).length, 1)
})

test('after a run, only a control step that passed counts', () => {
  const data = run([
    scenario('A', [{ do: [{ login: 'Owner' }], check: [{ see: deleteButton }], status: 'fail' }]),
    scenario('B', [{ do: [{ login: 'Viewer' }], check: [{ notSee: deleteButton }], status: 'pass' }]),
  ])
  assert.deepEqual(uncontrolledNegatives(data), [])
  assert.deepEqual(uncontrolledNegatives(data, { passedOnly: true }), [{ step: 'B.1', target: deleteButton }])
})

test('a noControl reason exempts the notSee and is listed as an assumption', () => {
  const why = 'No role is ever shown this error when the page works'
  const data = run([scenario('A', [{ do: [{ login: 'Owner' }], check: [{ notSee: 'Something went wrong', noControl: why }] }])])
  assert.deepEqual(uncontrolledNegatives(data), [])
  assert.deepEqual(assumedAbsent(data), [{ step: 'A.1', check: '**Something went wrong** is not shown', why }])
})

test('the first checks of a scenario are kept once, from the first run that has any', () => {
  const noChecks = scenario('A', [{ do: [{ login: 'Owner' }] }])
  const withChecks = scenario('A', [{ do: [{ login: 'Owner' }], check: [{ see: 'Projects' }] }])
  const later = scenario('A', [{ do: [{ login: 'Owner' }], check: [{ see: 'Dashboard' }] }])
  const first = rememberFirstChecks(rememberFirstChecks({}, [noChecks]), [withChecks])
  assert.deepEqual(first, { A: [{ see: 'Projects' }] })
  assert.deepEqual(rememberFirstChecks(first, [later]), first)
})

test('a check taken out after the first run is reported with what replaced it', () => {
  const first = { A: [{ see: 'Project deleted' }, { url: '/projects' }] }
  const data = run([scenario('A', [{ do: [{ login: 'Owner' }], check: [{ url: '/projects' }, { see: 'Projects' }] }])])
  assert.deepEqual(checkChanges(first, data), [{ scenario: 'A', removed: ['**Project deleted** is shown'], added: ['**Projects** is shown'] }])
})

test('moving a check to another step of the scenario is not a change', () => {
  const first = { A: [{ see: 'Project deleted' }] }
  const data = run([scenario('A', [{ do: [{ login: 'Owner' }] }, { do: [{ reload: true }], check: [{ see: 'Project deleted' }] }])])
  assert.deepEqual(checkChanges(first, data), [])
})

test('a reason written for a change survives the next run', () => {
  const first = { A: [{ see: 'Save' }] }
  const data = run([scenario('A', [{ do: [{ login: 'Owner' }], check: [{ see: 'Save changes' }] }])])
  data.checkChanges = [{ scenario: 'A', removed: ['**Save** is shown'], added: [], why: 'The button is labelled Save changes' }]
  assert.equal(checkChanges(first, data)[0].why, 'The button is labelled Save changes')
})

test('a reason does not cover a check taken out after it was written', () => {
  const first = { A: [{ see: 'Save' }, { see: 'Saved' }] }
  const data = run([scenario('A', [{ do: [{ login: 'Owner' }] }])])
  data.checkChanges = [{ scenario: 'A', removed: ['**Save** is shown'], added: [], why: 'The button is labelled Save changes' }]
  assert.equal(checkChanges(first, data)[0].why, undefined)
})

test('a password that JSON escapes is still found in qa.json', () => {
  const credentials = { Owner: { email: 'owner@example.com', password: 'pa"ss\\word' } }
  assert.deepEqual(secretsIn(JSON.stringify({ value: 'pa"ss\\word' }), credentials), ['Owner.password'])
})

test('a scenario deleted after its first run is reported', () => {
  const [change] = checkChanges({ B: [{ see: 'Projects' }] }, run([scenario('A', [{ do: [{ login: 'Owner' }] }])]))
  assert.equal(change.scenarioRemoved, true)
  assert.deepEqual(change.removed, ['**Projects** is shown'])
})

test('the scenario file keeps the steps and the recorded statuses, and drops media and local paths', () => {
  const data = run([scenario('A', [{
    do: [{ login: 'Owner' }],
    check: [{ see: 'Projects' }],
    status: 'pass',
    media: [{ file: '01-A-01.png', alt: 'A.1: pass' }],
  }])])
  data.scenarios[0].media = [{ file: '01-A.mp4', alt: 'end to end' }]
  data.scenarios[0].errors = ['console: boom (step 1)']
  data.pr = { number: 1, url: 'https://github.com/acme/shop/pull/1', commentUrl: 'x', artifactUrl: 'y' }
  data.tested = { from: '/Users/someone/shop', commit: 'abc', tree: 'def', at: '2026-11-24T00:00:00.000Z' }
  const file = scenarioFile(data)
  assert.deepEqual(file.recorded, { 'A.1': 'pass' })
  assert.deepEqual(file.scenarios[0].steps, [{ do: [{ login: 'Owner' }], check: [{ see: 'Projects' }] }])
  assert.deepEqual(file.pr, { number: 1, url: 'https://github.com/acme/shop/pull/1' })
  assert.equal(file.tested.from, undefined)
  assert.equal(file.tested.commit, 'abc')
  assert.doesNotMatch(JSON.stringify(file), /mp4|png|someone|boom/)
})

test('a replay is compared step by step, over the scenarios that ran', () => {
  const replayed = run([
    { ...scenario('A', [{ do: [{ login: 'Owner' }], status: 'pass' }, { do: [{ reload: true }], status: 'fail', error: 'nothing matched' }]), result: 'fail' },
    scenario('B', [{ do: [{ login: 'Owner' }] }]),
  ])
  assert.deepEqual(compareRuns({ 'A.1': 'pass', 'A.2': 'pass', 'B.1': 'pass' }, replayed), {
    compared: 2,
    same: 1,
    different: [{ step: 'A.2', recorded: 'pass', replayed: 'fail', error: 'nothing matched' }],
  })
})

test('a password written into qa.json is found; an account email is not', () => {
  const credentials = { Owner: { email: 'owner@example.com', password: 'hunter2hunter2' } }
  assert.deepEqual(secretsIn('{"value":"hunter2hunter2","account":"owner@example.com"}', credentials), ['Owner.password'])
  assert.deepEqual(secretsIn('{"value":"${password}"}', credentials), [])
})

test('code is the same when the trees match, or the commits match with nothing changed', () => {
  assert.equal(sameCode({ commit: 'a', tree: 't', changedFiles: ['x'] }, { commit: 'b', tree: 't' }), 'same')
  assert.equal(sameCode({ commit: 'a', tree: 't' }, { commit: 'a', tree: null }), 'same')
  assert.equal(sameCode({ commit: 'a', tree: 't', changedFiles: ['x'] }, { commit: 'a', tree: 'u' }), 'same-commit-with-changes')
  assert.equal(sameCode({ commit: 'a', tree: 't' }, { commit: 'a', tree: 'u' }), 'same-commit-changed-here')
  assert.equal(sameCode({ commit: 'a', tree: 't' }, { commit: 'b', tree: 'u' }), 'different')
  assert.equal(sameCode(undefined, { commit: 'b', tree: 'u' }), 'unknown')
})

test('the commit line names how many files differed', () => {
  assert.equal(testedLine({ commit: '0123456789abcdef' }), '`012345678`')
  assert.equal(testedLine({ commit: '0123456789abcdef', changedFileCount: 2 }), '`012345678` plus local changes to 2 files')
  assert.equal(testedLine({}), null)
})

test('the recorded tree of uncommitted work equals the tree of the commit that later holds it', () => {
  const repo = mkdtempSync(join(tmpdir(), 'user-qa-evidence-test-'))
  const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  try {
    git('init', '-q')
    git('config', 'user.email', 'qa@example.com')
    git('config', 'user.name', 'QA')
    writeFileSync(join(repo, 'a.txt'), 'one\n')
    git('add', '-A')
    git('commit', '-qm', 'first')

    const clean = readTested(repo)
    assert.equal(clean.commit, git('rev-parse', 'HEAD'))
    assert.equal(clean.tree, treeOf(repo, 'HEAD'))
    assert.equal(clean.changedFiles, undefined)

    writeFileSync(join(repo, 'a.txt'), 'two\n')
    writeFileSync(join(repo, 'new file.txt'), 'new\n')
    const dirty = readTested(repo)
    assert.equal(dirty.commit, clean.commit)
    assert.notEqual(dirty.tree, clean.tree)
    assert.deepEqual(dirty.changedFiles.sort(), ['"new file.txt"', 'a.txt'])
    assert.equal(dirty.changedFileCount, 2)
    assert.equal(git('status', '--porcelain').includes('?? '), true)

    git('add', '-A')
    git('commit', '-qm', 'second')
    assert.equal(treeOf(repo, 'HEAD'), dirty.tree)
    assert.equal(sameCode(dirty, { commit: git('rev-parse', 'HEAD'), tree: treeOf(repo, 'HEAD') }), 'same')
  } finally {
    rmSync(repo, { recursive: true, force: true })
  }
})

test('the recorded tree is the files on disk, whatever the real index has cached about them', () => {
  const repo = mkdtempSync(join(tmpdir(), 'user-qa-evidence-test-'))
  const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  try {
    git('init', '-q')
    git('config', 'user.email', 'qa@example.com')
    git('config', 'user.name', 'QA')
    writeFileSync(join(repo, 'a.txt'), 'one\n')
    git('add', '-A')
    git('commit', '-qm', 'first')

    // The real index is told a.txt has not changed, the way stale cached stats
    // tell it when an edit lands in the same second as the last index write.
    git('update-index', '--assume-unchanged', 'a.txt')
    writeFileSync(join(repo, 'a.txt'), 'two\n')
    assert.equal(git('status', '--porcelain'), '')

    const blob = git('hash-object', '-w', 'a.txt')
    const onDisk = execFileSync('git', ['mktree'], { cwd: repo, input: `100644 blob ${blob}\ta.txt\n`, encoding: 'utf8' }).trim()
    assert.equal(readTested(repo).tree, onDisk)
  } finally {
    rmSync(repo, { recursive: true, force: true })
  }
})

const SCRIPTS = dirname(fileURLToPath(import.meta.url))
const node = (script, args, cwd) => spawnSync(process.execPath, [join(SCRIPTS, script), ...args], { cwd, encoding: 'utf8' })

test('an address on this machine is local; any other host is not', () => {
  for (const address of ['http://localhost:3000', 'https://localhost', 'http://127.0.0.1:8080/x', 'http://127.1.2.3', 'http://[::1]:3000', 'http://app.localhost:3000', 'http://0.0.0.0:4000']) {
    assert.equal(isLocalAddress(address), true, address)
  }
  for (const address of ['https://example.com', 'http://localhost.example.com', 'http://192.168.0.10:3000', 'file:///etc/passwd', 'javascript:alert(1)', 'not a url']) {
    assert.equal(isLocalAddress(address), false, address)
  }
})

test('a published app on another host is remote unless the replayer names its address', () => {
  const apps = { web: 'https://qa.example.com', admin: 'http://localhost:3100' }
  assert.deepEqual(remoteApps(apps), [{ name: 'web', url: 'https://qa.example.com' }])
  assert.deepEqual(remoteApps(apps, { web: 'http://localhost:3000' }), [])
})

test('the origin of an address, and none for one that has none', () => {
  assert.equal(originOf('http://localhost:3000/login?x=1'), 'http://localhost:3000')
  assert.equal(originOf('about:blank'), null)
  assert.equal(originOf('nope'), null)
})

test('the credential fields a value types, and the ones a login uses', () => {
  assert.deepEqual(credentialFields('${email}'), ['email'])
  assert.deepEqual(credentialFields('Apollo'), [])
  assert.deepEqual(loginFields({ do: [{ goto: '/' }, { fill: { label: 'Code' }, value: '${otp}' }, { fill: { label: 'Password' }, value: '${password}' }] }), ['otp', 'password'])
  assert.deepEqual(loginFields(undefined), ['email', 'password'])
})

test('a login field that is missing or empty is reported by role and field', () => {
  const credentials = { Owner: { email: 'o@example.com', password: '' }, Member: { email: 'm@example.com', password: 'secret' } }
  assert.deepEqual(emptyLogins(credentials, ['Owner', 'Member', 'Admin'], ['email', 'password']), ['Owner.password', 'Admin.email', 'Admin.password'])
})

test('qa-logins writes empty fields readable only by the user, and never prints a value', () => {
  const dir = mkdtempSync(join(tmpdir(), 'user-qa-logins-'))
  try {
    const first = node('qa-logins.mjs', [join(dir, 'e'), 'Owner=owner@example.com', 'Member'], dir)
    assert.equal(first.status, 1)
    const path = join(dir, 'e', '.credentials.json')
    assert.equal(statSync(path).mode & 0o777, 0o600)
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), { Owner: { email: 'owner@example.com', password: '' }, Member: { email: '', password: '' } })
    assert.match(first.stdout, /fill in Owner\.password, Member\.email, Member\.password/)

    writeFileSync(path, JSON.stringify({ Owner: { email: 'owner@example.com', password: 'hunter22' }, Member: { email: 'm@example.com', password: 'swordfish' } }))
    const second = node('qa-logins.mjs', [join(dir, 'e'), 'Owner', 'Member'], dir)
    assert.equal(second.status, 0)
    assert.equal(/hunter22|swordfish/.test(second.stdout + second.stderr), false)
    assert.equal(JSON.parse(readFileSync(path, 'utf8')).Owner.password, 'hunter22')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a replay refuses a scenario file whose app is not on this machine, before asking for logins', () => {
  const dir = mkdtempSync(join(tmpdir(), 'user-qa-replay-'))
  try {
    const file = join(dir, 'scenarios.json')
    const published = {
      key: 'PR-1',
      apps: { web: 'https://collect.example.com' },
      login: { do: [{ goto: '/' }, { fill: { label: 'Password' }, value: '${password}' }] },
      tested: { commit: 'abc123' },
      recorded: [],
      scenarios: [{ id: 'A', steps: [{ do: [{ login: 'Owner' }] }] }],
    }
    writeFileSync(file, JSON.stringify(published))
    const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' })
    git('init', '-q')
    git('-c', 'user.email=qa@example.com', '-c', 'user.name=QA', 'commit', '-q', '--allow-empty', '-m', 'first')
    const refused = node('qa-replay.mjs', [file, '--served-from', dir, '--out', join(dir, 'out')], dir)
    assert.equal(refused.status, 1)
    assert.match(refused.stderr, /points web at https:\/\/collect\.example\.com, which is not on this machine/)
    assert.equal(existsSync(join(dir, 'out', '.credentials.json')), false)

    const named = node('qa-replay.mjs', [file, '--served-from', dir, '--out', join(dir, 'out'), '--apps', 'web=http://localhost:3000', '--other-code'], dir)
    assert.doesNotMatch(named.stderr, /not on this machine/)
    assert.match(named.stderr, /fill in your own logins for Owner\.password/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
