// Installs adr.sh into throwaway repositories and runs it, the way the skill
// and CI do. Node is only the test runner; the checker needs bash, git and awk.
//
//   node --test adr-setup/tests/adr.test.mjs
//   ADR_TEST_BASH=/bin/bash node --test adr-setup/tests/adr.test.mjs
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const assets = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets');
const asset = (name) => readFileSync(join(assets, name), 'utf8');

const BASH = process.env.ADR_TEST_BASH ?? 'bash';

const adr = (root, args, env = environment()) =>
  spawnSync(BASH, ['scripts/adr.sh', ...args], {
    cwd: root,
    encoding: 'utf8',
    env,
  });

function environment(extra = {}) {
  const env = { ...process.env, ...extra };
  delete env.GITHUB_ACTIONS;
  if (!('PR_BODY' in extra)) delete env.PR_BODY;
  return env;
}

const FIRST =
  'docs/adr/202610161200-record-architecture-decisions-with-adrs.md';

// A record as the template shapes it: frontmatter, title, notes, sections.
const record = (
  title,
  {
    status = 'accepted',
    relations = {},
    notes = [],
    context = 'Why.',
    decision = 'What.',
  } = {},
) =>
  [
    '---',
    `status: ${status}`,
    ...Object.entries(relations).map(
      ([key, stems]) => `${key}: [${stems.join(', ')}]`,
    ),
    '---',
    '',
    `# ${title}`,
    '',
    ...notes.flatMap((line) => [line, '']),
    '## Context',
    '',
    context,
    '',
    '## Decision',
    '',
    decision,
    '',
    '## Consequences',
    '',
    'Then.',
    '',
  ].join('\n');

const note = (verb, title, stem, date = '2026-10-17') =>
  `> ${verb} by [${title}](./${stem}.md) on ${date}: why.`;

// A record from an earlier setup, with its status in a section.
const legacy = (title, status = 'Accepted', extra = '') =>
  `# ${title}\n\n## Status\n\n${status}\n\n## Context\n\nWhy.${extra}\n\n## Decision\n\nWhat.\n\n## Consequences\n\nThen.\n`;

const installed =
  (adrDir = 'docs/adr') =>
  (text) =>
    text
      .replaceAll('<adr-dir>', adrDir)
      .replaceAll('<check>', '`npm run adr:check`')
      .replaceAll('<new>', '`npm run adr:new -- "<decision title>"`')
      .replaceAll('<index>', '`npm run adr:index`');

// What the skill writes on a fresh repository, before the index is filled.
const baseline = () => ({
  'docs/adr/README.md': asset('README.md'),
  'docs/adr/INDEX.md': asset('INDEX.md'),
  'docs/adr/template.md': asset('template.md'),
  [FIRST]: installed()(asset('first-adr.md')),
  'AGENTS.md': `# Agents\n\n${installed()(asset('agent-instructions.md'))}${installed()(asset('agent-instructions-check.md'))}`,
  'README.md': '# Project\n\nSee [the decisions](docs/adr/README.md).\n',
});

// The README of a folder past the first, which links to the first's INDEX.md.
const webReadme = () =>
  asset('README.md').replaceAll('](./INDEX.md)', '](../../../../docs/adr/INDEX.md)');

const roots = [];
after(() =>
  roots.forEach((root) => rmSync(root, { recursive: true, force: true })),
);

function write(root, files) {
  for (const [path, content] of Object.entries(files)) {
    if (content === null) {
      rmSync(join(root, path), { force: true });
      continue;
    }
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
}

const read = (root, path) => readFileSync(join(root, path), 'utf8');

function repository(files = {}, { dirs, fix = true, base = baseline() } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'adr-'));
  roots.push(root);
  write(root, { ...base, ...files });
  const source = asset('adr.sh');
  write(root, {
    'scripts/adr.sh': dirs
      ? source.replace(/^ADR_DIRS=.*$/m, `ADR_DIRS=(${dirs.join(' ')})`)
      : source,
  });
  if (fix) adr(root, ['--fix']);
  return root;
}

function git(root, ...args) {
  return execFileSync(
    'git',
    ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args],
    { encoding: 'utf8' },
  );
}

function commit(root) {
  if (!existsSync(join(root, '.git'))) git(root, 'init', '-q');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'commit', '--allow-empty');
  return git(root, 'rev-parse', 'HEAD').trim();
}

const normalize = (line) => line.replace(/scripts\/adr\.sh/g, '<script>');

function run(root, ...args) {
  return parse(adr(root, args));
}

function parse(result) {
  const lines = result.stderr.split('\n');
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
    violations: lines
      .filter((line) => line.startsWith('  ✗ '))
      .map((line) => normalize(line.slice(4))),
    warnings: lines
      .filter((line) => line.startsWith('  ! '))
      .map((line) => normalize(line.slice(4))),
  };
}

function passes(result) {
  assert.deepEqual(result.violations, [], result.stderr);
  assert.equal(result.status, 0, result.stderr);
}

function fails(result, ...expected) {
  for (const violation of expected) {
    assert.ok(
      result.violations.includes(violation),
      `expected\n  ${violation}\ngot\n  ${result.violations.join('\n  ') || '(nothing)'}`,
    );
  }
  assert.equal(result.status, 1);
}

const POSTGRES = '202610161300-use-postgres';
const REDIS = '202610161400-cache-in-redis';

