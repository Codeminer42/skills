// Shared by probe.mjs and record.mjs. Playwright is installed at a pinned version into a
// cache folder under the system temp dir, never into the reviewed repo or globally.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const PLAYWRIGHT_VERSION = '1.65.2'
export const STEP_TIMEOUT = 8000
export const PAUSE = 600
const TOOLS_DIR = join(tmpdir(), `review-that-runs-playwright-${PLAYWRIGHT_VERSION}`)
export const CURSOR_SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'cursor.js')
export const HIDE_OVERLAYS = '#rtr-cursor, .rtr-ring { display: none !important }'

export const fail = (tool, message, code = 2) => {
  console.error(`${tool}: ${message}`)
  process.exit(code)
}

const quiet = (cmd, args, env = process.env) =>
  execFileSync(cmd, args, { cwd: TOOLS_DIR, env, stdio: ['ignore', 'ignore', 'inherit'] })

const playwright = () => {
  if (!existsSync(join(TOOLS_DIR, 'node_modules', 'playwright'))) {
    mkdirSync(TOOLS_DIR, { recursive: true })
    console.error(`installing playwright@${PLAYWRIGHT_VERSION} into ${TOOLS_DIR} (first run only)`)
    quiet('npm', ['init', '-y'])
    quiet('npm', ['install', '--no-save', '--no-audit', '--no-fund', `playwright@${PLAYWRIGHT_VERSION}`])
  }
  return createRequire(join(TOOLS_DIR, 'package.json'))('playwright')
}

// The installed Google Chrome first: nothing to download. Without it, Playwright's own
// Chromium, downloaded into the tools folder rather than the shared Playwright cache.
// The extra switch names the work folder, so a crashed run's browser can be found and killed.
export const launch = async (work) => {
  const { chromium } = playwright()
  const args = [`--review-that-runs=${work}`]
  try {
    return await chromium.launch({ channel: 'chrome', headless: true, args })
  } catch {
    const env = { ...process.env, PLAYWRIGHT_BROWSERS_PATH: join(TOOLS_DIR, 'browsers') }
    process.env.PLAYWRIGHT_BROWSERS_PATH = env.PLAYWRIGHT_BROWSERS_PATH
    if (!existsSync(chromium.executablePath())) {
      console.error('Google Chrome not found; downloading Chromium into the tools folder (first run only)')
      quiet(process.execPath, [join(TOOLS_DIR, 'node_modules', 'playwright', 'cli.js'), 'install', 'chromium'], env)
    }
    return chromium.launch({ headless: true, args })
  }
}

const OPS = ['goto', 'click', 'hover', 'tick', 'fill', 'select', 'press', 'reload', 'back', 'wait', 'see', 'notSee', 'url']
const TARGETING = ['click', 'hover', 'tick', 'fill', 'select', 'see']
const IDENTITY = ['role', 'name', 'label', 'placeholder', 'text', 'testId', 'css']

const asTarget = (target) => (typeof target === 'string' ? { text: target } : target)
const targetKey = (target) => JSON.stringify(Object.fromEntries(IDENTITY.map((k) => [k, asTarget(target)[k]]).filter(([, v]) => v !== undefined)))

