#!/usr/bin/env node
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { emptyLogins, loginFields } from './evidence.mjs'
import { fail, readConfig } from './lib.mjs'

const usage = `usage: qa-logins.mjs <evidence folder> <role>[=<email>] ...

Writes <evidence folder>/.credentials.json with an entry for every role that has none, its fields
empty and the file readable only by you. Then prints which fields are still empty, never a value.
The user fills the passwords in with an editor, so they never pass through the conversation.
Exits 1 while a field is empty.`

const [dir, ...roleArgs] = process.argv.slice(2)
if (!dir || dir.startsWith('--') || !roleArgs.length) fail('qa-logins', usage)

const fields = loginFields(readConfig().login)
const path = join(dir, '.credentials.json')
const credentials = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
const roles = roleArgs.map((arg) => {
  const [role, ...email] = arg.split('=')
  credentials[role] ??= Object.fromEntries(fields.map((field) => [field, '']))
  for (const field of fields) credentials[role][field] ??= ''
  if (email.length && fields.includes('email') && !credentials[role].email) credentials[role].email = email.join('=')
  return role
})

mkdirSync(dir, { recursive: true })
writeFileSync(path, `${JSON.stringify(credentials, null, 2)}\n`, { mode: 0o600 })
chmodSync(path, 0o600)

const empty = emptyLogins(credentials, roles, fields)
if (!empty.length) {
  console.log(`qa-logins: ${path} has every field for ${roles.join(', ')}`)
  process.exit(0)
}
console.log(`qa-logins: fill in ${empty.join(', ')} in ${path}
Open it in your editor (for example: ! $EDITOR ${path}). Don't paste a password in the chat.`)
process.exit(1)