describe('adr.sh', () => {
  describe('records', () => {
    it('passes the files the skill installs, once the index is generated', () => {
      const root = repository();
      const result = run(root);
      passes(result);
      assert.deepEqual(result.warnings, []);
      assert.match(
        result.stdout,
        /^adr: 1 records in 1 folder\(s\), 7 links, 4 citations$/m,
      );
    });

    it('fails a file not named YYYYMMDDHHMM-<decision-slug>.md, a date that is not one, and a name too long to store', () => {
      const long = `202610161300-${'a'.repeat(128)}.md`;
      const root = repository({
        'docs/adr/0001-use-postgres.md': record('Use Postgres'),
        'docs/adr/202613011200-use-redis.md': record('Use Redis'),
        'docs/adr/202610161200-Use-Kafka.md': record('Use Kafka'),
        [`docs/adr/${long}`]: record('Use A'),
      });
      fails(
        run(root),
        'docs/adr/0001-use-postgres.md: a record is named YYYYMMDDHHMM-<decision-slug>.md',
        'docs/adr/202613011200-use-redis.md: a record is named YYYYMMDDHHMM-<decision-slug>.md',
        'docs/adr/202610161200-Use-Kafka.md: a record is named YYYYMMDDHHMM-<decision-slug>.md',
        `docs/adr/${long}: the file name has 144 characters, over the 143 an encrypted home folder holds`,
      );
    });

    it('fails a record without a heading, with the template placeholder left in it, or missing a section', () => {
      const root = repository({
        'docs/adr/202610161300-use-postgres.md': record('Use Postgres').replace(
          '# Use Postgres\n',
          'Use Postgres\n',
        ),
        'docs/adr/202610161301-use-redis.md': record('{{Decision title}}'),
        'docs/adr/202610161302-use-kafka.md': record('Use Kafka').replace(
          '## Consequences',
          '## Outcome',
        ),
      });
      fails(
        run(root),
        'docs/adr/202610161300-use-postgres.md: has no "# <decision title>" heading',
        "docs/adr/202610161301-use-redis.md: the heading is still the template's placeholder",
        'docs/adr/202610161302-use-kafka.md: has no "## Consequences" section',
      );
    });

    it('fails a record with no frontmatter, and one that also keeps a Status section', () => {
      const root = repository({
        'docs/adr/202610161300-use-postgres.md': legacy('Use Postgres'),
        'docs/adr/202610161301-use-redis.md': record('Use Redis').replace(
          '## Context',
          '## Status\n\nAccepted\n\n## Context',
        ),
        'docs/adr/202610161302-use-kafka.md': record('Use Kafka').replace(
          /^---\nstatus: accepted\n---\n\n/,
          '',
        ),
      });
      fails(
        run(root),
        'docs/adr/202610161300-use-postgres.md: has no frontmatter; a record opens with its status between "---" lines (run <script> --migrate)',
        'docs/adr/202610161301-use-redis.md: has a "## Status" section; the status lives in the frontmatter',
        'docs/adr/202610161302-use-kafka.md: has no frontmatter; a record opens with its status between "---" lines',
      );
    });

    it('fails frontmatter it cannot read, an unknown key, a relation that is not a list, and a status outside the list', () => {
      const root = repository({
        'docs/adr/202610161300-use-postgres.md': record('Use Postgres').replace(
          'status: accepted\n',
          'status: accepted\nThis is prose.\n',
        ),
        'docs/adr/202610161301-use-redis.md': record('Use Redis').replace(
          '---\n\n# Use Redis',
          '\n# Use Redis',
        ),
        'docs/adr/202610161302-use-kafka.md': record('Use Kafka').replace(
          'status: accepted\n',
          'status: accepted\nowner: platform\nextended_by: 202610161303-use-nats\n',
        ),
        'docs/adr/202610161303-use-nats.md': record('Use NATS', {
          status: 'Accepted',
        }),
        'docs/adr/202610161304-use-mqtt.md': record('Use MQTT', {
          status: '',
        }),
      });
      fails(
        run(root),
        'docs/adr/202610161300-use-postgres.md: the frontmatter has an unreadable line "This is prose."',
        'docs/adr/202610161301-use-redis.md: the frontmatter is not closed by a "---" line',
        'docs/adr/202610161302-use-kafka.md: unknown frontmatter key "owner" (allowed: status, superseded_by, partially_superseded_by, revised_by, extended_by)',
        'docs/adr/202610161302-use-kafka.md: extended_by is a list; write it as [202610161303-use-nats]',
        'docs/adr/202610161303-use-nats.md: status "Accepted" is not one of proposed, accepted, rejected, deprecated, superseded',
        'docs/adr/202610161304-use-mqtt.md: status "" is not one of proposed, accepted, rejected, deprecated, superseded',
      );
    });

    it('fails a status that disagrees with superseded_by', () => {
      const root = repository({
        'docs/adr/202610161300-use-postgres.md': record('Use Postgres', {
          status: 'superseded',
        }),
        'docs/adr/202610161301-use-redis.md': record('Use Redis', {
          relations: { superseded_by: ['202610161302-use-kafka'] },
          notes: [note('Superseded', 'Use Kafka', '202610161302-use-kafka')],
        }),
        'docs/adr/202610161302-use-kafka.md': record('Use Kafka'),
      });
      fails(
        run(root),
        'docs/adr/202610161300-use-postgres.md: status superseded names no superseded_by',
        'docs/adr/202610161301-use-redis.md: superseded_by is set, so the status is superseded, not accepted',
      );
    });

    it('fails a relation to a record that is missing, itself, older, or not in effect', () => {
      const root = repository({
        'docs/adr/202610161300-use-postgres.md': record('Use Postgres', {
          relations: { extended_by: ['202610161900-use-x'] },
          notes: [note('Extended', 'Use X', '202610161900-use-x')],
        }),
        'docs/adr/202610161301-use-redis.md': record('Use Redis', {
          relations: { revised_by: ['202610161301-use-redis'] },
          notes: [note('Revised', 'Use Redis', '202610161301-use-redis')],
        }),
        'docs/adr/202610161302-use-kafka.md': record('Use Kafka', {
          status: 'superseded',
          relations: { superseded_by: [POSTGRES] },
          notes: [note('Superseded', 'Use Postgres', POSTGRES)],
        }),
        'docs/adr/202610161303-use-mysql.md': record('Use MySQL', {
          relations: { partially_superseded_by: ['202610161304-use-sqlite'] },
          notes: [
            note('Partly superseded', 'Use SQLite', '202610161304-use-sqlite'),
          ],
        }),
        'docs/adr/202610161304-use-sqlite.md': record('Use SQLite', {
          status: 'proposed',
        }),
      });
      const result = run(root);
      fails(
        result,
        'docs/adr/202610161300-use-postgres.md: extended_by names 202610161900-use-x, which is not a record',
        'docs/adr/202610161301-use-redis.md: revised_by names the record itself',
        'docs/adr/202610161302-use-kafka.md: superseded_by names 202610161300-use-postgres, which is older',
        'docs/adr/202610161303-use-mysql.md: partially_superseded_by names 202610161304-use-sqlite, which is proposed; only a decision in effect changes another',
      );
    });

    it('fails a relation with no note under the title, and a note with no relation', () => {
      const root = repository({
        [`docs/adr/${POSTGRES}.md`]: record('Use Postgres', {
          relations: { extended_by: [REDIS] },
        }),
        [`docs/adr/${REDIS}.md`]: record('Cache in Redis', {
          notes: [
            note('Revised', 'Use Kafka', '202610161500-use-kafka'),
            '> Superseded by the next one.',
            '> Context note: this one stands.',
          ],
        }),
        'docs/adr/202610161500-use-kafka.md': record('Use Kafka'),
      });
      fails(
        run(root),
        `docs/adr/${POSTGRES}.md: extended_by ${REDIS} has no "> ..." note under the title naming it`,
        `docs/adr/${REDIS}.md: the note says "Revised by 202610161500-use-kafka" but the frontmatter has no revised_by: [202610161500-use-kafka]`,
        `docs/adr/${REDIS}.md: the note "Superseded by" names no record on its line`,
      );
    });

    it('fails two records that share a timestamp, since it is their ID', () => {
      const root = repository({
        'docs/adr/202610161300-use-postgres.md': record('Use Postgres'),
        'docs/adr/202610161300-use-redis.md': record('Use Redis'),
      });
      fails(
        run(root),
        'docs/adr/202610161300-use-redis.md: its ID ADR-202610161300 is already taken by docs/adr/202610161300-use-postgres.md; give one of them another timestamp',
      );
    });

    it('accepts a relation that names a record by its ID', () => {
      const root = repository({
        'docs/adr/202610161300-use-mysql.md': record('Use MySQL', {
          status: 'superseded',
          relations: { superseded_by: ['ADR-202610161400'] },
          notes: [note('Superseded', 'Use Postgres', '202610161400-use-postgres')],
        }),
        'docs/adr/202610161400-use-postgres.md': record('Use Postgres', {
          relations: { extended_by: ['ADR-202610161500'] },
          notes: [note('Extended', 'Use pgvector', '202610161500-use-pgvector')],
        }),
        'docs/adr/202610161500-use-pgvector.md': record('Use pgvector'),
        'docs/adr/202610161600-use-redis.md': record('Use Redis', {
          relations: { revised_by: ['ADR-202610169999'] },
        }),
      });
      fails(run(root), 'docs/adr/202610161600-use-redis.md: revised_by names ADR-202610169999, which is not a record');
      assert.match(
        read(root, 'docs/adr/INDEX.md'),
        /^\| ADR-202610161400 \| \[Use Postgres\]\(\.\/202610161400-use-postgres\.md\) \| Accepted; extended by \[Use pgvector\]\(\.\/202610161500-use-pgvector\.md\); supersedes \[Use MySQL\]\(\.\/202610161300-use-mysql\.md\) \|$/m,
      );
    });

    it('fails two records with the same name in different folders', () => {
      const root = repository(
        {
          'apps/web/docs/adr/README.md': webReadme(),
          [`apps/web/docs/adr/${POSTGRES}.md`]: record('Use Postgres'),
          [`docs/adr/${POSTGRES}.md`]: record('Use Postgres'),
        },
        { dirs: ['docs/adr', 'apps/web/docs/adr'] },
      );
      fails(
        run(root),
        `apps/web/docs/adr/${POSTGRES}.md: ${POSTGRES} is already a record, in docs/adr/${POSTGRES}.md`,
      );
    });
  });

  describe('folders', () => {
    it('fails a folder that is missing, and one with no records rather than passing on nothing', () => {
      const root = repository(
        { 'apps/web/docs/adr/README.md': webReadme() },
        { dirs: ['docs/adr', 'apps/web/docs/adr', 'apps/api/docs/adr'] },
      );
      fails(
        run(root),
        'apps/web/docs/adr: holds no records; the check would pass on nothing',
        'apps/api/docs/adr: is in ADR_DIRS but does not exist',
      );
    });

    it('fails a folder of records the check does not read', () => {
      const root = repository({
        'packages/api/docs/decisions/202610161300-use-postgres.md':
          record('Use Postgres'),
      });
      fails(
        run(root),
        'packages/api/docs/decisions: holds records the check does not read; add it to ADR_DIRS in <script>',
      );
    });

    it('reads every folder in ADR_DIRS, and fails an INDEX.md outside the first', () => {
      const root = repository(
        {
          'apps/web/docs/adr/README.md': webReadme(),
          'apps/web/docs/adr/202610161300-use-react.md': record('Use React'),
        },
        { dirs: ['docs/adr', 'apps/web/docs/adr'] },
      );
      const result = run(root);
      passes(result);
      assert.match(result.stdout, /^adr: 2 records in 2 folder\(s\)/m);

      write(root, { 'apps/web/docs/adr/INDEX.md': asset('INDEX.md') });
      fails(
        run(root),
        'apps/web/docs/adr/INDEX.md: the decisions in effect from every folder are listed in docs/adr/INDEX.md; delete this one',
      );
    });
  });

  describe('index', () => {
    it('generates the index between its markers from the files, oldest first, and leaves the rest of the README alone', () => {
      const root = repository({
        'docs/adr/202610151200-use-postgres.md': record('Use Postgres | 16', {
          status: 'proposed',
        }),
      });
      const readme = read(root, 'docs/adr/README.md');
      const [before, after] = asset('README.md').split(
        '| ID | Decision | Status |\n| --- | --- | --- |\n',
      );
      assert.equal(
        readme,
        `${before}| ID | Decision | Status |\n| --- | --- | --- |\n| ADR-202610151200 | [Use Postgres \\| 16](./202610151200-use-postgres.md) | Proposed |\n| ADR-202610161200 | [Record architecture decisions with ADRs](./202610161200-record-architecture-decisions-with-adrs.md) | Accepted |\n${after}`,
      );
    });

    it('is idempotent', () => {
      const root = repository();
      const readme = read(root, 'docs/adr/README.md');
      const index = read(root, 'docs/adr/INDEX.md');
      adr(root, ['--fix']);
      assert.equal(read(root, 'docs/adr/README.md'), readme);
      assert.equal(read(root, 'docs/adr/INDEX.md'), index);
    });

    it('accepts a hand-aligned table that says the same thing', () => {
      const root = repository();
      write(root, {
        'docs/adr/README.md': read(root, 'docs/adr/README.md').replace(
          '| ID | Decision | Status |\n| --- | --- | --- |\n| ADR-202610161200 | [Record architecture decisions with ADRs](./202610161200-record-architecture-decisions-with-adrs.md) | Accepted |',
          '| Date       | Decision                                                                                             | Status   |\n|:-----------|:-----------------------------------------------------------------------------------------------------|:---------|\n|  ADR-202610161200  |   [Record architecture decisions with ADRs](./202610161200-record-architecture-decisions-with-adrs.md)   |  Accepted  |',
        ),
      });
      passes(run(root));
    });

    it('writes every relation both ways in the Status column, and lists only the records that stand in INDEX.md', () => {
      const root = repository({
        'docs/adr/202610161300-use-mysql.md': record('Use MySQL', {
          status: 'superseded',
          relations: { superseded_by: ['202610161400-use-postgres'] },
          notes: [
            note('Superseded', 'Use Postgres', '202610161400-use-postgres'),
          ],
        }),
        'docs/adr/202610161310-use-memcached.md': record('Use Memcached', {
          status: 'deprecated',
        }),
        'docs/adr/202610161320-use-mongodb.md': record('Use MongoDB', {
          status: 'rejected',
        }),
        'docs/adr/202610161330-split-the-api.md': record('Split the API', {
          relations: {
            extended_by: ['202610161400-use-postgres'],
            revised_by: ['202610161500-use-redis'],
            partially_superseded_by: ['202610161500-use-redis'],
          },
          notes: [
            note('Partly superseded', 'Use Redis', '202610161500-use-redis'),
            note('Revised', 'Use Redis', '202610161500-use-redis'),
            note('Extended', 'Use Postgres', '202610161400-use-postgres'),
          ],
        }),
        'docs/adr/202610161400-use-postgres.md': record('Use Postgres'),
        'docs/adr/202610161500-use-redis.md': record('Use Redis'),
        'docs/adr/202610161600-use-nats.md': record('Use NATS', {
          status: 'proposed',
        }),
      });
      passes(run(root));
      const link = (title, stem) => `[${title}](./${stem}.md)`;
      const split = link('Split the API', '202610161330-split-the-api');
      const postgres = link('Use Postgres', '202610161400-use-postgres');
      const redis = link('Use Redis', '202610161500-use-redis');
      const rows = {
        first:
          '| ADR-202610161200 | [Record architecture decisions with ADRs](./202610161200-record-architecture-decisions-with-adrs.md) | Accepted |',
        mysql: `| ADR-202610161300 | [Use MySQL](./202610161300-use-mysql.md) | Superseded by ${postgres} |`,
        memcached:
          '| ADR-202610161310 | [Use Memcached](./202610161310-use-memcached.md) | Deprecated |',
        mongodb:
          '| ADR-202610161320 | [Use MongoDB](./202610161320-use-mongodb.md) | Rejected |',
        split: `| ADR-202610161330 | ${split} | Accepted; partly superseded by ${redis}; revised by ${redis}; extended by ${postgres} |`,
        postgres: `| ADR-202610161400 | ${postgres} | Accepted; supersedes [Use MySQL](./202610161300-use-mysql.md); extends ${split} |`,
        redis: `| ADR-202610161500 | ${redis} | Accepted; partly supersedes ${split}; revises ${split} |`,
        nats: '| ADR-202610161600 | [Use NATS](./202610161600-use-nats.md) | Proposed |',
      };
      const readme = read(root, 'docs/adr/README.md');
      assert.ok(readme.includes(Object.values(rows).join('\n')), readme);
      const index = read(root, 'docs/adr/INDEX.md');
      assert.equal(
        index,
        `${asset('INDEX.md')}${[rows.first, rows.mongodb, rows.split, rows.postgres, rows.redis, rows.nats].join('\n')}\n`,
      );
    });

    it('lists the decisions in effect from every folder in the first one, a section each', () => {
      const root = repository(
        {
          'apps/web/docs/adr/README.md': webReadme(),
          'apps/web/docs/adr/202610161300-use-react.md': record('Use React', {
            relations: { extended_by: ['202610161400-use-vite'] },
            notes: [
              '> Extended by [Use Vite](../../../../docs/adr/202610161400-use-vite.md) on 2026-10-17: the build.',
            ],
          }),
          'docs/adr/202610161400-use-vite.md': record('Use Vite'),
        },
        { dirs: ['docs/adr', 'apps/web/docs/adr'] },
      );
      passes(run(root));
      const index = read(root, 'docs/adr/INDEX.md');
      assert.ok(
        index.includes(
          "Each folder's README.md lists every record it holds.\n\n## [`docs/adr/`](./README.md)\n\n| ID | Decision | Status |\n| --- | --- | --- |\n| ADR-202610161200 | [Record architecture decisions with ADRs](./202610161200-record-architecture-decisions-with-adrs.md) | Accepted |\n| ADR-202610161400 | [Use Vite](./202610161400-use-vite.md) | Accepted; extends [Use React](../../apps/web/docs/adr/202610161300-use-react.md) |\n\n## [`apps/web/docs/adr/`](../../apps/web/docs/adr/README.md)\n\n| ID | Decision | Status |\n| --- | --- | --- |\n| ADR-202610161300 | [Use React](../../apps/web/docs/adr/202610161300-use-react.md) | Accepted; extended by [Use Vite](./202610161400-use-vite.md) |\n",
        ),
        index,
      );
      assert.ok(
        read(root, 'apps/web/docs/adr/README.md').includes(
          '| ADR-202610161300 | [Use React](./202610161300-use-react.md) | Accepted; extended by [Use Vite](../../../../docs/adr/202610161400-use-vite.md) |',
        ),
      );
    });

    it('fails a stale row, a missing row, a row for no record, and rows out of order', () => {
      const root = repository({
        'docs/adr/202610161300-use-postgres.md': record('Use Postgres'),
        'docs/adr/202610161400-use-redis.md': record('Use Redis'),
      });
      write(root, {
        'docs/adr/README.md': read(root, 'docs/adr/README.md')
          .replace(
            '[Use Postgres](./202610161300-use-postgres.md) | Accepted',
            '[Use Postgres](./202610161300-use-postgres.md) | Proposed',
          )
          .replace(
            /^\| ADR-202610161400 \| \[Use Redis\].*\n/m,
            '| ADR-202610161350 | [Use Kafka](./202610161350-use-kafka.md) | Accepted |\n',
          ),
      });
      fails(
        run(root),
        'docs/adr/README.md: the index row for 202610161300-use-postgres.md reads "ADR-202610161300 | [Use Postgres](./202610161300-use-postgres.md) | Proposed", the records say "ADR-202610161300 | [Use Postgres](./202610161300-use-postgres.md) | Accepted"; run <script> --fix',
        'docs/adr/README.md: the index has no row for 202610161400-use-redis.md; run <script> --fix',
        'docs/adr/README.md: the index lists 202610161350-use-kafka.md, which is not a record; run <script> --fix',
      );

      adr(root, ['--fix']);
      const rows = read(root, 'docs/adr/README.md').split('\n');
      const at = rows.findIndex(
        (line) => line.startsWith('| ADR-2026') && line.includes('use-postgres'),
      );
      [rows[at], rows[at + 1]] = [rows[at + 1], rows[at]];
      write(root, { 'docs/adr/README.md': rows.join('\n') });
      fails(
        run(root),
        'docs/adr/README.md: the index rows are out of order, oldest first; run <script> --fix',
      );
    });

    it('fails a README with no generated index, and adds one in place of an older index table, under the Index heading, or at the end', () => {
      const root = repository(
        {
          'docs/adr/README.md':
            '# Decisions\n\n## Index\n\nEvery record.\n\n| Date | Decision | Status |\n| --- | --- | --- |\n| 2026 | old | row |\n\n## Elsewhere\n\nMore.\n',
        },
        { fix: false },
      );
      fails(
        run(root),
        'docs/adr/README.md: has no generated index between "<!-- BEGIN GENERATED" and "<!-- END GENERATED" lines; run <script> --fix',
      );
      const region =
        '<!-- BEGIN GENERATED by <script> --fix: do not edit; change the records, then run it -->\n\n| ID | Decision | Status |\n| --- | --- | --- |\n| ADR-202610161200 | [Record architecture decisions with ADRs](./202610161200-record-architecture-decisions-with-adrs.md) | Accepted |\n\n<!-- END GENERATED by <script> -->\n';
      adr(root, ['--fix']);
      assert.equal(
        normalize(read(root, 'docs/adr/README.md')),
        `# Decisions\n\n## Index\n\nEvery record.\n\n${region}\n## Elsewhere\n\nMore.\n`,
      );

      write(root, {
        'docs/adr/README.md': '# Decisions\n\n## Index\n\nEvery record.\n\n',
      });
      adr(root, ['--fix']);
      assert.equal(
        normalize(read(root, 'docs/adr/README.md')),
        `# Decisions\n\n## Index\n\nEvery record.\n\n${region}`,
      );

      write(root, { 'docs/adr/README.md': '# Decisions\n\nEvery record.\n\n' });
      adr(root, ['--fix']);
      assert.equal(
        normalize(read(root, 'docs/adr/README.md')),
        `# Decisions\n\nEvery record.\n\n## Index\n\n${region}`,
      );
      passes(run(root));
    });

    it('fails an INDEX.md that lists a record that no longer stands, misses one that does, or whose text was edited', () => {
      const root = repository({
        'docs/adr/202610161300-use-mysql.md': record('Use MySQL', {
          status: 'superseded',
          relations: { superseded_by: ['202610161400-use-postgres'] },
          notes: [
            note('Superseded', 'Use Postgres', '202610161400-use-postgres'),
          ],
        }),
        'docs/adr/202610161320-use-memcached.md': record('Use Memcached', {
          status: 'deprecated',
        }),
        'docs/adr/202610161400-use-postgres.md': record('Use Postgres'),
      });
      write(root, {
        'docs/adr/INDEX.md': read(root, 'docs/adr/INDEX.md')
          .replace('# Decisions in effect', '# What holds')
          .replace(
            /^\| ADR-202610161400 \| \[Use Postgres\].*\n/m,
            '| ADR-202610161300 | [Use MySQL](./202610161300-use-mysql.md) | Superseded |\n' +
              '| ADR-202610161320 | [Use Memcached](./202610161320-use-memcached.md) | Deprecated |\n',
          ),
      });
      fails(
        run(root),
        'docs/adr/INDEX.md: the text around the tables is not what the check generates; run <script> --fix',
        'docs/adr/INDEX.md: the index lists 202610161300-use-mysql.md, which is superseded; it lists only records that still stand; run <script> --fix',
        'docs/adr/INDEX.md: the index lists 202610161320-use-memcached.md, which is deprecated; it lists only records that still stand; run <script> --fix',
        'docs/adr/INDEX.md: the index has no row for 202610161400-use-postgres.md; run <script> --fix',
      );
      adr(root, ['--fix']);
      passes(run(root));
    });

    it('fails a missing INDEX.md, and writes one', () => {
      const root = repository({ 'docs/adr/INDEX.md': null }, { fix: false });
      fails(
        run(root),
        'docs/adr/INDEX.md: is missing; it lists the decisions in effect; run <script> --fix',
      );
      adr(root, ['--fix']);
      assert.equal(
        normalize(read(root, 'docs/adr/INDEX.md')),
        asset('INDEX.md').replace(
          /^<!-- .* -->$/m,
          '<!-- Generated by <script>: do not edit; change the records, then run <script> --fix -->',
        ) +
          '| ADR-202610161200 | [Record architecture decisions with ADRs](./202610161200-record-architecture-decisions-with-adrs.md) | Accepted |\n',
      );
      passes(run(root));
    });

    it('fails a missing README', () => {
      const root = repository({
        'docs/adr/README.md': null,
        'README.md': '# Project\n',
        'docs/adr/INDEX.md': asset('INDEX.md').replace(
          '[README.md](./README.md)',
          'README.md',
        ),
      });
      fails(
        run(root),
        'docs/adr/README.md: is missing; it holds the index of every record',
      );
    });
  });

  describe('links', () => {
    it('fails a relative link that does not resolve, in every file agents read', () => {
      const root = repository({
        'AGENTS.md': '# Agents\n\nRead [the guide](docs/guide.md).\n',
        'apps/web/CLAUDE.md': '# Web\n\nSee [testing](./docs/testing.md#mocks).\n',
        '.claude/skills/deploy/SKILL.md':
          '# Deploy\n\n[Runbook](../../../docs/runbook.md)\n',
        '.github/copilot-instructions.md': 'Read [this](../docs/missing.md).\n',
        'CONTRIBUTING.md': '[style]: docs/style.md\n',
        [FIRST]: installed()(asset('first-adr.md')).replace(
          '## Consequences',
          'See [the old way](./202601010000-nope.md).\n\n## Consequences',
        ),
      });
      fails(
        run(root),
        'AGENTS.md: links to docs/guide.md, which does not exist',
        'apps/web/CLAUDE.md: links to ./docs/testing.md#mocks, which does not exist',
        '.claude/skills/deploy/SKILL.md: links to ../../../docs/runbook.md, which does not exist',
        '.github/copilot-instructions.md: links to ../docs/missing.md, which does not exist',
        'CONTRIBUTING.md: links to docs/style.md, which does not exist',
        `${FIRST}: links to ./202601010000-nope.md, which does not exist`,
      );
    });

    it('passes links that resolve, from the root too, and ignores URLs, anchors, footnotes, comments and code', () => {
      const root = repository({
        'docs/guide.md': '# Guide\n',
        'AGENTS.md': [
          '# Agents',
          '',
          'Read [the guide](docs/guide.md#top), [the index](/docs/adr/README.md) and [the folder](docs/adr/).',
          'Also [the site](https://example.com/missing.md), [mail](mailto:a@b.c), [here](#agents) and [spaced](<docs/guide.md>).',
          '[^1]: a footnote, not a link',
          '<!-- [old](docs/old.md) -->',
          '<!--',
          '[older](docs/older.md)',
          '-->',
          'Write `[title](./file.md)` for a link.',
          '```md',
          '[example](./example.md)',
          '```',
          '',
        ].join('\n'),
      });
      const result = run(root);
      passes(result);
      assert.match(result.stdout, /, 11 links,/);
    });

    it('does not read links in files agents are not pointed at', () => {
      const root = repository({ 'docs/notes.md': '[gone](./gone.md)\n' });
      passes(run(root));
    });
  });

  describe('citations', () => {
    const superseded = {
      'docs/adr/202610161300-use-postgres.md': record('Use Postgres', {
        status: 'superseded',
        relations: { superseded_by: ['202610161400-use-cockroachdb'] },
        notes: [
          note('Superseded', 'Use CockroachDB', '202610161400-use-cockroachdb'),
        ],
      }),
      'docs/adr/202610161400-use-cockroachdb.md': record('Use CockroachDB', {
        context: 'Replaces 202610161300-use-postgres.',
      }),
      'docs/adr/202610161500-use-memcached.md': record('Use Memcached', {
        status: 'deprecated',
      }),
    };

    it('passes a citation of a record that stands, in code or docs', () => {
      const root = repository({
        ...superseded,
        'src/db.ts':
          '// Kept on CockroachDB: docs/adr/202610161400-use-cockroachdb.md\nexport const db = 1;\n',
        'docs/ops.md': 'We run `202610161400-use-cockroachdb`.\n',
      });
      const result = run(root);
      passes(result);
      assert.deepEqual(result.warnings, []);
    });

    it('fails a citation that names no record, and one by number', () => {
      const root = repository({
        'src/db.rb': '# see 202610161300-use-postgresql\nDB = 1\n',
        'lib/cache.go': 'package cache\n\n// ADR-3 says so, and so does ADR 0012.\n',
        'docs/ops.md': 'Per ADR#7.\n',
      });
      fails(
        run(root),
        'src/db.rb:1: cites 202610161300-use-postgresql, which is not a record',
        "lib/cache.go:3: cites ADR-3, but records are named by timestamp, not number; cite the record's ID, ADR-YYYYMMDDHHMM",
        "lib/cache.go:3: cites ADR 0012, but records are named by timestamp, not number; cite the record's ID, ADR-YYYYMMDDHHMM",
        "docs/ops.md:1: cites ADR#7, but records are named by timestamp, not number; cite the record's ID, ADR-YYYYMMDDHHMM",
      );
    });

    it('fails a citation of a superseded or deprecated record in code, and warns on one in docs', () => {
      const root = repository({
        ...superseded,
        'src/db.py': 'import os\n# 202610161300-use-postgres\n',
        '.github/workflows/ci.yml': '# 202610161500-use-memcached.md\n',
        'docs/ops.md': 'Was 202610161300-use-postgres.\n',
      });
      const result = run(root);
      fails(
        result,
        'src/db.py:2: cites 202610161300-use-postgres, which is superseded by ADR-202610161400; cite the record that stands, or drop the reference',
        '.github/workflows/ci.yml:1: cites 202610161500-use-memcached, which is deprecated; drop the reference, or cite what replaced it',
      );
      assert.deepEqual(result.warnings, [
        'docs/ops.md:1: cites 202610161300-use-postgres, which is superseded by ADR-202610161400; cite the record that stands, or drop the reference',
      ]);
    });

    it('reads ADR-YYYYMMDDHHMM as a citation of the record with that timestamp', () => {
      const root = repository({
        ...superseded,
        'src/db.ts': '// Kept on CockroachDB (ADR-202610161400).\nexport const db = 1;\n',
        'src/cache.ts': '// ADR-202610161500, and ADR-202610169999 too.\n',
        'src/old.py': '# ADR 202610161300\n',
        'docs/ops.md': 'Was ADR-202610161300; see ADR-202610161400-use-cockroachdb.\n',
        'docs/dates.md': 'ADR 20261016 and ADR-2026101613001 are not IDs.\n',
      });
      const result = run(root);
      fails(
        result,
        'src/cache.ts:1: cites ADR-202610161500, which is deprecated; drop the reference, or cite what replaced it',
        'src/cache.ts:1: cites ADR-202610169999, which is not a record',
        'src/old.py:1: cites ADR 202610161300, which is superseded by ADR-202610161400; cite the record that stands, or drop the reference',
      );
      assert.deepEqual(result.warnings, [
        'docs/ops.md:1: cites ADR-202610161300, which is superseded by ADR-202610161400; cite the record that stands, or drop the reference',
      ]);
    });

    it('ignores names inside longer tokens', () => {
      const root = repository({
        'db/migrate/20261016120000_create_users.rb': 'class CreateUsers; end\n',
        'src/ids.ts':
          'const a = "x202610161300-use-thing";\nconst b = "202610161300-use-thing_v2";\nconst c = "NOTADR-3";\n',
      });
      passes(run(root));
    });

    it('skips dependencies and lockfiles', () => {
      const root = repository({
        'node_modules/pkg/index.js': '// 202610161300-use-nothing\n',
        'vendor/lib/a.rb': '# ADR-1\n',
        'yarn.lock': 'ADR-1\n',
      });
      passes(run(root));
    });

    it('skips files git ignores', () => {
      const root = repository({
        '.gitignore': 'tmp/\n',
        'tmp/notes.txt': 'ADR-1\n',
      });
      commit(root);
      write(root, { 'scratch.txt': 'ADR-2\n' });
      fails(
        run(root),
        "scratch.txt:1: cites ADR-2, but records are named by timestamp, not number; cite the record's ID, ADR-YYYYMMDDHHMM",
      );
      assert.ok(
        !run(root).violations.some((violation) => violation.startsWith('tmp/')),
      );
    });
  });

  describe('description', () => {
    const files = {
      'docs/adr/202610161300-use-postgres.md': record('Use Postgres', {
        status: 'superseded',
        relations: { superseded_by: ['202610161400-use-cockroachdb'] },
        notes: [
          note('Superseded', 'Use CockroachDB', '202610161400-use-cockroachdb'),
        ],
      }),
      'docs/adr/202610161400-use-cockroachdb.md': record('Use CockroachDB'),
    };

    it('fails a citation in the description that names no record, or a number, and skips comments and code', () => {
      const root = repository(files);
      const body = [
        'Implements 202610161400-use-cockroachdb.',
        'Follows 202610169999-use-nothing.',
        'Also ADR-12.',
        'Needs 202610168888-use-later from #41.',
        '<!-- 202610167777-use-template -->',
        '```',
        '202610166666-use-example',
        '```',
      ].join('\n');
      const result = parse(adr(root, [], environment({ PR_BODY: body })));
      fails(
        result,
        'the description cites 202610169999-use-nothing, which is not a record',
        "the description cites ADR-12, but records are named by timestamp, not number; cite the record's ID, ADR-YYYYMMDDHHMM",
      );
      assert.equal(result.violations.length, 2, result.stderr);
      assert.deepEqual(result.warnings, [
        'the description cites 202610168888-use-later, which is not a record here; the line names another pull request, which may hold it',
      ]);
      assert.match(result.stdout, /^adr: the description cites 3 record\(s\)$/m);
    });

    it('reads IDs in the description the same way', () => {
      const root = repository(files);
      const warned = parse(adr(root, [], environment({ PR_BODY: 'Moves off ADR-202610161300.\nNot ADR-202610169999.' })));
      fails(warned, 'the description cites ADR-202610169999, which is not a record');
      assert.deepEqual(warned.warnings, [
        'the description cites ADR-202610161300, which is superseded by ADR-202610161400; cite the record that stands',
      ]);
      const quiet = parse(adr(root, [], environment({ PR_BODY: 'Moves off ADR-202610161300 to ADR-202610161400.' })));
      passes(quiet);
      assert.deepEqual(quiet.warnings, []);
    });

    it('warns on a superseded record, unless the description also cites the one that replaced it', () => {
      const root = repository(files);
      const body = join(mkdtempSync(join(tmpdir(), 'adr-body-')), 'body.md');
      roots.push(dirname(body));
      writeFileSync(body, 'Moves off 202610161300-use-postgres.\n');
      const alone = run(root, '--body-file', body);
      passes(alone);
      assert.deepEqual(alone.warnings, [
        'the description cites 202610161300-use-postgres, which is superseded by ADR-202610161400; cite the record that stands',
      ]);
      writeFileSync(
        body,
        'Moves off 202610161300-use-postgres, to 202610161400-use-cockroachdb.\n',
      );
      assert.deepEqual(run(root, '--body-file', body).warnings, []);
    });

    it('says when a pull request run has no description to check', () => {
      const root = repository();
      const base = commit(root);
      assert.match(
        run(root, '--base', base).stdout,
        /^adr: no description given \(PR_BODY or --body-file\), so its citations were not checked$/m,
      );
    });
  });

  describe('dead paths', () => {
    const files = {
      'src/db.ts': 'export const db = 1;\n',
      'docs/adr/202610161300-use-postgres.md': record('Use Postgres', {
        decision: 'Keep the pool in `src/db.ts` and the seeds in `src/seeds.ts:4`.',
      }),
      'docs/adr/202610161310-use-redis.md': record('Use Redis', {
        decision:
          'Cache in `src/cache.ts`, configured by `config/<env>.yml` and `npm run cache`.',
      }),
    };

    it('warns on a path an accepted record names that no longer exists', () => {
      const root = repository(files);
      const result = run(root);
      passes(result);
      assert.deepEqual(result.warnings.sort(), [
        'docs/adr/202610161300-use-postgres.md:13: 202610161300-use-postgres names `src/seeds.ts:4`, which does not exist; a merged record is not edited, so the fix is a record that revises it (revised_by)',
        'docs/adr/202610161310-use-redis.md:13: 202610161310-use-redis names `src/cache.ts`, which does not exist; a merged record is not edited, so the fix is a record that revises it (revised_by)',
      ]);
    });

    it('stays quiet once a record that revises it names the path', () => {
      const root = repository({
        ...files,
        'docs/adr/202610161300-use-postgres.md': record('Use Postgres', {
          decision: 'Keep the seeds in `src/seeds.ts`.',
          relations: { revised_by: ['202610161400-seed-from-fixtures'] },
          notes: [
            note('Revised', 'Seed from fixtures', '202610161400-seed-from-fixtures'),
          ],
        }),
        'docs/adr/202610161400-seed-from-fixtures.md': record(
          'Seed from fixtures',
          { context: 'The seeds left `src/seeds.ts` for fixtures.' },
        ),
      });
      assert.ok(
        !run(root).warnings.some((warning) => warning.includes('seeds')),
      );
    });

    it('with --base, shows only the paths in a record the branch changes, or that the branch removed', () => {
      const root = repository(files);
      const base = commit(root);
      write(root, { 'src/db.ts': null });
      const result = run(root, '--base', base);
      passes(result);
      assert.deepEqual(result.warnings, [
        'docs/adr/202610161300-use-postgres.md:13: 202610161300-use-postgres names `src/db.ts`, which does not exist; a merged record is not edited, so the fix is a record that revises it (revised_by)',
      ]);
      assert.match(
        result.stdout,
        /^adr: showing 1 of 3 dead path\(s\) in records: those in a record the branch changes, or that it removed; run without --base for all$/m,
      );
    });
  });

  describe('new', () => {
    it('creates a record from the template, named by timestamp and slug, and indexes it', () => {
      const root = repository();
      const result = adr(root, ['new', "Don't", 'use', 'Café ORM']);
      assert.equal(result.status, 0, result.stderr);
      const file = readdirSync(join(root, 'docs/adr')).find((name) =>
        name.endsWith('-dont-use-cafe-orm.md'),
      );
      assert.match(file, /^\d{12}-dont-use-cafe-orm\.md$/);
      assert.equal(
        read(root, `docs/adr/${file}`),
        asset('template.md').replace('# {{Decision title}}', "# Don't use Café ORM"),
      );
      assert.match(result.stdout, new RegExp(`created ADR-${file.slice(0, 12)} at docs/adr/${file}`));
      assert.ok(
        read(root, 'docs/adr/README.md').includes(
          `| [Don't use Café ORM](./${file}) | Proposed |`,
        ),
      );
      passes(run(root));
    });

    it('cuts a long title at a word so the file name fits', () => {
      const root = repository();
      const title = Array.from({ length: 40 }, (_, i) => `word${i}`).join(' ');
      assert.equal(adr(root, ['new', title]).status, 0);
      const file = readdirSync(join(root, 'docs/adr')).find((name) =>
        name.includes('-word0-'),
      );
      assert.ok(file.length <= 143, file);
      assert.match(file, /-word\d+\.md$/);
      passes(run(root));
    });

    it('prints usage without a title, and refuses a title with nothing to slug', () => {
      const root = repository();
      const usage = adr(root, ['new']);
      assert.equal(usage.status, 0);
      assert.match(usage.stdout, /^usage: /);
      const empty = adr(root, ['new', '???']);
      assert.equal(empty.status, 1);
      assert.match(empty.stderr, /the title has no letters or digits/);
    });
  });

  describe('migrate', () => {
    it("moves an earlier setup's Status sections into frontmatter, notes each supersession, and keeps the history check green", () => {
      const legacyFiles = {
        [FIRST]: legacy('Record architecture decisions with ADRs'),
        'docs/adr/202610161300-use-mysql.md': legacy(
          'Use MySQL',
          'Superseded by [Use Postgres](./202610161400-use-postgres.md)',
        ),
        'docs/adr/202610161310-use-memcached.md': legacy(
          'Use Memcached',
          '<!-- Proposed | Accepted -->\n\nDeprecated',
        ),
        'docs/adr/202610161400-use-postgres.md': legacy('Use Postgres'),
        'docs/adr/202610161500-use-redis.md': legacy('Use Redis', 'Approved'),
      };
      const root = repository(
        {
          ...legacyFiles,
          'docs/adr/README.md':
            '# Architecture Decision Records\n\n## Index\n\n| Date | Decision | Status |\n| --- | --- | --- |\n| 2026-10-16 | old | rows |\n',
          'docs/adr/INDEX.md': null,
        },
        { fix: false },
      );
      const base = commit(root);
      const result = adr(root, ['--migrate']);
      assert.match(
        result.stderr,
        /adr: docs\/adr\/202610161500-use-redis\.md: its status is not one --migrate reads; convert it by hand/,
      );
      assert.equal(
        read(root, 'docs/adr/202610161300-use-mysql.md'),
        '---\nstatus: superseded\nsuperseded_by: [202610161400-use-postgres]\n---\n\n# Use MySQL\n\n> Superseded by [Use Postgres](./202610161400-use-postgres.md).\n\n## Context\n\nWhy.\n\n## Decision\n\nWhat.\n\n## Consequences\n\nThen.\n',
      );
      assert.equal(
        read(root, 'docs/adr/202610161310-use-memcached.md'),
        '---\nstatus: deprecated\n---\n\n# Use Memcached\n\n## Context\n\nWhy.\n\n## Decision\n\nWhat.\n\n## Consequences\n\nThen.\n',
      );
      const upgrade = '202610171200-keep-each-adrs-status-and-relations-in-its-frontmatter';
      write(root, {
        'docs/adr/202610161500-use-redis.md': record('Use Redis', {
          status: 'proposed',
        }),
        [`docs/adr/${upgrade}.md`]: asset('upgrade-adr.md'),
        [FIRST]: read(root, FIRST)
          .replace('status: accepted\n', `status: accepted\nrevised_by: [${upgrade}]\n`)
          .replace(
            '# Record architecture decisions with ADRs\n',
            `# Record architecture decisions with ADRs\n\n> Revised by [Keep each ADR's status and relations in its frontmatter](./${upgrade}.md) on 2026-10-17: the status and the relations now live in the frontmatter, which is all a merged record may change.\n`,
          ),
      });
      adr(root, ['--fix']);
      passes(run(root, '--base', base));
      assert.ok(
        read(root, 'docs/adr/INDEX.md').includes(
          `| ADR-202610161200 | [Record architecture decisions with ADRs](./202610161200-record-architecture-decisions-with-adrs.md) | Accepted; revised by [Keep each ADR's status and relations in its frontmatter](./${upgrade}.md) |`,
        ),
      );
    });
  });

  describe('history', () => {
    function merged(files = {}) {
      const root = repository({
        'docs/adr/202610161300-use-postgres.md': record('Use Postgres', {
          status: 'proposed',
        }),
        'docs/adr/202610161350-use-kafka.md': record('Use Kafka', {
          status: 'superseded',
          relations: { superseded_by: ['202610161400-use-redis'] },
          notes: [note('Superseded', 'Use Redis', '202610161400-use-redis')],
        }),
        'docs/adr/202610161400-use-redis.md': record('Use Redis'),
        ...files,
      });
      return { root, base: commit(root) };
    }

    it('passes a branch that changes no merged record', () => {
      const { root, base } = merged();
      write(root, {
        'docs/adr/202610161600-use-nats.md': record('Use NATS', {
          status: 'proposed',
        }),
      });
      adr(root, ['--fix']);
      passes(run(root, '--base', base));
    });

    it('allows a status to move forward, and a relation with its note to be added', () => {
      const { root, base } = merged();
      write(root, {
        'docs/adr/202610161300-use-postgres.md': record('Use Postgres'),
        'docs/adr/202610161400-use-redis.md': record('Use Redis', {
          relations: { extended_by: ['202610161600-cache-sessions'] },
          notes: [
            note('Extended', 'Cache sessions', '202610161600-cache-sessions'),
          ],
        }),
        'docs/adr/202610161600-cache-sessions.md': record('Cache sessions'),
      });
      adr(root, ['--fix']);
      passes(run(root, '--base', base));
    });

    it('fails an edit outside the frontmatter and the notes', () => {
      const { root, base } = merged();
      write(root, {
        'docs/adr/202610161400-use-redis.md': record('Use Redis', {
          context: 'Why. And more.',
        }),
        'docs/adr/202610161300-use-postgres.md': record('Use PostgreSQL', {
          status: 'proposed',
        }),
      });
      adr(root, ['--fix']);
      fails(
        run(root, '--base', base),
        'docs/adr/202610161400-use-redis.md: a merged record changes only in its frontmatter and the "> ..." notes under its title; write a new record instead',
        'docs/adr/202610161300-use-postgres.md: a merged record changes only in its frontmatter and the "> ..." notes under its title; write a new record instead',
      );
    });

    it('fails a status that moves back, or off a final one', () => {
      const { root, base } = merged();
      write(root, {
        'docs/adr/202610161400-use-redis.md': record('Use Redis', {
          status: 'proposed',
        }),
        'docs/adr/202610161350-use-kafka.md': record('Use Kafka', {
          notes: [note('Superseded', 'Use Redis', '202610161400-use-redis')],
        }),
      });
      adr(root, ['--fix']);
      fails(
        run(root, '--base', base),
        'docs/adr/202610161400-use-redis.md: a merged record does not go from Accepted to Proposed; from Accepted it goes to Deprecated or Superseded',
        'docs/adr/202610161350-use-kafka.md: a merged record does not go from Superseded to Accepted; Superseded is final',
        'docs/adr/202610161350-use-kafka.md: a merged record keeps its superseded_by 202610161400-use-redis',
      );
    });

    it('fails a merged record that drops or rewrites a relation or a note', () => {
      const { root, base } = merged({
        'docs/adr/202610161600-use-nats.md': record('Use NATS'),
      });
      write(root, {
        'docs/adr/202610161350-use-kafka.md': record('Use Kafka', {
          status: 'superseded',
          relations: { superseded_by: ['202610161600-use-nats'] },
          notes: [note('Superseded', 'Use NATS', '202610161600-use-nats')],
        }),
      });
      adr(root, ['--fix']);
      fails(
        run(root, '--base', base),
        'docs/adr/202610161350-use-kafka.md: a merged record keeps its superseded_by 202610161400-use-redis',
        `docs/adr/202610161350-use-kafka.md: a merged record keeps every note under its title as written ("${note('Superseded', 'Use Redis', '202610161400-use-redis')}")`,
      );
    });

    it('lets a merged record correct a note whose link was already dead, with the relation only it names', () => {
      const { root, base } = merged({
        'docs/adr/202610161600-use-nats.md': record('Use NATS'),
        'docs/adr/202610161400-use-redis.md': record('Use Redis', {
          relations: { extended_by: ['202610161600-use-nat'] },
          notes: [note('Extended', 'Use NATS', '202610161600-use-nat')],
        }),
      });
      write(root, {
        'docs/adr/202610161400-use-redis.md': record('Use Redis', {
          relations: { extended_by: ['202610161600-use-nats'] },
          notes: [note('Extended', 'Use NATS', '202610161600-use-nats')],
        }),
      });
      adr(root, ['--fix']);
      passes(run(root, '--base', base));
    });

    it('fails a merged record that was deleted or renamed', () => {
      const { root, base } = merged();
      write(root, {
        'docs/adr/202610161300-use-postgres.md': null,
        'docs/adr/202610161401-use-redis-for-caching.md': read(
          root,
          'docs/adr/202610161400-use-redis.md',
        ),
        'docs/adr/202610161400-use-redis.md': null,
      });
      adr(root, ['--fix']);
      fails(
        run(root, '--base', base),
        'docs/adr/202610161300-use-postgres.md: a merged record is never deleted or renamed; supersede it with a new record',
        'docs/adr/202610161400-use-redis.md: a merged record is never deleted or renamed; supersede it with a new record',
      );
    });

    it('compares with where the branch left the base, so records merged since are not taken as deleted', () => {
      const { root, base } = merged();
      git(root, 'checkout', '-q', '-b', 'feature');
      write(root, {
        'docs/adr/202610161600-use-nats.md': record('Use NATS', {
          status: 'proposed',
        }),
      });
      adr(root, ['--fix']);
      commit(root);
      git(root, 'checkout', '-q', base);
      git(root, 'checkout', '-q', '-b', 'main-moved');
      write(root, { 'docs/adr/202610161700-use-mqtt.md': record('Use MQTT') });
      adr(root, ['--fix']);
      const tip = commit(root);
      git(root, 'checkout', '-q', 'feature');
      passes(run(root, '--base', tip));
    });

    it('fails with a readable message when the base is not in the clone', () => {
      const { root } = merged();
      fails(
        run(root, '--base', 'no-such-ref'),
        '--base no-such-ref: not a commit in this clone; fetch it, or run without --base',
      );
    });

    it('warns on a new record over the word limit, not counting comments or the frontmatter, and not on a merged one', () => {
      const long = `Why. ${'word '.repeat(790)}`;
      const { root, base } = merged({
        'docs/adr/202610161600-use-nats.md': record('Use NATS', {
          context: long,
        }),
      });
      write(root, {
        'docs/adr/202610161700-use-zeromq.md': record('Use ZeroMQ', {
          context: long,
        }),
        'docs/adr/202610161800-use-mqtt.md': record('Use MQTT', {
          context: `<!-- ${'note '.repeat(50)} -->\nWhy. ${'word '.repeat(780)}`,
        }),
      });
      adr(root, ['--fix']);
      const result = run(root, '--base', base);
      passes(result);
      assert.deepEqual(result.warnings, [
        'docs/adr/202610161700-use-zeromq.md: 802 words, over 800; one decision per record, and what the change did goes in the pull request',
      ]);
    });
  });

  it('prints warnings as GitHub annotations in Actions', () => {
    const root = repository({
      'docs/adr/202610161300-use-postgres.md': record('Use Postgres', {
        status: 'superseded',
        relations: { superseded_by: ['202610161400-use-cockroachdb'] },
        notes: [
          note('Superseded', 'Use CockroachDB', '202610161400-use-cockroachdb'),
        ],
      }),
      'docs/adr/202610161400-use-cockroachdb.md': record('Use CockroachDB'),
      'docs/db.md': '202610161300-use-postgres\n',
    });
    const result = adr(root, [], {
      ...environment({ PR_BODY: 'Per 202610161300-use-postgres.' }),
      GITHUB_ACTIONS: 'true',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(
      result.stderr,
      /^::warning file=docs\/db\.md,line=1::cites 202610161300-use-postgres, which is superseded by ADR-202610161400; cite the record that stands, or drop the reference$/m,
    );
    assert.match(
      result.stderr,
      /^::warning::the description cites 202610161300-use-postgres, which is superseded by ADR-202610161400; cite the record that stands$/m,
    );
  });
});

describe('adr.sh output', () => {
  it('names every problem in a repository that breaks every rule, in these words', () => {
    const files = {
      'docs/adr/0001-use-postgres.md': record('Use Postgres'),
      'docs/adr/202610161300-use-redis.md': record('Use Redis', {
        status: 'approved',
      }).replace('## Decision', '## Choice'),
      'docs/adr/202610161301-use-kafka.md': record('{{Decision title}}', {
        status: 'superseded',
        relations: { superseded_by: ['202610161300-use-redis'] },
        notes: [note('Superseded', 'Use Redis', '202610161300-use-redis')],
      }),
      'docs/adr/202610161302-use-nats.md': record('Use NATS', {
        status: 'superseded',
        relations: { superseded_by: ['202610161500-use-zero'] },
        context: '[Gone](./gone.md)',
      }),
      'docs/adr/202610161303-use-mqtt.md': record('Use MQTT', {
        status: 'deprecated',
      }),
      'AGENTS.md':
        '# Agents\n\n[Gone](docs/gone.md) and [fine](README.md). See ADR-4.\n',
      'src/a.ts':
        '// 202610161303-use-mqtt\n// 202610169999-use-nothing\n// 202610161301-use-kafka\n',
      'docs/notes.txt': '202610161301-use-kafka\n',
      'docs/adr/202610161304-use-zeromq.md': record('Use ZeroMQ'),
      'pkg/docs/adr/202610161300-x.md': record('X'),
    };
    const root = repository(files);
    const base = commit(root);
    write(root, {
      'docs/adr/202610161303-use-mqtt.md': record('Use MQTT', {
        context: 'Why. Edited.',
      }),
      'docs/adr/202610161304-use-zeromq.md': null,
    });
    adr(root, ['--fix']);
    const result = run(root, '--base', base);
    assert.equal(result.status, 1);
    assert.equal(
      result.stdout,
      'adr: 5 records in 1 folder(s), 18 links, 24 citations\n' +
        'adr: no description given (PR_BODY or --body-file), so its citations were not checked\n',
    );
    assert.deepEqual([...result.violations].sort(), [
      'AGENTS.md: links to docs/gone.md, which does not exist',
      "AGENTS.md:3: cites ADR-4, but records are named by timestamp, not number; cite the record's ID, ADR-YYYYMMDDHHMM",
      'docs/adr/0001-use-postgres.md: a record is named YYYYMMDDHHMM-<decision-slug>.md',
      'docs/adr/202610161300-use-redis.md: has no "## Decision" section',
      'docs/adr/202610161300-use-redis.md: status "approved" is not one of proposed, accepted, rejected, deprecated, superseded',
      'docs/adr/202610161301-use-kafka.md: superseded_by names 202610161300-use-redis, which is older',
      "docs/adr/202610161301-use-kafka.md: the heading is still the template's placeholder",
      'docs/adr/202610161302-use-nats.md: links to ./gone.md, which does not exist',
      'docs/adr/202610161302-use-nats.md: superseded_by names 202610161500-use-zero, which is not a record',
      'docs/adr/202610161302-use-nats.md:3: cites 202610161500-use-zero, which is not a record',
      'docs/adr/202610161303-use-mqtt.md: a merged record changes only in its frontmatter and the "> ..." notes under its title; write a new record instead',
      'docs/adr/202610161303-use-mqtt.md: a merged record does not go from Deprecated to Accepted; from Deprecated it goes to Superseded',
      'docs/adr/202610161304-use-zeromq.md: a merged record is never deleted or renamed; supersede it with a new record',
      'pkg/docs/adr: holds records the check does not read; add it to ADR_DIRS in <script>',
      'src/a.ts:2: cites 202610169999-use-nothing, which is not a record',
      'src/a.ts:3: cites 202610161301-use-kafka, which is superseded by ADR-202610161300; cite the record that stands, or drop the reference',
    ]);
    assert.deepEqual(result.warnings, [
      'docs/notes.txt:1: cites 202610161301-use-kafka, which is superseded by ADR-202610161300; cite the record that stands, or drop the reference',
    ]);
  });
});