// A flow file: { url, viewport, as, session, setup: [op], steps: [{ do, check, shot, mark, fullPage }], eval, aria }.
export const readFlow = (tool, path) => {
  let flow
  try {
    flow = JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    fail(tool, `cannot read ${path}: ${error.message}`)
  }
  if (typeof flow.url !== 'string') fail(tool, `${path}: "url" (the served app, e.g. http://localhost:4173) is required`)
  if (flow.viewport && !/^\d+x\d+$/.test(flow.viewport)) fail(tool, `${path}: "viewport" must look like 1440x900`)
  const problems = []
  const ops = []
  for (const [i, op] of (flow.setup ?? []).entries()) ops.push({ op, where: `setup[${i}]` })
  for (const [i, step] of (flow.steps ?? []).entries()) {
    for (const [j, op] of (step.do ?? []).entries()) ops.push({ op, where: `steps[${i}].do[${j}]` })
    for (const [j, op] of (step.check ?? []).entries()) {
      ops.push({ op, where: `steps[${i}].check[${j}]` })
      if (!('see' in op || 'notSee' in op || 'url' in op)) problems.push(`steps[${i}].check[${j}] must be a see, notSee or url`)
    }
    if (step.mark && (!step.mark.target || !step.mark.label)) problems.push(`steps[${i}].mark needs "target" and "label"`)
  }
  for (const { op, where } of ops) {
    const verbs = OPS.filter((verb) => verb in op)
    if (verbs.length !== 1) problems.push(`${where} must have exactly one of ${OPS.join(', ')}: ${JSON.stringify(op)}`)
  }
  // A notSee also passes on a mistyped name, so it only proves absence when the same flow
  // sees or uses the same target somewhere.
  const shown = new Set(ops.flatMap(({ op }) => TARGETING.filter((v) => v in op).map((v) => targetKey(op[v]))))
  for (const { op, where } of ops) {
    if ('notSee' in op && !op.noControl && !shown.has(targetKey(op.notSee))) {
      problems.push(`${where}: this notSee would pass on a mistyped name, because no step sees or uses ${JSON.stringify(op.notSee)}. Add a step that sees it, or a "noControl" reason when nothing can show it.`)
    }
  }
  if (problems.length) fail(tool, `${path}:\n  - ${problems.join('\n  - ')}`)
  return flow
}

export const workDir = (path) => dirname(resolve(path))
export const flowName = (path) => basename(path).replace(/\.json$/, '')

// credentials.json beside the flow: { "<role>": { "email": "...", "password": "..." } }.
export const readCredentials = (work) => {
  const path = join(work, 'credentials.json')
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
}

export const redactor = (credentials) => {
  const secrets = Object.values(credentials).flatMap((role) => Object.values(role)).filter((v) => typeof v === 'string' && v.length > 2)
  return (text) => secrets.reduce((out, secret) => out.replaceAll(secret, '•••'), String(text))
}

const fillIn = (value, vars) => String(value).replace(/\$\{(\w+)\}/g, (_, name) => {
  if (vars[name] === undefined) throw Object.assign(new Error(`no "${name}" for this role in credentials.json`), { broken: true })
  return vars[name]
})

export const locate = (page, target) => {
  const t = asTarget(target)
  const options = { exact: t.exact ?? false }
  const scope = t.within ? locate(page, t.within) : page
  const locator = t.role ? scope.getByRole(t.role, t.name ? { name: t.name, ...options } : {})
    : t.label ? scope.getByLabel(t.label, options)
    : t.placeholder ? scope.getByPlaceholder(t.placeholder, options)
    : t.testId ? scope.getByTestId(t.testId)
    : t.text ? scope.getByText(t.text, options)
    : t.css ? scope.locator(t.css)
    : null
  if (!locator) throw Object.assign(new Error(`a target needs role, label, placeholder, testId, text or css: ${JSON.stringify(target)}`), { broken: true })
  return locator.nth(t.nth ?? 0)
}

// Scrolls the window only. Playwright's scrollIntoView also scrolls the element's containers,
// including an overflow: hidden one a person cannot scroll, which brings a clipped control back
// into view and hides the very bug under review.
const bringIntoView = (locator) => locator.evaluate((el) => {
  const r = el.getBoundingClientRect()
  if (r.top < 0 || r.bottom > innerHeight) window.scrollBy(0, r.top - innerHeight / 3)
}, null, { timeout: STEP_TIMEOUT })

// The pointer travels to the element in 25 moves, so the cursor overlay glides in the video.
const glideTo = async (page, locator) => {
  await bringIntoView(locator)
  const box = await locator.boundingBox({ timeout: STEP_TIMEOUT })
  if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 25 })
  await page.waitForTimeout(300)
}

