#!/usr/bin/env node
// Explore: open the app, play the flow's setup and steps, then print where the page ended,
// what went wrong on the way, the result of "eval" and the accessibility tree.
// Screenshots named by a step's "shot" land beside the flow file, marked when it has "mark".
// Exit 0 when every step passed, 1 when one failed (the state is printed either way), 2 on a broken flow.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import {
  HIDE_OVERLAYS, PAUSE, ariaOf, explain, fail, launch, mark, readCredentials, readFlow, redactor, runOp, sideways, unmark, viewportOf,
  watchErrors, workDir,
} from './lib.mjs'

const path = process.argv[2]
if (!path) fail('probe', 'usage: probe.mjs <flow.json>')
const flow = readFlow('probe', path)
const work = workDir(path)
const credentials = readCredentials(work)
const vars = credentials[flow.as] ?? {}
const redact = redactor(credentials)
const sessionPath = flow.session ? join(work, `session-${flow.session}.json`) : null

const browser = await launch(work)
let failed = null
try {
  const context = await browser.newContext({
    viewport: viewportOf(flow),
    storageState: sessionPath && existsSync(sessionPath) ? sessionPath : undefined,
  })
  const page = await context.newPage()
  const errors = watchErrors(page, redact)
  await page.goto(flow.url)

  const play = async (ops, where) => {
    errors.at(where)
    for (const op of ops) {
      try {
        await runOp(page, flow.url, op, vars)
      } catch (error) {
        throw Object.assign(error, { where, op })
      }
    }
  }
  try {
    await play(flow.setup ?? [], 'setup')
    for (const [i, step] of (flow.steps ?? []).entries()) {
      const where = `step ${i + 1}`
      await play([...(step.do ?? []), ...(step.check ?? [])], where)
      await page.waitForTimeout(PAUSE)
      const scroll = await sideways(page)
      if (scroll) errors.add(`layout: ${scroll}`)
      if (step.shot) {
        if (step.mark) await mark(page, step.mark.target, step.mark.label)
        await page.screenshot({ path: join(work, step.shot), fullPage: !!step.fullPage, style: HIDE_OVERLAYS })
        await unmark(page)
        console.log(`shot: ${join(work, step.shot)}`)
      }
    }
  } catch (error) {
    failed = `${error.where}: ${explain(error, error.op)}`
    await page.screenshot({ path: join(work, 'probe-failure.png'), style: HIDE_OVERLAYS }).catch(() => {})
  }

  if (sessionPath && !failed) await context.storageState({ path: sessionPath })
  console.log(`url: ${redact(page.url())}`)
  console.log(`title: ${redact(await page.title())}`)
  console.log(failed ? `FAILED ${redact(failed)}\nshot: ${join(work, 'probe-failure.png')}` : 'all steps passed')
  const listed = errors.list()
  console.log(listed.length ? `errors:\n${listed.map((e) => `  ! ${e}`).join('\n')}` : 'errors: none')
  if (flow.eval) {
    const result = await page.evaluate(`(${flow.eval})()`).catch((e) => `eval failed: ${e.message.split('\n')[0]}`)
    console.log(`eval: ${redact(JSON.stringify(result, null, 2))}`)
  }
  if (flow.aria !== false) console.log(`--- accessibility tree ---\n${await ariaOf(page, flow.aria, redact)}`)
  await context.close()
} finally {
  await browser.close().catch(() => {})
}
process.exit(failed ? 1 : 0)
