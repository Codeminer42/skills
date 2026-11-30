#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assumedAbsent, describe, publishedTested, sameCode, scenarioFile, secretsIn, shortCommit, testedLine, treeOf, uncontrolledNegatives } from './evidence.mjs'
import { readQa } from './lib.mjs'

const ARTIFACT_FILE_LIMIT = 15 * 1024 * 1024
const VIDEO_EXT = /\.(mp4|webm|mov)$/i
const ARTIFACT_URL = /^https:\/\/claude\.ai\/(code\/)?artifact\/[\w-]+$/

const usage = `usage:
  qa-artifact.mjs build <qa.json> <outDir>        write <outDir>/index.html + media/ + scenarios.json, print the Artifact files map
  qa-artifact.mjs link <qa.json> <artifact URL> [--other-code]   post (or update) one short PR comment: the page's link, the verdict and the commit it ran on, no media. Refuses when the PR's head is not the code the scenarios ran on, unless --other-code`

const fail = (message) => {
  console.error(`qa-artifact: ${message}`)
  process.exit(1)
}

const readData = (path) => {
  const data = readQa('qa-artifact', path)
  const base = dirname(resolve(path))
  const problems = []
  if (!data.result.verdict || !data.driver || !data.date) problems.push('no run recorded: run qa-run.mjs first')
  if (!data.tested?.commit) problems.push('no commit recorded: set "tested.from" and run qa-run.mjs again')
  for (const change of data.checkChanges ?? []) {
    if (!change.why) problems.push(`scenario ${change.scenario} lost ${change.removed.length} of the checks it had on its first run (${change.removed.join('; ')}): write why in checkChanges`)
  }
  for (const { step, target } of uncontrolledNegatives(data, { passedOnly: true })) {
    problems.push(`${step} passed on not seeing ${JSON.stringify(target)}, but no step that sees or uses that target passed, so the name may be wrong`)
  }
  const credentialsPath = join(base, '.credentials.json')
  const credentials = existsSync(credentialsPath) ? JSON.parse(readFileSync(credentialsPath, 'utf8')) : {}
  for (const secret of secretsIn(JSON.stringify(data), credentials)) problems.push(`the value of ${secret} from .credentials.json is written in qa.json: use \${${secret.split('.')[1]}} in the login steps instead`)
  data.scenarios.forEach((scenario) => {
    scenario.steps.forEach((step, j) => {
      step.action ||= describe(step.do)
      step.expected ||= describe(step.check)
      if (!step.action) problems.push(`scenario ${scenario.id} step ${j + 1} has neither "action" nor "do"`)
    })
  })
  for (const media of allMedia(data)) {
    media.file = resolve(base, media.file ?? '')
    if (!existsSync(media.file)) problems.push(`media file not found: ${media.file}`)
    else if (statSync(media.file).size > ARTIFACT_FILE_LIMIT) problems.push(`over 15 MB: ${media.file}`)
    media.kind = VIDEO_EXT.test(media.file) ? 'video' : 'image'
  }
  if (problems.length) fail(`invalid ${path}:\n  - ${problems.join('\n  - ')}`)
  return data
}

function* allMedia(data) {
  for (const finding of data.findings ?? []) yield* finding.media ?? []
  for (const scenario of data.scenarios ?? []) {
    yield* scenario.media ?? []
    if (scenario.poster) yield scenario.poster
    for (const step of scenario.steps ?? []) yield* step.media ?? []
  }
  for (const page of data.layout?.pages ?? []) if (page.shot) yield page.shot
}

const commentBody = (data, artifactUrl, headNote) => {
  const { verdict, summary, passed = 0, failed = 0, blocked = 0 } = data.result
  const findings = data.findings?.length ?? 0
  const ranOn = testedLine(data.tested)
  return [
    `## QA: ${data.title}`,
    '',
    `**QA page, with the screenshots, videos and the steps to repeat it by hand:** ${artifactUrl}`,
    '',
    `**${verdict.replace('-', ' ')}**: ${summary}`,
    '',
    `${passed} passed, ${failed} failed, ${blocked} blocked · ${findings} ${findings === 1 ? 'finding' : 'findings'}`,
    '',
    ...(ranOn ? [`Ran on ${ranOn}.${headNote ? ` ${headNote}` : ''} The page has the scenario file and the command to replay it.`, ''] : []),
  ].join('\n')
}

