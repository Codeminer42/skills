#!/usr/bin/env node
// Checks the threat model's index (docs/threat-model.json) against the repository, the
// Markdown model and the boundary table in the agent instructions. Needs Node 18+ and git,
// and no package.
//
//   node scripts/threat-model.mjs                 check the working tree
//   node scripts/threat-model.mjs --fix           write what the Markdown repeats from the data, then check
//   node scripts/threat-model.mjs --base origin/main --body-file description.md
//                                                 also check a branch's description against the files it changes
//                                                 (the description can come from PR_BODY instead)
//   node scripts/threat-model.mjs --hook          Claude Code PreToolUse hook; reads the event from stdin
//   node scripts/threat-model.mjs --forget-session
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

// Edit these for the project.
const DOCS = 'docs';
const GUIDES = ['AGENTS.md', 'CLAUDE.md'];
// Each ADR folder, and the prefix its IDs carry when there are several folders that number
// their own records: { 'docs/adr': 'PL', 'apps/backend/docs/adr': 'BE' }.
const ADR_DIRS = { 'docs/adr': '' };
const FIX_COMMAND = 'node scripts/threat-model.mjs --fix';

const MODEL = `${DOCS}/threat-model.md`;
const DATA = `${DOCS}/threat-model.json`;
const KEEPING = `"Keeping it true" in ${MODEL}`;
const SEVERITIES = ['High', 'Medium', 'Low'];
const STATUSES = ['Open', 'To verify', 'Accepted', 'Mitigated'];
const STRIDE = ['Spoofing', 'Tampering', 'Repudiation', 'Information disclosure', 'Denial of service', 'Elevation of privilege'];
const LISTS = { assets: 'A', actors: 'X', boundaries: 'B', controls: 'C', threats: 'T' };
const HEADINGS = {
  assets: ['# Assets'],
  actors: ['# Actors'],
  boundaries: ['# Trust boundaries'],
  controls: ['# Controls', '# Controls in place'],
};
const TABLE_BEGIN = '<!-- BEGIN GENERATED threat-model boundaries: change the JSON, then run the fix command -->';
const TABLE_END = '<!-- END GENERATED threat-model boundaries -->';
const ENTRY = /^- \*\*([AXBC]\d+) [—–-] (.+?)\.?\*\*/;
const THREAT = /^## (T\d+) [—–-] (.+)$/;
const SUMMARY = /^\*\*(?:High|Medium|Low) · [^*]+\*\* · /;
const COUNTERED = /^- \*\*Countered by:\*\*/;
const COUNTERS = /\*\*Counters:\*\*[^\n]*?(?:T\d+(?:, T\d+)*|none yet)\./;

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isLine = (value) => typeof value === 'string' && value.trim() !== '' && !/[\r\n]/.test(value);
const isPath = (value) => isLine(value) && !/^\/|\/$|[*\s]|(^|\/)\.{1,2}(\/|$)/.test(value);
const isId = (prefix) => (value) => typeof value === 'string' && new RegExp(`^${prefix}[1-9]\\d*$`).test(value);
const isTest = (value) => isObject(value) && isPath(value.file) && isLine(value.title) && Object.keys(value).length === 2;
const number = (id) => Number(id.slice(1));
const plain = (text) => text.replace(/\\([!-/:-@[-`{-~])/g, '$1').replace(/\s+/g, ' ').trim().replace(/\.$/, '');
const under = (file, path) => file === path || file.startsWith(`${path}/`);
const tests = (entry) => entry.tests ?? [];
const listed = (ids) => (ids.length ? ids.join(', ') : 'none yet');

// ---- Reading ----

function git(root, ...args) {
  return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 28 });
}

// The data at a commit, or in the working tree when ref is undefined. null when there is none.
function readData(root, ref) {
  if (ref === undefined) return existsSync(join(root, DATA)) ? readFileSync(join(root, DATA), 'utf8') : null;
  try {
    return git(root, 'show', `${ref}:${DATA}`);
  } catch {
    return null;
  }
}

function load(root, ref) {
  const text = readData(root, ref);
  if (text === null) return { data: null, problems: [`${DATA}: missing`] };
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    return { data: null, problems: [`${DATA}: not valid JSON (${error.message})`] };
  }
  const problems = shape(data);
  return { data: problems.length ? null : data, problems };
}

// ---- Shape ----

const FIELDS = {
  assets: {},
  actors: {},
  boundaries: { paths: [isPath] },
  controls: { paths: [isPath], counters: [isId('T')], tests: [isTest, 0, true] },
  threats: {
    crosses: [isId('B'), 1],
    stride: [(value) => STRIDE.includes(value), 1],
    assets: [isId('A'), 1],
    paths: [isPath],
    tests: [isTest, 0, true],
    decisions: [isLine, 0, true],
  },
};
const SCALARS = {
  severity: (value) => SEVERITIES.includes(value),
  status: (value) => STATUSES.includes(value),
  fix: isLine,
};

export function shape(data) {
  if (!isObject(data)) return [`${DATA}: the top level is not an object`];
  const problems = Object.keys(data)
    .filter((key) => key !== '$schema' && !(key in LISTS))
    .map((key) => `${DATA}: "${key}" is not a list of the model`);
  for (const [list, prefix] of Object.entries(LISTS)) {
    if (!Array.isArray(data[list])) {
      problems.push(`${DATA}: "${list}" is missing or not a list`);
      continue;
    }
    const seen = new Set();
    data[list].forEach((entry, index) => {
      const where = `${DATA}: ${list}[${index}]`;
      if (!isObject(entry)) return problems.push(`${where} is not an object`);
      if (!isId(prefix)(entry.id)) problems.push(`${where}.id is not ${prefix} and a number`);
      if (seen.has(entry.id)) problems.push(`${where} repeats ${entry.id}; give it the next free ID`);
      seen.add(entry.id);
      if (!isLine(entry.title)) problems.push(`${where} has no one-line title`);
      const scalars = list === 'threats' ? SCALARS : {};
      for (const key of Object.keys(entry))
        if (!['id', 'title'].includes(key) && !(key in FIELDS[list]) && !(key in scalars))
          problems.push(`${where} has "${key}", which ${list} do not take`);
      for (const [key, valid] of Object.entries(scalars))
        if (!valid(entry[key])) problems.push(`${where}.${key} is ${JSON.stringify(entry[key])}`);
      for (const [key, [valid, minimum = 0, optional = false]] of Object.entries(FIELDS[list])) {
        const values = entry[key];
        if (values === undefined && optional) continue;
        if (!Array.isArray(values)) problems.push(`${where}.${key} is not a list`);
        else {
          if (values.length < minimum) problems.push(`${where}.${key} needs at least one entry`);
          for (const value of values) if (!valid(value)) problems.push(`${where}.${key} holds ${JSON.stringify(value)}`);
        }
      }
    });
  }
  return problems;
}

// ---- Links ----

function adrFiles(root) {
  const files = git(root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*.md').split('\0');
  return files.filter((file) => existsSync(join(root, file)) && Object.keys(ADR_DIRS).some((dir) => under(file, dir)));
}

// The record an ID such as ADR-0004 or BE-0112 names: the file that starts with the ID, or with
// its number.
function decision(root, all, id) {
  const files = all.filter((file) => Object.entries(ADR_DIRS).some(([dir, prefix]) => under(file, dir) && (!prefix || id.startsWith(`${prefix}-`))));
  const code = /\d+$/.exec(id)?.[0];
  const starts = (file, text) => new RegExp(`^${text.replace(/[^\w-]/g, '\\$&')}(?!\\d)`, 'i').test(basename(file));
  const found = files.filter((file) => starts(file, id));
  const matches = found.length ? found : files.filter((file) => code && starts(file, code));
  if (!matches.length) return `cites ${id}, which is not a record under ${Object.keys(ADR_DIRS).join(', ')}`;
  if (matches.length > 1) return `cites ${id}, which matches ${matches.join(' and ')}`;
  const text = readFileSync(join(root, matches[0]), 'utf8');
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? '';
  const gone = /^status:\s*["']?(superseded|rejected|deprecated)\b/im.exec(front);
  return gone ? `cites ${id}, which is ${gone[1].toLowerCase()}` : null;
}

function tracked(root) {
  const files = git(root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0');
  const known = new Set();
  for (const file of files) {
    if (!file || !existsSync(join(root, file))) continue;
    // Stop at a folder already seen: its parents are in too.
    for (let path = file; path !== '.' && !known.has(path); path = dirname(path)) known.add(path);
  }
  return known;
}

function linkProblems(root, data) {
  const problems = [];
  const say = (entry, text) => problems.push(`${DATA}: ${entry.id} ${text}`);
  const ids = Object.fromEntries(Object.keys(LISTS).map((list) => [list, new Set(data[list].map((entry) => entry.id))]));
  const known = tracked(root);
  const records = adrFiles(root);
  for (const entry of [...data.boundaries, ...data.controls, ...data.threats]) {
    for (const path of entry.paths)
      if (!known.has(path)) say(entry, `names \`${path}\`, which does not exist or is ignored by git`);
    for (const { file, title } of tests(entry)) {
      if (!known.has(file)) say(entry, `names the test file \`${file}\`, which does not exist or is ignored by git`);
      else if (!readFileSync(join(root, file), 'utf8').includes(title)) say(entry, `names the test "${title}", and \`${file}\` does not contain that title`);
    }
  }
  for (const control of data.controls)
    for (const id of control.counters) if (!ids.threats.has(id)) say(control, `counters ${id}, which is not a threat`);
  for (const threat of data.threats) {
    for (const id of threat.crosses) if (!ids.boundaries.has(id)) say(threat, `crosses ${id}, which is not a boundary`);
    for (const id of threat.assets) if (!ids.assets.has(id)) say(threat, `harms ${id}, which is not an asset`);
    for (const id of threat.decisions ?? []) {
      const problem = decision(root, records, id);
      if (problem) say(threat, problem);
    }
    if (threat.status === 'Mitigated' && !tests(threat).length) say(threat, `is Mitigated and names no test that shows it is closed (${KEEPING})`);
    if (threat.status === 'Mitigated' && !threat.paths.length) say(threat, `is Mitigated and names no file that keeps it closed (${KEEPING})`);
    if (threat.status === 'Accepted' && !threat.decisions?.length) say(threat, `is Accepted and cites no ADR (${KEEPING})`);
  }
  return problems;
}

function linkWarnings(data) {
  return [
    ...data.boundaries.filter((entry) => !entry.paths.length).map((entry) => `${entry.id} names no path, so no pull request is asked to cite it`),
    ...data.controls.filter((entry) => !entry.paths.length).map((entry) => `${entry.id} names no path; its entry should say the control lives outside this repository`),
    ...data.threats
      .filter((threat) => threat.status === 'Mitigated' && !counteredBy(data, threat).length)
      .map((threat) => `${threat.id} is Mitigated and no control counters it; add the control that closed it`),
  ];
}

// ---- Markdown ----

const counteredBy = (data, threat) =>
  data.controls.filter((control) => control.counters.includes(threat.id)).map((control) => control.id);

export const threatOrder = (threats) =>
  [...threats].sort(
    (a, b) =>
      SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) ||
      STATUSES.indexOf(a.status) - STATUSES.indexOf(b.status) ||
      number(a.id) - number(b.id),
  );