export const runOp = async (page, base, op, vars) => {
  if ('goto' in op) return page.goto(new URL(op.goto, base).href)
  if ('click' in op || 'hover' in op || 'tick' in op || 'fill' in op || 'select' in op) {
    const verb = ['click', 'hover', 'tick', 'fill', 'select'].find((v) => v in op)
    const locator = locate(page, op[verb])
    await glideTo(page, locator)
    if (verb === 'click') return locator.click({ timeout: STEP_TIMEOUT })
    if (verb === 'hover') return locator.hover({ timeout: STEP_TIMEOUT })
    if (verb === 'tick') return locator.check({ timeout: STEP_TIMEOUT })
    if (verb === 'select') return locator.selectOption(op.option, { timeout: STEP_TIMEOUT })
    await locator.click({ timeout: STEP_TIMEOUT })
    await locator.clear({ timeout: STEP_TIMEOUT })
    return locator.pressSequentially(fillIn(op.value ?? '', vars), { delay: 40 })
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
  throw Object.assign(new Error(`unknown op: ${JSON.stringify(op)}`), { broken: true })
}

export const explain = (error, op) =>
  error.message.includes('Timeout') ? `nothing on screen matched ${JSON.stringify(op)} within ${STEP_TIMEOUT / 1000}s` : error.message.split('\n')[0]

// A box with a label on its top edge, fixed and click-through, hung off <body> so the
// container that clips the element does not clip the box.
export const mark = async (page, target, label) => {
  const locator = locate(page, target)
  await bringIntoView(locator)
  await locator.evaluate((el, text) => {
    const r = el.getBoundingClientRect()
    const box = document.createElement('div')
    box.dataset.reviewMark = ''
    Object.assign(box.style, {
      position: 'fixed', left: `${r.left - 6}px`, top: `${r.top - 6}px`, width: `${r.width + 12}px`, height: `${r.height + 12}px`,
      border: '3px solid #e11d48', borderRadius: '6px', pointerEvents: 'none', zIndex: '2147483647',
    })
    const tag = document.createElement('span')
    tag.textContent = text
    Object.assign(tag.style, {
      position: 'absolute', left: '8px', transform: 'translateY(-50%)', top: r.top < 16 ? '100%' : '0',
      background: '#e11d48', color: '#fff', font: '600 12px/1.6 system-ui, sans-serif', padding: '0 6px', borderRadius: '3px', whiteSpace: 'nowrap',
    })
    box.append(tag)
    document.body.append(box)
    if (tag.getBoundingClientRect().right > window.innerWidth - 4) Object.assign(tag.style, { left: 'auto', right: '8px' })
  }, label, { timeout: STEP_TIMEOUT })
}

export const unmark = (page) => page.evaluate(() => document.querySelectorAll('[data-review-mark]').forEach((n) => n.remove())).catch(() => {})

// Console errors, uncaught exceptions, failed requests and HTTP 400+, each with the step it happened in.
export const watchErrors = (page, redact) => {
  const errors = new Map()
  let current = 'setup'
  const add = (text) => errors.set(redact(text), (errors.get(redact(text)) ?? new Set()).add(current))
  page.on('console', (m) => m.type() === 'error' && add(`console: ${m.text()}`))
  page.on('pageerror', (e) => add(`page error: ${e.message}`))
  page.on('requestfailed', (r) => add(`request failed: ${r.method()} ${r.url()} (${r.failure()?.errorText})`))
  page.on('response', (r) => r.status() >= 400 && add(`HTTP ${r.status()}: ${r.request().method()} ${r.url()}`))
  return {
    at: (where) => { current = where },
    add,
    list: () => [...errors].map(([text, where]) => `${text} (${[...where].join(', ')})`),
  }
}

export const sideways = (page) => page.evaluate(() => {
  const extra = document.documentElement.scrollWidth - window.innerWidth
  return extra > 1 ? `the page scrolls sideways by ${extra}px at ${window.innerWidth}px wide` : null
}).catch(() => null)

export const ariaOf = async (page, target, redact) => {
  const root = target && target !== true ? locate(page, target) : page.locator('body')
  return redact(await root.ariaSnapshot({ timeout: STEP_TIMEOUT }).catch((e) => `(no accessibility tree: ${e.message.split('\n')[0]})`))
}

export const viewportOf = (flow) => {
  const [width, height] = (flow.viewport ?? '1440x900').split('x').map(Number)
  return { width, height }
}