const headNoteFor = (data, dir, allowOtherCode) => {
  if (!data.tested?.commit) return null
  const head = execFileSync('gh', ['pr', 'view', String(data.pr.number), '--json', 'headRefOid', '--jq', '.headRefOid'], { cwd: dir, encoding: 'utf8' }).trim()
  const match = sameCode(data.tested, { commit: head, tree: treeOf(dir, head) })
  if (match === 'same') return null
  if (match === 'same-commit-with-changes') return 'The local changes are not in the pull request.'
  const note = `**The pull request is now at \`${shortCommit(head)}\`, which is not the code these scenarios ran on.**`
  if (allowOtherCode) return note
  return fail(`PR #${data.pr.number} is at ${shortCommit(head)}, and the scenarios ran on ${shortCommit(data.tested.commit)}${data.tested.changedFileCount ? ' plus local changes' : ''}. Push what was tested, or run qa-run.mjs again on the PR's head. --other-code links the page anyway and says so in the comment.`)
}

const linkArtifact = (dataPath, artifactUrl, allowOtherCode) => {
  if (!ARTIFACT_URL.test(artifactUrl)) fail(`not a claude.ai artifact link: ${artifactUrl}`)
  const dir = dirname(resolve(dataPath))
  const data = JSON.parse(readFileSync(dataPath, 'utf8'))
  if (!data.pr) fail('qa.json has no PR, so there is nothing to link the page on')
  writeFileSync(join(dir, 'comment.md'), commentBody(data, artifactUrl, headNoteFor(data, dir, allowOtherCode)))
  const commentId = data.pr.commentUrl?.match(/issuecomment-(\d+)/)?.[1]
  if (commentId) {
    execFileSync('gh', ['api', '-X', 'PATCH', `repos/{owner}/{repo}/issues/comments/${commentId}`, '-F', 'body=@comment.md', '--silent'], { cwd: dir })
    console.error(`updated ${data.pr.commentUrl}`)
  } else {
    data.pr.commentUrl = execFileSync('gh', ['pr', 'comment', String(data.pr.number), '--body-file', 'comment.md'], { cwd: dir, encoding: 'utf8' })
      .trim().split('\n').pop()
    console.error(`posted ${data.pr.commentUrl}`)
  }
  data.pr.artifactUrl = artifactUrl
  writeFileSync(dataPath, `${JSON.stringify(data, null, 2)}\n`)
}

const build = (data, outDir) => {
  mkdirSync(join(outDir, 'media'), { recursive: true })
  const files = {}
  for (const media of allMedia(data)) {
    const name = basename(media.file)
    media.src = `media/${name}`
    const target = resolve(outDir, media.src)
    if (!files[media.src]) copyFileSync(media.file, target)
    files[media.src] = target
    delete media.file
    delete media.auto
  }
  const replayFile = resolve(outDir, 'scenarios.json')
  writeFileSync(replayFile, `${JSON.stringify(scenarioFile(data), null, 2)}\n`)
  files['scenarios.json'] = replayFile
  data.replayFile = 'scenarios.json'
  data.assumedAbsent = assumedAbsent(data)
  data.tested = publishedTested(data.tested)
  for (const scenario of data.scenarios) for (const step of scenario.steps) {
    delete step.do
    delete step.check
  }

  const templateName = 'template.html'
  const template = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', templateName), 'utf8')
  const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  const pageTitle = data.pr ? `QA PR #${data.pr.number}` : `QA ${data.branch}`
  const html = template
    .replace('QA_TITLE', () => escapeHtml(pageTitle))
    .replace('/*QA_DATA*/', () => JSON.stringify(data).replace(/</g, '\\u003c'))
  writeFileSync(join(outDir, 'index.html'), html)
  console.log(JSON.stringify(files, null, 2))
}

const [command, dataPath, ...rest] = process.argv.slice(2)
if (command === 'build' && dataPath && rest[0]) build(readData(dataPath), resolve(rest[0]))
else if (command === 'link' && dataPath && rest[0]) linkArtifact(dataPath, rest[0], rest.includes('--other-code'))
else fail(usage)
