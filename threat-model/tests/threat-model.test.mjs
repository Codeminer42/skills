// Run with: node --test threat-model/tests/
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '../assets/threat-model.mjs');
const TITLE = "refuses another patient's appointment";

const model = () => ({
  assets: [{ id: 'A1', title: 'Medical records' }],
  actors: [{ id: 'X1', title: 'A signed-in patient' }],
  boundaries: [{ id: 'B1', title: 'Session to data', paths: ['app/appointments'] }],
  controls: [{ id: 'C1', title: 'Every route needs a session', paths: ['app/auth.ts'], counters: ['T2'] }],
  threats: [
    { id: 'T1', title: 'Backups are readable', severity: 'Low', status: 'Open', fix: 'Outside', crosses: ['B1'], stride: ['Information disclosure'], assets: ['A1'], paths: ['app/backup.ts'] },
    { id: 'T2', title: 'A patient reads another_patient', severity: 'High', status: 'Open', fix: 'API', crosses: ['B1'], stride: ['Information disclosure'], assets: ['A1'], paths: ['app/appointments/show.ts'] },
  ],
});

const MARKDOWN = `# Threat Model

# Assets

- **A1 — Medical records.** Why.

# Actors

- **X1 — A signed-in patient.** Reaches the API.

# Trust boundaries

\`\`\`
# not a heading
\`\`\`

- **B1 — Session to data.** What crosses it.

# Threats

Ordered by severity.

## T1 — Backups are readable

- Evidence for T1.

## T2 — A patient reads another\\_patient

- Evidence for T2.
- **Mitigation options:** scope it.

# Controls

## Sessions

- **C1 — Every route needs a session.** Stops anonymous reads.

# Out of scope

Nothing.
`;

function repo(t, data = model()) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'threat-model-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', stdio: 'pipe' });
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const save = (next) => write('docs/threat-model.json', JSON.stringify(next, null, 2));
  const run = (args = [], { body, input } = {}) => {
    const env = { ...process.env, GITHUB_ACTIONS: '' };
    delete env.PR_BODY;
    if (body !== undefined) env.PR_BODY = body;
    const result = spawnSync('node', [join(root, 'scripts/threat-model.mjs'), ...args], { encoding: 'utf8', env, input });
    return { code: result.status, out: result.stdout + result.stderr };
  };
  const commit = () => (git('add', '-A'), git('commit', '-qm', 'x'));
  git('init', '-qb', 'main');
  mkdirSync(join(root, 'scripts'));
  copyFileSync(SCRIPT, join(root, 'scripts/threat-model.mjs'));
  for (const file of ['app/appointments/show.ts', 'app/auth.ts', 'app/backup.ts', 'app/other.ts']) write(file, 'x\n');
  write('tests/show.spec.ts', `test("${TITLE}", () => {})\n`);
  write('docs/adr/0004-live-with-it.md', '---\nstatus: accepted\n---\n');
  write('AGENTS.md', '# Agents\n\n<!-- BEGIN GENERATED threat-model boundaries: change the JSON, then run the fix command -->\n<!-- END GENERATED threat-model boundaries -->\n');
  write('docs/threat-model.md', MARKDOWN);
  save(data);
  const branch = () => {
    assert.equal(run(['--fix']).code, 0);
    commit();
    git('switch', '-qc', 'work');
  };
  return { root, run, write, save, commit, branch, read: (path) => readFileSync(join(root, path), 'utf8') };
}

const mitigate = (data) => {
  Object.assign(data.threats[1], { status: 'Mitigated', tests: [{ file: 'tests/show.spec.ts', title: TITLE }] });
  return data;
};

