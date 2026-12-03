import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const PLAYWRIGHT_VERSION = '1.64.1'
export const QA_BROWSER_SWITCH = '--user-qa-browser'
const QA_BROWSERS = ['chromium', 'firefox']
const AJV_VERSION = '8.17.1'
const TOOLS_DIR = join(tmpdir(), `user-qa-tools-${PLAYWRIGHT_VERSION}-${AJV_VERSION}`)
const SCHEMA_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', 'qa.schema.json')
export const CONFIG_FILE = '.claude/user-qa.json'

export const fail = (tool, message) => {
  console.error(`${tool}: ${message}`)
  process.exit(1)
}

export const requireTool = (name) => {
  if (!existsSync(join(TOOLS_DIR, 'node_modules', 'playwright')) || !existsSync(join(TOOLS_DIR, 'node_modules', 'ajv'))) {
    mkdirSync(TOOLS_DIR, { recursive: true })
    const run = (cmd, args) => execFileSync(cmd, args, { cwd: TOOLS_DIR, stdio: ['ignore', 'ignore', 'inherit'] })
    run('npm', ['init', '-y'])
    run('npm', ['install', '--no-save', `playwright@${PLAYWRIGHT_VERSION}`, `ajv@${AJV_VERSION}`])
  }
  return createRequire(join(TOOLS_DIR, 'package.json'))(name)
}

export const qaBrowserName = (tool, chosen) => {
  const name = chosen ?? process.env.USER_QA_BROWSER ?? 'chromium'
  if (!QA_BROWSERS.includes(name)) fail(tool, `unknown browser "${name}", use ${QA_BROWSERS.join(' or ')}`)
  return name
}

export const requireBrowser = (name) => {
  const browserType = requireTool('playwright')[name]
  if (!existsSync(browserType.executablePath())) {
    execFileSync('npx', ['playwright', 'install', name], { cwd: TOOLS_DIR, stdio: ['ignore', 'ignore', 'inherit'] })
  }
  return browserType
}

export const readConfig = (dir = process.cwd()) => {
  let root
  try {
    root = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    root = dir
  }
  const path = join(root, CONFIG_FILE)
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
}

export const readQa = (tool, path) => {
  const data = JSON.parse(readFileSync(path, 'utf8'))
  const Ajv2020 = requireTool('ajv/dist/2020').default
  const validate = new Ajv2020({ allErrors: true, verbose: true, strict: false, validateFormats: false }).compile(JSON.parse(readFileSync(SCHEMA_PATH, 'utf8')))
  if (!validate(data)) {
    const alternatives = new Set(validate.errors.filter((e) => e.keyword === 'oneOf').map((e) => e.instancePath))
    const problems = validate.errors
      .filter((e) => e.keyword !== 'anyOf' && (e.keyword === 'oneOf' || !alternatives.has(e.instancePath)))
      .map((e) => e.keyword === 'oneOf'
        ? `${e.instancePath} matches none of the allowed shapes in qa.schema.json: ${JSON.stringify(e.data)}`
        : `${e.instancePath || '/'} ${e.message}${e.params?.additionalProperty ? `: "${e.params.additionalProperty}"` : ''}${e.params?.allowedValues ? ` ${JSON.stringify(e.params.allowedValues)}` : ''}`)
    fail(tool, `${path} does not match qa.schema.json:\n  - ${[...new Set(problems)].slice(0, 20).join('\n  - ')}`)
  }
  return data
}
