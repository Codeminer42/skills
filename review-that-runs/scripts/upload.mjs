#!/usr/bin/env node
// Uploads screenshots and recordings to GitHub and prints the markdown that shows each one.
//
//   node upload.mjs <owner>/<repo> shots/overflow.png["#alt text"] [shots/dead-click.mp4 ...]
//
// `gh pr comment --attach` makes a comment on the conversation, never an inline one. This calls
// the endpoint behind it, so the markdown can go into any comment body before the review is posted.
// Prints one line per file, in order, and only once every upload has worked. Exit 2 means none
// should be used.
import { execFileSync } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { basename, extname } from 'node:path'
import { fileURLToPath } from 'node:url'

const TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
}

export const parse = (arg) => {
  const [, file, alt] = arg.match(/^([^#]*)#?(.*)$/s)
  const ext = extname(file).toLowerCase()
  if (!TYPES[ext]) throw new Error(`${file}: GitHub takes ${Object.keys(TYPES).join(' ')}`)
  const name = basename(file)
  return { file, name, type: TYPES[ext], alt: alt || basename(name, extname(name)).replaceAll('-', ' '), bytes: readFileSync(file) }
}

// GitHub renders a player for a bare video URL alone in its paragraph. Images need the syntax.
export const markdown = ({ type, alt }, url) =>
  type.startsWith('video/') ? url : `![${alt.replace(/[[\]\\]/g, '\\$&')}](${url})`

export const upload = async ({ name, type, bytes }, { repoId, token, base = 'https://uploads.github.com' }) => {
  const url = new URL('/user-attachments/assets', base)
  url.search = new URLSearchParams({ name, content_type: type, repository_id: repoId })
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/octet-stream' },
    body: bytes,
  })
  const text = await res.text()
  if (res.status === 404) throw new Error(`${name}: refused, the token cannot write to this repository`)
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status} ${text.slice(0, 200)}`)
  const asset = JSON.parse(text)
  if (!asset.url) throw new Error(`${name}: the answer has no URL`)
  return asset.url
}

const main = async ([repo, ...args]) => {
  if (!/^[^/\s]+\/[^/\s]+$/.test(repo ?? '') || !args.length) throw new Error('usage: upload.mjs <owner>/<repo> <file>[#alt text] ...')
  const files = args.map(parse)
  const gh = (...a) => execFileSync('gh', a, { encoding: 'utf8' }).trim()
  const auth = { repoId: gh('api', `repos/${repo}`, '--jq', '.id'), token: gh('auth', 'token') }
  const lines = []
  for (const f of files) lines.push(markdown(f, await upload(f, auth)))
  console.log(lines.join('\n'))
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(`upload: ${e.message}`)
    process.exit(2)
  })
}
