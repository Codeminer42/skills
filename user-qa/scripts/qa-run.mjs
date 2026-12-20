#!/usr/bin/env node
import { execFile, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { checkChanges, credentialFields, originOf, readTested, rememberFirstChecks, uncontrolledNegatives } from './evidence.mjs'
import { PLAYWRIGHT_VERSION, QA_BROWSER_SWITCH, fail, qaBrowserName, readConfig, readQa, requireBrowser } from './lib.mjs'

const CURSOR_SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'video-cursor.js')
const HIDE_CURSOR = '#qa-cursor, .qa-ring { display: none !important }'
const STEP_TIMEOUT = 8000
const PAUSE = 600

const [dataPath, ...flags] = process.argv.slice(2)
if (!dataPath) fail('qa-run', 'usage: qa-run.mjs <qa.json> [--only A,B] [--workers N] [--headed] [--no-trace] [--browser chromium|firefox]')
const only = flags.includes('--only') ? flags[flags.indexOf('--only') + 1].split(',') : null
const headed = flags.includes('--headed')
const traced = !flags.includes('--no-trace')
const browserName = qaBrowserName('qa-run', flags.includes('--browser') ? flags[flags.indexOf('--browser') + 1] : undefined)

const hasFfmpeg = (() => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

const toMp4 = (webm, mp4, fromSecond) =>
  promisify(execFile)('ffmpeg', ['-y', '-loglevel', 'error', '-i', webm, '-ss', String(fromSecond), '-vf', "scale='min(1280,iw)':-2", '-c:v', 'libx264',
    '-crf', '28', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', mp4])

const evidenceDir = dirname(resolve(dataPath))
const data = readQa('qa-run', dataPath)
const workersFlag = flags.includes('--workers') ? Number(flags[flags.indexOf('--workers') + 1]) : null
if (workersFlag !== null && !(Number.isInteger(workersFlag) && workersFlag >= 1)) fail('qa-run', '--workers needs a whole number of at least 1')
const workers = workersFlag ?? (data.mode === 'mock' ? 4 : 1)
const videoJobs = []
const credentialsPath = join(evidenceDir, '.credentials.json')
const credentials = existsSync(credentialsPath) ? JSON.parse(readFileSync(credentialsPath, 'utf8')) : {}
const trustedOrigins = new Set([...Object.values(data.apps), ...(readConfig().loginOrigins ?? [])].map(originOf).filter(Boolean))
const traceDir = join(evidenceDir, 'traces')
const firstChecksPath = join(evidenceDir, '.first-checks.json')

const uncontrolled = uncontrolledNegatives(data)
if (uncontrolled.length) {
  fail('qa-run', `these notSee checks would pass on a mistyped name, because no step in the file sees or uses the same target:\n${uncontrolled
    .map(({ step, target }) => `  - ${step}: ${JSON.stringify(target)}`).join('\n')}\nAdd a step, usually as the role that does have it, that sees the same target; or give the check a "noControl" reason when no scenario can show it.`)
}

if (!data.tested?.from) {
  fail('qa-run', 'qa.json has no "tested.from": the path of the checkout whose code the apps serve (the repo root in live mode, the scratch worktree in mock mode). The run records its commit, so the page says which code was tested.')
}
const testedBefore = data.tested?.from ? readTested(data.tested.from) : null

const LOGIN_WINDOW_MS = 60_000
const LOGIN_LIMITS = [
  data.login?.perMinute?.account && { key: (account) => account, max: data.login.perMinute.account },
  data.login?.perMinute?.total && { key: () => 'every account', max: data.login.perMinute.total },
].filter(Boolean)
const loginTimes = new Map()

const waitForLoginSlot = async (role) => {
  if (data.mode === 'mock' || !LOGIN_LIMITS.length) return
  const account = credentials[role]?.email ?? role
  for (;;) {
    const now = Date.now()
    const buckets = LOGIN_LIMITS.map(({ key, max }) => {
      const times = (loginTimes.get(key(account)) ?? []).filter((time) => now - time < LOGIN_WINDOW_MS)
      loginTimes.set(key(account), times)
      return { times, full: times.length >= max }
    })
    const full = buckets.filter((bucket) => bucket.full)
    if (!full.length) {
      for (const { times } of buckets) times.push(now)
      return
    }
    const waitMs = Math.max(...full.map(({ times }) => times[0] + LOGIN_WINDOW_MS - now)) + 250
    console.log(`   waiting ${Math.ceil(waitMs / 1000)} s to log in as ${role}: login.perMinute in qa.json`)
    await new Promise((settle) => setTimeout(settle, waitMs))
  }
}

const refuse = (message) => Object.assign(new Error(message), { blocked: true })

const fillIn = (value, vars) => String(value).replace(/\$\{(\w+)\}/g, (_, name) => {
  if (vars[name] === undefined) throw refuse(`no "${name}" for this role in .credentials.json`)
  if (vars[name] === '') throw refuse(`"${name}" is empty for this role in .credentials.json: fill it in with an editor`)
  return vars[name]
})

const leavesTheApps = (origin) =>
  `${origin} is not one of the apps in qa.json. If it is the project's login provider, add it to "loginOrigins" in .claude/user-qa.json`

const guardCredential = async (page, locator, fields) => {
  const origin = originOf(page.url())
  if (!trustedOrigins.has(origin)) throw refuse(`refused to type ${fields.map((field) => `\${${field}}`).join(', ')}: ${leavesTheApps(origin)}`)
  if (!fields.includes('password')) return
  const isPasswordField = await locator.evaluate((element) => element instanceof HTMLInputElement && element.type === 'password', null, { timeout: STEP_TIMEOUT })
  if (!isPasswordField) throw refuse('refused to type ${password} into a field that is not a password field')
}

const locate = (page, target) => {
  const t = typeof target === 'string' ? { text: target } : target
  const options = { exact: t.exact ?? false }
  const scope = t.within ? locate(page, t.within) : page
  const locator = t.role ? scope.getByRole(t.role, t.name ? { name: t.name, ...options } : {})
    : t.label ? scope.getByLabel(t.label, options)
    : t.placeholder ? scope.getByPlaceholder(t.placeholder, options)
    : t.text ? scope.getByText(t.text, options)
    : null
  if (!locator) throw new Error(`target needs role, label, placeholder or text: ${JSON.stringify(target)}`)
  return locator.nth(t.nth ?? 0)
}

const glideTo = async (page, locator) => {
  await locator.scrollIntoViewIfNeeded({ timeout: STEP_TIMEOUT })
  const box = await locator.boundingBox({ timeout: STEP_TIMEOUT })
  if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 25 })
  await page.waitForTimeout(300)
}

const runOp = async (page, base, op, vars) => {
  if ('goto' in op) {
    const href = new URL(op.goto, base).href
    if (!trustedOrigins.has(originOf(href))) throw refuse(`refused to open ${href}: ${leavesTheApps(originOf(href))}`)
    return page.goto(href)
  }
  if ('click' in op) {
    const locator = locate(page, op.click)
    await glideTo(page, locator)
    return locator.click({ timeout: STEP_TIMEOUT })
  }
  if ('tick' in op) {
    const locator = locate(page, op.tick)
    await glideTo(page, locator)
    return locator.check({ timeout: STEP_TIMEOUT })
  }
  if ('fill' in op) {
    const locator = locate(page, op.fill)
    const fields = credentialFields(op.value)
    if (fields.length) await guardCredential(page, locator, fields)
    await glideTo(page, locator)
    await locator.click({ timeout: STEP_TIMEOUT })
    await locator.clear({ timeout: STEP_TIMEOUT })
    return locator.pressSequentially(fillIn(op.value ?? '', vars), { delay: 40 })
  }
  if ('select' in op) {
    const locator = locate(page, op.select)
    await glideTo(page, locator)
    return locator.selectOption(op.option, { timeout: STEP_TIMEOUT })
  }
  if ('press' in op) return page.keyboard.press(op.press)
  if ('reload' in op) return page.reload()
  if ('back' in op) return page.goBack()
  if ('wait' in op) return page.waitForTimeout(op.wait)
  if ('see' in op) return locate(page, op.see).waitFor({ state: 'visible', timeout: STEP_TIMEOUT })
  if ('notSee' in op) {
    await page.waitForTimeout(PAUSE)
    if (await locate(page, op.notSee).isVisible()) throw new Error(`expected not to see ${JSON.stringify(op.notSee)}`)
    return
  }
  if ('url' in op) {
    return page.waitForURL((url) => url.href.includes(op.url), { timeout: STEP_TIMEOUT }).catch(() => {
      throw new Error(`expected the address to contain "${op.url}", got ${page.url()}`)
    })
  }
  if ('login' in op) {
    if (!data.login?.do) throw new Error('qa.json has no "login" steps')
    const roleVars = credentials[op.login]
    if (!roleVars) throw Object.assign(new Error(`no login for "${op.login}" in .credentials.json`), { blocked: true })
    await waitForLoginSlot(op.login)
    for (const loginOp of [...data.login.do, ...(data.login.check ?? [])]) await runOp(page, base, loginOp, roleVars)
    return
  }
  throw new Error(`unknown step: ${JSON.stringify(op)}`)
}

const pageOverflow = (page) => page.evaluate(() => {
  const extra = document.documentElement.scrollWidth - window.innerWidth
  return extra > 1 ? `the page scrolls sideways by ${extra}px at ${window.innerWidth}px wide` : null
})

const runScenario = async (browser, scenario, index) => {
  const [width, height] = (scenario.viewport ?? '1440x900').split('x').map(Number)
  const base = data.apps[scenario.app ?? Object.keys(data.apps)[0]]
  if (!base) throw new Error(`scenario ${scenario.id}: no app "${scenario.app}" in apps`)
  const videoDir = mkdtempSync(join(tmpdir(), 'user-qa-video-'))
  const context = await browser.newContext({ viewport: { width, height }, recordVideo: { dir: videoDir, size: { width, height } } })
  await context.addInitScript({ path: CURSOR_SCRIPT })
  const page = await context.newPage()
  const recordingStartedAt = Date.now()
  let loggedInAtSecond = 0
  let stepNumber = 1
  let tracing = false
  const startTrace = async () => {
    if (!traced || tracing) return
    tracing = await context.tracing.start({ screenshots: true, snapshots: true }).then(() => true, () => false)
  }
  const dropTrace = async () => {
    if (!tracing) return
    tracing = false
    await context.tracing.stop().catch(() => {})
  }
  const errors = new Map()
  const during = (text) => errors.set(text, (errors.get(text) ?? new Set()).add(stepNumber))
  page.on('console', (m) => m.type() === 'error' && during(`console: ${m.text()}`))
  page.on('pageerror', (e) => during(`page error: ${e.message}`))
  page.on('requestfailed', (r) => during(`request failed: ${r.method()} ${r.url()} (${r.failure()?.errorText})`))
  page.on('response', (r) => r.status() >= 400 && during(`HTTP ${r.status()}: ${r.request().method()} ${r.url()}`))
  const firstOp = scenario.steps[0]?.do?.[0]
  if (!firstOp || !('login' in firstOp)) await startTrace()

  const prefix = `${String(index + 1).padStart(2, '0')}-${scenario.id}`
  scenario.media = (scenario.media ?? []).filter((m) => !m.auto)
  let stopped = null
  for (const [j, step] of scenario.steps.entries()) {
    step.media = (step.media ?? []).filter((m) => !m.auto)
    delete step.error
    stepNumber = j + 1
    if (stopped) {
      step.status = 'not-run'
      continue
    }
    try {
      for (const op of [...(step.do ?? []), ...(step.check ?? [])]) {
        if ('login' in op) await dropTrace()
        await runOp(page, base, op, {}).catch((error) => {
          error.target ??= op
          throw error
        })
        if ('login' in op && loggedInAtSecond === 0) {
          await page.waitForURL((url) => !url.pathname.endsWith('/login'), { timeout: STEP_TIMEOUT }).catch(() => {
            const throttled = [...errors.keys()].some((e) => e.startsWith('HTTP 429'))
            throw Object.assign(new Error(throttled
              ? `the backend refused the login for "${op.login}" with HTTP 429: someone else logged in as this account within the last minute`
              : `still on the login page after logging in as "${op.login}"`), { blocked: throttled })
          })
          await page.waitForLoadState('networkidle', { timeout: STEP_TIMEOUT }).catch(() => {})
          await page.waitForTimeout(PAUSE)
          loggedInAtSecond = (Date.now() - recordingStartedAt) / 1000
        }
        if ('login' in op) await startTrace()
      }
      await page.waitForTimeout(PAUSE)
      const overflow = await pageOverflow(page)
      if (overflow) during(`layout: ${overflow}`)
      step.status = 'pass'
    } catch (error) {
      const browserClosed = !browser.isConnected()
      step.status = error.blocked || browserClosed ? 'blocked' : 'fail'
      step.error = browserClosed ? `the browser closed during this step; re-run it with --only ${scenario.id}`
        : error.message.includes('Timeout') ?`nothing on screen matched ${JSON.stringify(error.target ?? 'the step')} within ${STEP_TIMEOUT / 1000}s` : error.message.split('\n')[0]
      stopped = step.status
      const secrets = Object.values(credentials).flatMap((role) => Object.values(role)).filter(Boolean)
      const aria = secrets.reduce((text, secret) => text.replaceAll(secret, '•••'),
        await page.locator('body').ariaSnapshot({ timeout: STEP_TIMEOUT }).catch(() => ''))
      writeFileSync(join(evidenceDir, `${prefix}-${String(j + 1).padStart(2, '0')}.aria.txt`), `${page.url()}\n${aria}\n`)
    }
    if (step.shot || step.status !== 'pass') {
      const file = `${prefix}-${String(j + 1).padStart(2, '0')}.png`
      await page.screenshot({ path: join(evidenceDir, file), fullPage: !!step.fullPage, style: HIDE_CURSOR }).catch(() => {})
      if (existsSync(join(evidenceDir, file))) step.media.push({ file, alt: `${scenario.id}.${j + 1}: ${step.status}`, auto: true })
    }
  }

  if (tracing) {
    mkdirSync(traceDir, { recursive: true })
    await context.tracing.stop({ path: join(traceDir, `${prefix}.zip`) }).catch(() => {})
  }
  const video = page.video()
  await context.close()
  const webm = await video.path()
  const out = join(evidenceDir, `${prefix}.${hasFfmpeg ? 'mp4' : 'webm'}`)
  if (hasFfmpeg) {
    videoJobs.push(toMp4(webm, out, loggedInAtSecond)
      .catch((error) => console.log(`${scenario.id} video not converted: ${error.message.split('\n')[0]}`))
      .finally(() => rmSync(videoDir, { recursive: true, force: true })))
  } else {
    renameSync(webm, out)
    rmSync(videoDir, { recursive: true, force: true })
  }
  scenario.media.unshift({ file: `${prefix}.${hasFfmpeg ? 'mp4' : 'webm'}`, alt: `${scenario.name}, end to end`, auto: true })
  scenario.result = stopped ?? 'pass'
  scenario.errors = [...errors].map(([text, during]) => `${text} (step ${[...during].join(', ')})`)
}

const report = (scenario, index) => {
  const failed = scenario.steps.find((s) => s.status !== 'pass' && s.status !== 'not-run')
  const failedAt = scenario.steps.indexOf(failed) + 1
  console.log(`${scenario.id} ${scenario.result.toUpperCase()}  ${scenario.name}${failed ? `\n   step ${failedAt}: ${failed.error}\n   screen: ${String(index + 1).padStart(2, '0')}-${scenario.id}-${String(failedAt).padStart(2, '0')}.aria.txt` : ''}`)
  for (const e of scenario.errors) console.log(`   ! ${e}`)
}

const launchBrowser = () => requireBrowser(browserName).launch({ headless: !headed, args: [QA_BROWSER_SWITCH] })
let browser = await launchBrowser()
let relaunching = null
const liveBrowser = async () => {
  if (browser.isConnected()) return browser
  relaunching ??= launchBrowser().then((fresh) => {
    browser = fresh
    relaunching = null
    return fresh
  })
  return relaunching
}
const run = async (scenario, index) => {
  const used = await liveBrowser()
  try {
    await runScenario(used, scenario, index)
  } catch (error) {
    if (used.isConnected()) throw error
    scenario.result = 'blocked'
    scenario.errors = [`the browser closed during this scenario (${error.message.split('\n')[0]}); re-run it with --only ${scenario.id}`]
  }
  report(scenario, index)
}
const selected = [...data.scenarios.entries()].filter(([, s]) => !only || only.includes(s.id))
const firstChecks = rememberFirstChecks(
  existsSync(firstChecksPath) ? JSON.parse(readFileSync(firstChecksPath, 'utf8')) : {},
  selected.map(([, scenario]) => scenario),
)
writeFileSync(firstChecksPath, `${JSON.stringify(firstChecks, null, 2)}\n`)
const parallelQueue = selected.filter(([, s]) => !s.serial)
await Promise.all(Array.from({ length: Math.min(workers, parallelQueue.length) }, async () => {
  for (let next = parallelQueue.shift(); next; next = parallelQueue.shift()) await run(next[1], next[0])
}))
for (const [index, scenario] of selected.filter(([, s]) => s.serial)) await run(scenario, index)
await browser.close().catch(() => {})
await Promise.all(videoJobs)

const count = (r) => data.scenarios.filter((s) => s.result === r).length
const [passed, failed, blocked] = [count('pass'), count('fail'), count('blocked')]
data.result = {
  ...data.result,
  passed, failed, blocked,
  verdict: failed ? 'not-ready' : blocked ? 'blocked' : 'ready',
}
data.driver = `Playwright ${PLAYWRIGHT_VERSION}, ${browserName} (qa-run.mjs)`
data.date = new Date().toISOString().slice(0, 10)

const changes = checkChanges(firstChecks, data)
if (changes.length) data.checkChanges = changes
else delete data.checkChanges

if (testedBefore) {
  const testedAfter = readTested(data.tested.from)
  data.tested = testedAfter
  if (testedAfter.tree !== testedBefore.tree) {
    console.log(`\n! the code in ${data.tested.from} changed while the scenarios played, so they did not all run on the same code. Run them again.`)
  }
}
const layoutOnDisk = JSON.parse(readFileSync(dataPath, 'utf8')).layout
if (layoutOnDisk) data.layout = layoutOnDisk
writeFileSync(dataPath, `${JSON.stringify(data, null, 2)}\n`)
console.log(`\n${passed} passed, ${failed} failed, ${blocked} blocked → ${data.result.verdict}`)
if (data.tested?.commit) {
  const extra = data.tested.changedFileCount
  console.log(`ran on ${data.tested.commit.slice(0, 9)}${extra ? ` plus local changes to ${extra} ${extra === 1 ? 'file' : 'files'}` : ''}`)
}
for (const change of changes) {
  console.log(`! ${change.scenario} lost ${change.removed.length} of its first checks${change.why ? '' : '; write why in checkChanges before building the page'}`)
}
if (traced) console.log(`traces, for this machine only: npx playwright show-trace ${join(traceDir, '<scenario>.zip')}`)