const escape = (text) => text.split(/(`[^`]+`)/).map((part, index) => (index % 2 ? part : part.replace(/[\\*_[\]<>|]/g, '\\$&'))).join('');
const summaryLine = (threat) =>
  `**${threat.severity} · ${threat.status} · ${threat.fix}** · ${threat.crosses.join(', ')} · ${threat.stride.join(', ')} · ${threat.assets.join(', ')}`;
const counteredLine = (data, threat) => `- **Countered by:** ${listed(counteredBy(data, threat))}.`;
const countersText = (control) => `**Counters:** ${listed(control.counters)}.`;
const testLines = (threat) =>
  tests(threat).length ? ['**Tests:**', '', ...tests(threat).map(({ file, title }) => `- \`${file}\`: ${escape(title)}`)] : [];

function trim(lines) {
  let start = 0;
  let end = lines.length;
  while (start < end && !lines[start].trim()) start++;
  while (end > start && !lines[end - 1].trim()) end--;
  return lines.slice(start, end);
}

// Which lines are inside a code fence.
function fences(lines) {
  let open = null;
  return lines.map((line) => {
    const mark = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (!open) {
      if (mark) open = mark[1];
      return Boolean(mark);
    }
    if (mark && mark[1][0] === open[0] && mark[1].length >= open.length && !mark[2].trim()) open = null;
    return true;
  });
}