test('--fix writes the generated lines, keeps the prose, and settles in one run', (t) => {
  const r = repo(t);
  assert.equal(r.run().code, 1);
  const fixed = r.run(['--fix']);
  assert.equal(fixed.code, 0, fixed.out);
  const text = r.read('docs/threat-model.md');
  assert.ok(text.indexOf('## T2') < text.indexOf('## T1'));
  assert.match(text, /\*\*High · Open · API\*\* · B1 · Information disclosure · A1/);
  assert.match(text, /- Evidence for T2\.\n- \*\*Countered by:\*\* C1\.\n- \*\*Mitigation options/);
  assert.match(text, /- Evidence for T1\.\n- \*\*Countered by:\*\* none yet\./);
  assert.match(text, /Stops anonymous reads\. \*\*Counters:\*\* T2\./);
  assert.match(text, /# Out of scope\n\nNothing\.\n$/);
  assert.match(r.read('AGENTS.md'), /\| \[B1\]/);
  r.run(['--fix']);
  assert.equal(r.read('docs/threat-model.md'), text);
});

test('a paragraph after the list is not part of the last entry', (t) => {
  const r = repo(t);
  r.write('docs/threat-model.md', MARKDOWN.replace('anonymous reads.', 'anonymous reads.\n\n  More on it.\n\nClosing words.'));
  assert.equal(r.run(['--fix']).code, 0);
  assert.match(r.read('docs/threat-model.md'), /More on it\. \*\*Counters:\*\* T2\.\n\nClosing words\.\n/);
});

test('--fix adds a stub for a new entry, and the check fails until it is written', (t) => {
  const data = model();
  data.boundaries.push({ id: 'B2', title: 'New', paths: ['app/other.ts'] });
  data.controls.push({ id: 'C2', title: 'New control', paths: ['app/other.ts'], counters: ['T3'] });
  data.threats.push({ ...data.threats[0], id: 'T3', title: 'New threat' });
  const { code, out } = repo(t, data).run(['--fix']);
  assert.equal(code, 1);
  assert.match(out, /B2 has a title and nothing else/);
  assert.match(out, /C2 has a title and nothing else/);
  assert.match(out, /T3 has nothing under its first line/);
  assert.match(out, /3 problem/);
});

test('a mitigated threat lists its tests', (t) => {
  const r = repo(t, mitigate(model()));
  assert.equal(r.run(['--fix']).code, 0);
  assert.match(r.read('docs/threat-model.md'), /\*\*Tests:\*\*\n\n- `tests\/show\.spec\.ts`: refuses another patient's appointment\n/);
  r.write('tests/show.spec.ts', 'test("renamed", () => {})\n');
  assert.match(r.run().out, /does not contain that title/);
});

for (const [name, change, message] of [
  ['a missing path', (d) => d.boundaries[0].paths.push('app/gone.ts'), /B1 names `app\/gone\.ts`/],
  ['a mitigated threat with no test', (d) => (d.threats[0].status = 'Mitigated'), /T1 is Mitigated and names no test/],
  ['an accepted threat with no ADR', (d) => (d.threats[0].status = 'Accepted'), /T1 is Accepted and cites no ADR/],
  ['an unknown ADR', (d) => (d.threats[0].decisions = ['ADR-0009']), /cites ADR-0009, which is not a record/],
  ['an unknown threat in a control', (d) => d.controls[0].counters.push('T9'), /C1 counters T9/],
  ['a repeated ID', (d) => d.threats.push(d.threats[0]), /repeats T1/],
  ['an unknown key', (d) => (d.threats[0].owner = 'me'), /"owner"/],
  ['a missing list', (d) => delete d.controls, /"controls" is missing/],
])
  test(`fails on ${name}`, (t) => {
    const data = model();
    change(data);
    const { code, out } = repo(t, data).run(['--fix']);
    assert.equal(code, 1);
    assert.match(out, message);
  });

test('an ADR counts until it is superseded', (t) => {
  const data = model();
  Object.assign(data.threats[0], { status: 'Accepted', decisions: ['ADR-0004'] });
  const r = repo(t, data);
  assert.equal(r.run(['--fix']).code, 0);
  r.write('docs/adr/0004-live-with-it.md', '---\nstatus: superseded\n---\n');
  assert.match(r.run().out, /cites ADR-0004, which is superseded/);
});

test('folders that number their own records are told apart by prefix', (t) => {
  const data = model();
  data.threats[0].decisions = ['BE-0004'];
  const r = repo(t, data);
  r.write('api/adr/0004-other.md', '---\nstatus: accepted\n---\n');
  const script = r.read('scripts/threat-model.mjs');
  const dirs = (text) => r.write('scripts/threat-model.mjs', script.replace("{ 'docs/adr': '' }", text));
  dirs("{ 'docs/adr': '', 'api/adr': '' }");
  assert.match(r.run(['--fix']).out, /cites BE-0004, which matches/);
  dirs("{ 'docs/adr': 'PL', 'api/adr': 'BE' }");
  assert.equal(r.run().code, 0);
});

test('a description cites what its files touch', (t) => {
  const r = repo(t, mitigate(model()));
  r.branch();
  r.write('app/auth.ts', 'y\n');
  r.write('app/backup.ts', 'y\n');
  r.commit();
  const check = (body) => r.run(['--base', 'main'], { body });
  const none = check('Tidy up');
  assert.equal(none.code, 1);
  assert.match(none.out, /control C1 .*Cite C1, T2/);
  assert.match(none.out, /! app\/backup\.ts: where a threat lives: T1/);
  assert.equal(check('Touches C1').code, 0);
  assert.equal(check('Touches T2').code, 0);
  assert.equal(check('<!-- C1 -->').code, 1);
  assert.match(check('C1 and T99').out, /cites T99/);
  assert.match(r.run(['--base', 'main']).out, /needs a description/);
  assert.match(r.run(['--base', 'nowhere'], { body: '' }).out, /cannot compare/);
});

test('a mitigated threat needs its own ID, not only its boundary', (t) => {
  const r = repo(t, mitigate(model()));
  r.branch();
  r.write('app/appointments/show.ts', 'y\n');
  r.commit();
  assert.equal(r.run(['--base', 'main'], { body: 'B1' }).code, 1);
  assert.equal(r.run(['--base', 'main'], { body: 'T2' }).code, 0);
});

test('editing the data does not lift a rule', (t) => {
  const r = repo(t, mitigate(model()));
  r.branch();
  const data = mitigate(model());
  data.controls = [];
  data.threats[1].status = 'Open';
  r.save(data);
  r.write('docs/threat-model.md', r.read('docs/threat-model.md').replace(/^- \*\*C1.*\n/m, ''));
  r.write('app/auth.ts', 'y\n');
  assert.equal(r.run(['--fix']).code, 0);
  r.commit();
  const { code, out } = r.run(['--base', 'main'], { body: 'Tidy up' });
  assert.equal(code, 1);
  assert.match(out, /app\/auth\.ts: part of the control C1/);
  assert.match(out, /removes it from the data: C1/);
  assert.match(out, /moves it from Mitigated to Open: T2/);
  assert.equal(r.run(['--base', 'main'], { body: 'C1 and T2' }).code, 0);
});

test('a threat that becomes mitigated is cited', (t) => {
  const r = repo(t);
  r.branch();
  r.save(mitigate(model()));
  r.run(['--fix']);
  r.commit();
  assert.match(r.run(['--base', 'main'], { body: '' }).out, /T2 .* becomes Mitigated/);
});

test('the hook speaks once per file and session, and never fails', (t) => {
  const r = repo(t);
  const session_id = `test-${process.pid}-${Date.now()}`;
  const input = (file) => JSON.stringify({ session_id, tool_input: { file_path: join(r.root, file) } });
  const first = r.run(['--hook'], { input: input('app/auth.ts') });
  assert.match(JSON.parse(first.out).hookSpecificOutput.additionalContext, /C1 — Every route needs a session \(control\)/);
  assert.equal(r.run(['--hook'], { input: input('app/auth.ts') }).out, '');
  r.run(['--forget-session'], { input: input('app/auth.ts') });
  assert.notEqual(r.run(['--hook'], { input: input('app/auth.ts') }).out, '');
  r.run(['--forget-session'], { input: input('app/auth.ts') });
  assert.equal(r.run(['--hook'], { input: input('app/other.ts') }).out, '');
  assert.deepEqual(r.run(['--hook'], { input: 'nonsense' }), { code: 0, out: '' });
});
