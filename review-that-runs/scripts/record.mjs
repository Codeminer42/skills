#!/usr/bin/env node
// Film a reproduction. The flow's checks say what a user SHOULD see, so a real bug fails one:
//   exit 0  caught   a check failed: the bug is on video. Keeps <name>.mp4 and <name>-end.png.
//   exit 1  missed   every check passed: the take did not catch the bug. The clip is deleted.
//   exit 2  broken   the flow or its setup could not run. No clip.
//   exit 3  stopped  an action could not be performed (a disabled or covered control, a missing
//                    label). Keeps both files: look at <name>-end.png and decide whether that is
//                    the bug or a wrong step.
// The video starts recording with the page and is trimmed to start after "setup", so login and
// navigation stay out of the clip (when ffmpeg is installed).
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  CURSOR_SCRIPT, HIDE_OVERLAYS, PAUSE, ariaOf, explain, fail, flowName, launch, mark, readCredentials, readFlow, redactor, runOp, sideways,
  unmark, viewportOf, watchErrors, workDir,
} from './lib.mjs'

const HOLD = 1500
// A check that never passes waits STEP_TIMEOUT; the clip keeps only this much of the wait.
const WAIT_KEPT = 3

const path = process.argv[2]
if (!path) fail('record', 'usage: record.mjs <flow.json>')
const flow = readFlow('record', path)
if (!flow.steps?.length) fail('record', `${path}: a recording needs "steps"`)
const work = workDir(path)
const name = flowName(path)
const credentials = readCredentials(work)
const vars = credentials[flow.as] ?? {}
const redact = redactor(credentials)
const sessionPath = flow.session ? join(work, `session-${flow.session}.json`) : null
const hasFfmpeg = (() => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

const clip = join(work, `${name}.${hasFfmpeg ? 'mp4' : 'webm'}`)
const endShot = join(work, `${name}-end.png`)
for (const old of [clip, endShot]) rmSync(old, { force: true })

const viewport = viewportOf(flow)
const videoDir = mkdtempSync(join(tmpdir(), 'review-that-runs-video-'))
const browser = await launch(work)
let outcome = 'missed'
let detail = 'every check passed'
let setupEndedAt = 0
let clipEndsAt = null
let video = null
try {
  // Without "size", Playwright scales the video down to fit 800x800.
  const context = await browser.newContext({
    viewport,
    recordVideo: { dir: videoDir, size: viewport },
    storageState: sessionPath && existsSync(sessionPath) ? sessionPath : undefined,
  })
  await context.addInitScript({ path: CURSOR_SCRIPT })
  const page = await context.newPage()
  video = page.video()
  const startedAt = Date.now()
  const errors = watchErrors(page, redact)

  const tryMark = async (step) => {
    if (!step.mark) return false
    await unmark(page)
    return mark(page, step.mark.target, step.mark.label).then(() => true, () => false)
  }

  try {
    await page.goto(flow.url)
    for (const op of flow.setup ?? []) {
      await runOp(page, flow.url, op, vars).catch((error) => {
        throw Object.assign(error, { stage: 'broken', where: 'setup', op })
      })
    }
    await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {})
    await page.waitForTimeout(PAUSE)
    setupEndedAt = (Date.now() - startedAt) / 1000

    for (const [i, step] of flow.steps.entries()) {
      const where = `step ${i + 1}`
      errors.at(where)
      // The mark goes up before the action, so a viewer finds the element first.
      if (await tryMark(step)) await page.waitForTimeout(1000)
      for (const op of step.do ?? []) {
        await runOp(page, flow.url, op, vars).catch((error) => {
          throw Object.assign(error, { stage: error.broken ? 'broken' : 'stopped', where, op, step })
        })
      }
      await page.waitForTimeout(PAUSE)
      for (const op of step.check ?? []) {
        const checkStartedAt = (Date.now() - startedAt) / 1000
        await runOp(page, flow.url, op, vars).catch((error) => {
          clipEndsAt = checkStartedAt + WAIT_KEPT
          throw Object.assign(error, { stage: error.broken ? 'broken' : 'caught', where, op, step })
        })
      }
      const scroll = await sideways(page)
      if (scroll) errors.add(`layout: ${scroll}`)
      if (step.shot) {
        await tryMark(step)
        await page.screenshot({ path: join(work, step.shot), fullPage: !!step.fullPage, style: HIDE_OVERLAYS })
        console.log(`shot: ${join(work, step.shot)}`)
      }
      await unmark(page)
    }
  } catch (error) {
    outcome = error.stage ?? 'broken'
    detail = `${error.where ?? 'setup'}: ${explain(error, error.op)}`
    if (outcome === 'stopped' || outcome === 'broken') {
      console.log(`--- accessibility tree at the failure ---\n${await ariaOf(page, true, redact)}`)
    }
    if (error.step) await tryMark(error.step)
  }

  // Hold the result on screen, then capture the end state without the cursor.
  await page.waitForTimeout(HOLD)
  if (outcome !== 'missed') await page.screenshot({ path: endShot, style: HIDE_OVERLAYS }).catch(() => {})
  const listed = errors.list()
  if (listed.length) console.log(`errors:\n${listed.map((e) => `  ! ${e}`).join('\n')}`)
  if (sessionPath && outcome !== 'broken' && !existsSync(sessionPath)) await context.storageState({ path: sessionPath })
  await context.close()
} finally {
  await browser.close().catch(() => {})
}

const raw = video ? await video.path().catch(() => null) : null
const keep = outcome === 'caught' || outcome === 'stopped'
if (keep && raw && existsSync(raw)) {
  if (hasFfmpeg) {
    // One lossy pass from Playwright's 25 fps WebM: H.264, at most 1280 wide, starting after setup.
    const length = clipEndsAt && outcome === 'caught' ? ['-t', String(Math.max(1, clipEndsAt - setupEndedAt))] : []
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(setupEndedAt), '-i', raw, ...length, '-vf', "scale='min(1280,iw)':-2",
      '-c:v', 'libx264', '-crf', '28', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', clip])
  } else {
    renameSync(raw, clip)
    console.log('ffmpeg not found: kept the WebM untrimmed, so the setup (login included) is in the clip')
  }
}
rmSync(videoDir, { recursive: true, force: true })

console.log(`${outcome.toUpperCase()} ${redact(detail)}`)
if (keep) console.log(`clip: ${clip}\nend: ${endShot}`)
if (outcome === 'missed') console.log('the take did not catch the bug; the clip was deleted')
process.exit({ caught: 0, missed: 1, broken: 2, stopped: 3 }[outcome])