function section(lines, headings) {
  const fenced = fences(lines);
  const at = lines.findIndex((line, index) => !fenced[index] && headings.includes(line.trim()));
  if (at === -1) return null;
  const next = lines.findIndex((line, index) => index > at && !fenced[index] && /^# /.test(line));
  return { start: at + 1, end: next === -1 ? lines.length : next };
}

// The entries of a section: `- **B1 — Title.** …`, each up to the next entry, or to the next line
// that starts at the margin after a blank one.
function entriesIn(lines, headings) {
  const range = section(lines, headings);
  if (!range) return null;
  const fenced = fences(lines);
  const entries = [];
  for (let index = range.start; index < range.end; index++) {
    if (fenced[index]) continue;
    const match = ENTRY.exec(lines[index]);
    const last = entries.at(-1);
    const outside = /^\S/.test(lines[index]) && (/^#{1,6} /.test(lines[index]) || !lines[index - 1].trim());
    if (last && last.end === undefined && (match || outside)) last.end = index;
    if (match) entries.push({ id: match[1], title: plain(match[2]), label: match[0], start: index });
  }
  if (entries.length) entries.at(-1).end ??= range.end;
  return { ...range, entries };
}

function threatsIn(lines) {
  const range = section(lines, ['# Threats']);
  if (!range) return null;
  const fenced = fences(lines);
  const threats = [];
  const preamble = [];
  for (let index = range.start; index < range.end; index++) {
    const match = !fenced[index] && THREAT.exec(lines[index]);
    if (match) threats.push({ id: match[1], title: plain(match[2]), heading: lines[index], body: [] });
    else (threats.at(-1)?.body ?? preamble).push(lines[index]);
  }
  return { ...range, preamble: trim(preamble), threats: threats.map((threat) => ({ ...threat, ...splitBody(threat.body) })) };
}

// The generated lines of a threat (first line, "Countered by", tests) apart from its prose.
function splitBody(body) {
  let rest = trim(body);
  const summary = SUMMARY.test(rest[0] ?? '') ? rest[0] : null;
  if (summary) rest = trim(rest.slice(1));
  let found = [];
  const label = rest.findIndex((line, index) => line.trim() === '**Tests:**' && !fences(rest)[index]);
  if (label !== -1) {
    let end = label + 1;
    while (end < rest.length && (!rest[end].trim() || /^- `[^`]+`: /.test(rest[end]))) end++;
    found = trim(rest.slice(label, end));
    rest = trim([...rest.slice(0, label), ...rest.slice(end)]);
  }
  const at = rest.findIndex((line) => COUNTERED.test(line));
  return { summary, tests: found, countered: at === -1 ? null : rest[at], prose: rest };
}

const hasProse = (threat) => threat.prose.some((line) => line.trim() && !COUNTERED.test(line));

function markdownProblems(data, text) {
  const problems = [];
  const lines = text.split('\n');
  const run = `run \`${FIX_COMMAND}\``;
  for (const [list, headings] of Object.entries(HEADINGS)) {
    const found = entriesIn(lines, headings);
    if (!found) {
      problems.push(`${MODEL}: no "${headings[0]}" section`);
      continue;
    }
    const written = found.entries.map((entry) => entry.id);
    for (const id of new Set(written.filter((id, index) => written.indexOf(id) !== index))) problems.push(`${MODEL}: "${headings[0]}" lists ${id} more than once`);
    for (const entry of found.entries)
      if (!data[list].some(({ id }) => id === entry.id)) problems.push(`${MODEL}: ${entry.id} has a line and no entry in ${DATA}; add the entry`);
    for (const entry of data[list]) {
      const line = found.entries.find(({ id }) => id === entry.id);
      if (!line) problems.push(`${MODEL}: ${entry.id} has no line under "${headings[0]}"; ${run}, then write it`);
      else {
        if (line.title !== plain(entry.title)) problems.push(`${MODEL}: ${entry.id} is titled "${line.title}", and ${DATA} titles it "${entry.title}"; ${run}`);
        const block = lines.slice(line.start, line.end).join('\n');
        const prose = block.slice(line.label.length).replace(COUNTERS, '').trim();
        if (!prose) problems.push(`${MODEL}: ${entry.id} has a title and nothing else; write its entry`);
        if (list === 'controls' && COUNTERS.exec(block)?.[0] !== countersText(entry)) problems.push(`${MODEL}: ${entry.id} should end with "${countersText(entry)}"; ${run}`);
      }
    }
  }
  const found = threatsIn(lines);
  if (!found) return [...problems, `${MODEL}: no "# Threats" section`];
  const written = found.threats.map((threat) => threat.id);
  const expected = threatOrder(data.threats).map((threat) => threat.id);
  for (const id of new Set(written.filter((id, index) => written.indexOf(id) !== index))) problems.push(`${MODEL}: ${id} has more than one section`);
  for (const id of written) if (!expected.includes(id)) problems.push(`${MODEL}: ${id} has a section and no entry in ${DATA}; add the entry`);
  if (!same(written.filter((id) => expected.includes(id)), expected.filter((id) => written.includes(id))))
    problems.push(`${MODEL}: the threats are not in severity, status and ID order; ${run}`);
  for (const threat of data.threats) {
    const entry = found.threats.find(({ id }) => id === threat.id);
    if (!entry) {
      problems.push(`${MODEL}: ${threat.id} has no section; ${run}, then write it`);
      continue;
    }
    if (entry.title !== plain(threat.title)) problems.push(`${MODEL}: ${threat.id} is titled "${entry.title}", and ${DATA} titles it "${threat.title}"; ${run}`);
    if (entry.summary !== summaryLine(threat)) problems.push(`${MODEL}: the first line of ${threat.id} does not match ${DATA}; ${run}`);
    if (entry.countered !== counteredLine(data, threat)) problems.push(`${MODEL}: "Countered by" in ${threat.id} does not match ${DATA}; ${run}`);
    if (!same(entry.tests.map(plain), testLines(threat).map(plain))) problems.push(`${MODEL}: the tests of ${threat.id} do not match ${DATA}; ${run}`);
    if (!hasProse(entry)) problems.push(`${MODEL}: ${threat.id} has nothing under its first line; write what goes wrong and where in the code (${KEEPING})`);
  }
  return problems;
}

// ---- Fix ----

function fixEntries(lines, list, entries) {
  const found = entriesIn(lines, HEADINGS[list]);
  if (!found) return lines;
  const out = [...lines];
  // From the bottom up, so earlier indexes stay valid.
  for (const line of [...found.entries].reverse()) {
    const entry = entries.find(({ id }) => id === line.id);
    if (!entry) continue;
    let block = out.slice(line.start, line.end).join('\n');
    if (line.title !== plain(entry.title)) block = `- **${entry.id} — ${escape(entry.title)}.**${block.slice(line.label.length)}`;
    if (list === 'controls') {
      if (COUNTERS.test(block)) block = block.replace(COUNTERS, () => countersText(entry));
      else {
        const body = block.trimEnd();
        // A last line inside a nested list or a fence gets the text as its own paragraph.
        const last = body.split('\n').at(-1);
        const own = /^\s+[-*] |^\s*(```|~~~)/.test(last);
        block = `${body}${own ? '\n\n  ' : ' '}${countersText(entry)}${block.slice(body.length)}`;
      }
    }
    out.splice(line.start, line.end - line.start, ...block.split('\n'));
  }
  const missing = entries.filter((entry) => !found.entries.some(({ id }) => id === entry.id));
  if (!missing.length) return out;
  const range = section(out, HEADINGS[list]);
  let end = range.end;
  while (end > range.start && !out[end - 1].trim()) end--;
  const added = missing.map((entry) => `- **${entry.id} — ${escape(entry.title)}.**${list === 'controls' ? ` ${countersText(entry)}` : ''}`);
  const gap = found.entries.length && found.entries.at(-1).end === found.end ? [] : [''];
  return [...out.slice(0, end), ...gap, ...added, ...(end === range.end && range.end < out.length ? [''] : []), ...out.slice(end)];
}

function fixThreats(lines, data) {
  const found = threatsIn(lines);
  if (!found) return lines;
  const out = [];
  const paragraph = (block) => block.length && out.push(...block, '');
  paragraph(found.preamble);
  for (const threat of threatOrder(data.threats)) {
    const entry = found.threats.find(({ id }) => id === threat.id);
    const heading = entry && entry.title === plain(threat.title) ? entry.heading : `## ${threat.id} — ${escape(threat.title)}`;
    let prose = entry?.prose ?? [];
    const line = counteredLine(data, threat);
    const at = prose.findIndex((text) => COUNTERED.test(text));
    if (at !== -1) prose = prose.with ? prose.with(at, line) : prose.map((text, index) => (index === at ? line : text));
    else {
      const before = prose.findIndex((text) => /^- \*\*(Mitigation options|Mitigated by|Accepted in|Verify)/.test(text));
      prose = before === -1 ? [...prose, line] : [...prose.slice(0, before), line, ...prose.slice(before)];
    }
    paragraph([heading]);
    paragraph([summaryLine(threat)]);
    paragraph(prose);
    const wanted = testLines(threat);
    paragraph(entry && same(entry.tests.map(plain), wanted.map(plain)) ? entry.tests : wanted);
  }
  // A section with no entry in the data stays, for a person to sort out.
  for (const entry of found.threats) if (!data.threats.some(({ id }) => id === entry.id)) paragraph([entry.heading, ...entry.body.slice(0, trimEnd(entry.body))]);
  return [...lines.slice(0, found.start), '', ...out, ...lines.slice(found.end)];
}

function trimEnd(lines) {
  let end = lines.length;
  while (end && !lines[end - 1].trim()) end--;
  return end;
}

export function boundaryTable(data) {
  return [
    '| Boundary | What it separates | Paths |',
    '| --- | --- | --- |',
    ...data.boundaries.map(
      ({ id, title, paths }) => `| [${id}](${MODEL}#trust-boundaries) | ${escape(title)} | ${paths.map((path) => `\`${path}\``).join(', ') || 'none named'} |`,
    ),
  ].join('\n');
}

// Formatters pad table cells, so tables are compared without padding.
const unpadded = (table) => table.trim().split('\n').map((line) => line.replace(/\s*\|\s*/g, '|').replace(/-{3,}/g, '---')).join('\n');

function guideTables(root) {
  const seen = new Set();
  return GUIDES.flatMap((guide) => {
    const path = join(root, guide);
    if (!existsSync(path) || seen.has(realpathSync(path))) return [];
    seen.add(realpathSync(path));
    const text = readFileSync(path, 'utf8');
    const begin = text.indexOf(TABLE_BEGIN);
    const end = text.indexOf(TABLE_END);
    return begin === -1 || end < begin ? [] : [{ guide, path, text, start: begin + TABLE_BEGIN.length, end }];
  });
}

function guideProblems(root, data) {
  const tables = guideTables(root);
  if (!tables.length) return [`${GUIDES.join(' or ')}: no generated boundary table; add these two lines, then run \`${FIX_COMMAND}\`:\n    ${TABLE_BEGIN}\n    ${TABLE_END}`];
  return tables
    .filter(({ text, start, end }) => unpadded(text.slice(start, end)) !== unpadded(boundaryTable(data)))
    .map(({ guide }) => `${guide}: the boundary table is out of date; run \`${FIX_COMMAND}\``);
}

export function fix(root) {
  const { data, problems } = load(root);
  if (!data) return problems;
  const path = join(root, MODEL);
  if (existsSync(path)) {
    const before = readFileSync(path, 'utf8');
    let lines = before.split('\n');
    const ids = [...Object.values(HEADINGS).flatMap((headings) => entriesIn(lines, headings)?.entries ?? []), ...(threatsIn(lines)?.threats ?? [])].map(({ id }) => id);
    const repeated = ids.filter((id, index) => ids.indexOf(id) !== index);
    if (repeated.length) return [`${MODEL}: ${repeated.join(', ')} appears more than once; give each its own ID first`];
    for (const list of Object.keys(HEADINGS)) lines = fixEntries(lines, list, data[list]);
    lines = fixThreats(lines, data);
    const after = `${lines.join('\n').trimEnd()}\n`;
    if (after !== before) writeFileSync(path, after);
  }
  for (const { path: guide, text, start, end } of guideTables(root))
    if (unpadded(text.slice(start, end)) !== unpadded(boundaryTable(data))) writeFileSync(guide, `${text.slice(0, start)}\n\n${boundaryTable(data)}\n\n${text.slice(end)}`);
  return [];
}

export function check(root) {
  const { data, problems } = load(root);
  if (!data) return { data, problems, warnings: [] };
  const model = join(root, MODEL);
  problems.push(...linkProblems(root, data));
  problems.push(...(existsSync(model) ? markdownProblems(data, readFileSync(model, 'utf8')) : [`${MODEL}: missing`]));
  problems.push(...guideProblems(root, data));
  return { data, problems, warnings: linkWarnings(data) };
}

// ---- Pull request ----

const RULED = ['boundaries', 'controls', 'threats'];
const all = (data) => RULED.flatMap((list) => data[list]);

// IDs count in the text of the description, not in its comments or code.
export const citedIds = (body) =>
  new Set(body.replace(/<!--[\s\S]*?-->/g, '').replace(/^(\s*)(```|~~~)[\s\S]*?^\s*\2.*$/gm, '').match(/\b[BCT][1-9]\d*\b/g) ?? []);

const reach = (entry, files) => files.filter((file) => [...entry.paths, ...tests(entry).map((test) => test.file)].some((path) => under(file, path)));

// The IDs that answer for an entry: a boundary's own or a threat that crosses it, a control's own
// or a threat it counters, and a threat's own only.
function answers(data, entry) {
  if (entry.id.startsWith('B')) return [entry.id, ...data.threats.filter((threat) => threat.crosses.includes(entry.id)).map(({ id }) => id)];
  return entry.id.startsWith('C') ? [entry.id, ...entry.counters] : [entry.id];
}

// What a change takes away from the data at its base.
export function loosened(before, after) {
  return all(before).flatMap((entry) => {
    const now = all(after).find(({ id }) => id === entry.id);
    if (!now) return [{ entry, reason: 'removes it from the data' }];
    if (entry.id.startsWith('T') && entry.status !== 'Mitigated') return [];
    if (entry.status === 'Mitigated' && now.status !== 'Mitigated') return [{ entry, reason: `moves it from Mitigated to ${now.status}` }];
    const lost = [
      ...entry.paths.filter((path) => !now.paths.some((other) => under(path, other))),
      ...tests(entry).filter((test) => !tests(now).some((other) => other.file === test.file && other.title === test.title)).map(({ title }) => `the test "${title}"`),
      ...(entry.counters ?? []).filter((id) => !now.counters.includes(id)),
    ];
    return lost.length ? [{ entry, reason: `drops ${lost.join(', ')} from it` }] : [];
  });
}

// Judges a description against the changed files, with the data at the base as well as at the
// head, so editing the data in the same pull request lifts no rule.
export function describe(head, base, files, body) {
  const problems = [];
  const notices = [];
  const cited = citedIds(body);
  const versions = base ? [head, base] : [head];
  const known = new Set(versions.flatMap(all).map(({ id }) => id));
  for (const id of cited) if (!known.has(id)) problems.push(`the description cites ${id}, which ${DATA} does not list`);
  for (const id of known) {
    const entries = versions.map((data) => ({ data, entry: all(data).find((entry) => entry.id === id) })).filter(({ entry }) => entry);
    const touched = [...new Set(entries.flatMap(({ entry }) => reach(entry, files)))];
    if (!touched.length) continue;
    // An answer has to hold in every version that lists the entry.
    const enough = entries.map(({ data, entry }) => answers(data, entry)).reduce((left, right) => left.filter((other) => right.includes(other)));
    if (enough.some((other) => cited.has(other))) continue;
    const { entry } = entries[0];
    const strict = !id.startsWith('T') || entries.some(({ entry: version }) => version.status === 'Mitigated');
    const why = id.startsWith('B') ? 'under the boundary' : id.startsWith('C') ? 'part of the control' : strict ? 'among the files that keep closed' : 'where a threat lives:';
    const message = `${touched.join(', ')}: ${why} ${id} (${entry.title}). Cite ${enough.join(', ')}${enough.length > 1 ? ', whichever the change touches' : ''}`;
    if (strict) problems.push(message);
    else notices.push(`${message} if the change affects it`);
  }
  if (base) {
    for (const { entry, reason } of loosened(base, head))
      if (!cited.has(entry.id)) problems.push(`${DATA}: this change ${reason}: ${entry.id} (${entry.title}). Cite ${entry.id} and say why`);
    for (const threat of head.threats)
      if (threat.status === 'Mitigated' && base.threats.find(({ id }) => id === threat.id)?.status !== 'Mitigated' && !cited.has(threat.id))
        problems.push(`${threat.id} (${threat.title}) becomes Mitigated in this change. Cite ${threat.id} and say what closed it`);
  }
  return { problems: [...new Set(problems)], notices };
}

function pullRequest(root, base, data, body) {
  let files;
  let from;
  try {
    from = git(root, 'merge-base', base, 'HEAD').trim();
    files = git(root, 'diff', '--name-only', '-z', '--no-renames', from, 'HEAD').split('\0').filter(Boolean);
  } catch {
    return { problems: [`git cannot compare HEAD with ${base}; is it fetched, with enough history?`], notices: [] };
  }
  const before = load(root, from);
  const result = describe(data, before.data, files, body);
  if (!before.data && readData(root, from) !== null)
    result.notices.push(`${DATA} at the base does not load with these rules, so the change was judged against the head's data alone; a reviewer checks what it loosens`);
  return result;
}

// ---- Claude Code hook ----

export function notice(data, file) {
  const touched = all(data).filter((entry) => reach(entry, [file]).length);
  if (!touched.length) return null;
  const lines = [`${file} is in the threat model:`];
  for (const entry of touched) {
    const kind = { B: 'boundary', C: 'control' }[entry.id[0]] ?? `${entry.severity} · ${entry.status}`;
    lines.push(`- ${entry.id} — ${entry.title} (${kind})`);
    if (entry.status === 'Mitigated' || entry.id.startsWith('C')) for (const test of tests(entry)) lines.push(`  kept by ${test.file}: "${test.title}"`);
  }
  const { problems } = describe(data, null, [file], '');
  if (problems.length) lines.push('If CI checks pull request descriptions, it fails this change until the description answers:', ...problems.map((problem) => `  - ${problem}`));
  lines.push(`Read these entries in ${MODEL} before changing the file, and follow ${KEEPING} if the change makes them wrong.`);
  return lines.join('\n');
}

function memoryFile(input) {
  const ids = [input?.session_id, input?.agent_id].filter((id) => id !== undefined);
  if (!input?.session_id || !ids.every((id) => typeof id === 'string' && /^[\w-]+$/.test(id))) return null;
  return join(tmpdir(), `threat-model-notices-${ids.join('-')}`);
}

function realPath(path) {
  let existing = path;
  while (!existsSync(existing) && dirname(existing) !== existing) existing = dirname(existing);
  return join(realpathSync(existing), relative(existing, path));
}

function hook(input) {
  const given = input?.tool_input?.file_path;
  if (typeof given !== 'string' || !isAbsolute(given)) return null;
  const path = realPath(given);
  const memory = memoryFile(input);
  if (memory && existsSync(memory) && readFileSync(memory, 'utf8').split('\n').includes(path)) return null;
  // The nearest folder that holds the data, so a worktree uses its own copy.
  let root = dirname(path);
  while (!existsSync(join(root, DATA))) {
    if (dirname(root) === root) return null;
    root = dirname(root);
  }
  const { data } = load(root);
  const text = data && notice(data, relative(root, path).split(sep).join('/'));
  if (!text) return null;
  if (memory) appendFileSync(memory, `${path}\n`);
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: text } };
}

// A hook never blocks the tool call: any failure prints nothing.
function runHook(forget) {
  try {
    const input = JSON.parse(readFileSync(0, 'utf8'));
    if (forget) {
      const memory = memoryFile(input);
      if (memory) rmSync(memory, { force: true });
      return;
    }
    const output = hook(input);
    if (output) process.stdout.write(JSON.stringify(output));
  } catch {
    // Nothing to say.
  }
}

// ---- Command line ----

function main() {
  const { values } = parseArgs({
    options: {
      fix: { type: 'boolean' },
      base: { type: 'string' },
      'body-file': { type: 'string' },
      root: { type: 'string' },
      hook: { type: 'boolean' },
      'forget-session': { type: 'boolean' },
    },
  });
  if (values.hook || values['forget-session']) return runHook(Boolean(values['forget-session']));
  const root = resolve(values.root ?? join(dirname(fileURLToPath(import.meta.url)), '..'));
  const problems = values.fix ? fix(root) : [];
  if (problems.length) problems.push('--fix changed nothing');
  const result = problems.length ? { data: null, problems, warnings: [] } : check(root);
  if (values.base !== undefined && result.data) {
    const body = values['body-file'] ? readFileSync(values['body-file'], 'utf8') : process.env.PR_BODY;
    if (body === undefined) result.problems.push('--base needs a description: pass --body-file or set PR_BODY');
    else {
      const pull = pullRequest(root, values.base, result.data, body);
      result.problems.push(...pull.problems);
      result.warnings.push(...pull.notices);
    }
  }
  for (const warning of result.warnings) console.log(`${process.env.GITHUB_ACTIONS ? '::warning::' : '  ! '}${warning}`);
  for (const problem of result.problems) console.error(`  ✗ ${problem}`);
  if (result.problems.length) {
    console.error(`threat-model: ${result.problems.length} problem(s)`);
    process.exitCode = 1;
  } else console.log(`threat-model: ok (${Object.keys(LISTS).map((list) => `${result.data[list].length} ${list}`).join(', ')})`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
