# The threat model check

`scripts/threat-model.mjs` is one file for every kind of project. It needs Node 18 or later and git, and installs nothing. A Ruby or Go project runs the same file in CI.

It exists because the model goes stale without anyone noticing. On one project, a review of about 150 claims found that one in five needed a correction: the code had moved, or never did what the entry said. The check can't tell whether prose is true. It can tell when a link broke, and when a pull request touched a file the model depends on.

## The index

`docs/threat-model.json` holds IDs and links. The reasoning stays in `docs/threat-model.md`, because prose in JSON strings is hard to write and review. `threat-model.schema.json` gives editors completion.

| List | Fields besides `id` and `title` |
|---|---|
| `assets`, `actors` | none |
| `boundaries` | `paths`: the files that make the boundary's checks |
| `controls` | `paths`: the files that implement it, empty when it lives outside the repository. `counters`: threat IDs. `tests` (optional) |
| `threats` | `severity`, `status`, `fix`, `crosses`, `stride`, `assets`, `paths`. `tests` when Mitigated, `decisions` when Accepted |

```json
{
  "id": "T1",
  "title": "Any signed-in patient can read another patient's appointment",
  "severity": "High",
  "status": "Mitigated",
  "fix": "API",
  "crosses": ["B2"],
  "stride": ["Information disclosure"],
  "assets": ["A1"],
  "paths": ["app/appointments/show.ts"],
  "tests": [{ "file": "tests/appointments.spec.ts", "title": "refuses another patient's appointment" }]
}
```

**Choosing paths.**

- A path is a file or a folder. A folder covers everything under it.
- Name the file that makes the check, not every file the check protects. A path that is too wide makes every pull request cite the entry, and people start pasting IDs without reading.
- Leave out files that nearly every pull request touches, such as the routes file. Say so in the agent instructions, because a new route then depends on its author and reviewer.
- A threat's paths are where it lives while it is open, and what keeps it closed once it is Mitigated.

## What it checks

| Check | Fails when |
|---|---|
| Shape | a list or field is missing, unknown or malformed; an ID repeats |
| Links | a path doesn't exist or git ignores it; an ID points at no entry; a test file doesn't contain the test's title; a cited ADR is missing, or its frontmatter says superseded, rejected or deprecated |
| Status | a Mitigated threat names no test or no path; an Accepted one cites no ADR |
| Markdown | IDs, titles, threat order, first lines, **Countered by**, **Counters** or tests differ from the index; an entry has no prose |
| Table | the generated boundary table in `AGENTS.md` or `CLAUDE.md` is missing or stale |
| Description (`--base`) | see below |

It warns, without failing, on a boundary or control with no path, and on a Mitigated threat that no control counters.

**What it can't see.** It looks for a test's title as text in the file, so it works in any language, but it doesn't notice a skipped test, an empty one, or a title built at runtime. Write the title exactly as the source does, escapes included. Reviewers catch the rest.

### The description

With `--base <ref>`, it compares the changed files with the index and reads the description from `PR_BODY` or `--body-file`. IDs in comments and code blocks don't count.

| Changed file is in | The description needs |
|---|---|
| a boundary's paths | the boundary, or a threat that crosses it |
| a control's paths or tests | the control, or a threat it counters |
| a Mitigated threat's paths or tests | that threat |
| another threat's paths | nothing: it is reported, and doesn't fail |

These also need the entry's ID:

- moving a threat to Mitigated, or off it;
- removing any entry;
- dropping a path, a test or a countered threat from a boundary, a control or a Mitigated threat.

The files are judged against the index at the base as well as at the head, so a pull request can't lift a rule by editing the index.

## Commands

| Command | Does |
|---|---|
| `node scripts/threat-model.mjs` | check the working tree |
| `… --fix` | write what the Markdown and the table repeat from the index, then check. Never touches the prose |
| `… --base origin/main --body-file description.md` | also check a branch's committed changes against its description |
| `… --hook`, `… --forget-session` | the Claude Code hook |

## Wiring it into CI

The skill ships no CI file. Write the job for the project's own CI, in its style. The job has to:

- **Run on every pull request and on pushes to the default branch**, with no path filters: a code change can delete a file the model names.
- **Run again when the description is edited.** On GitHub Actions that takes `types: [opened, synchronize, reopened, edited]`. If the existing workflow is expensive, give this check its own file, so an edit doesn't run the whole suite.
- **Have Node 18 or later.** No install step.
- **Pass `--base` and the description on pull requests only**, and have enough history for the merge base.
- **Pass the description through an environment variable.** Never interpolate it into a shell command: anyone who opens a pull request writes it.
- **Hold read-only permissions.** On GitHub use `pull_request`, never `pull_request_target`.

| CI | Base | Description | History |
|---|---|---|---|
| GitHub Actions | `HEAD^1` (the checkout is a merge commit) | `PR_BODY: ${{ github.event.pull_request.body }}` in the step's `env` | `fetch-depth: 2` |
| GitLab CI | `origin/$CI_MERGE_REQUEST_TARGET_BRANCH_NAME`, after fetching it | `PR_BODY: $CI_MERGE_REQUEST_DESCRIPTION`. GitLab cuts long ones: see `CI_MERGE_REQUEST_DESCRIPTION_IS_TRUNCATED`. An edit starts no pipeline | `GIT_DEPTH: 0` |
| Others | the target branch, after fetching it | from the forge's API. If it can't be read, leave `--base` out and say so | full |

On GitHub Actions the steps are:

```yaml
- if: github.event_name == 'pull_request'
  env:
    PR_BODY: ${{ github.event.pull_request.body }}
  run: node scripts/threat-model.mjs --base HEAD^1
- if: github.event_name != 'pull_request'
  run: node scripts/threat-model.mjs
```

The pull request that adds the index has nothing at its base, so it is judged against its own index and cites what its files touch.

## The Claude Code hook

Optional. The first time a session reads or edits a file the index names, the hook adds the file's boundaries, controls and threats to the context, with what CI will ask. It speaks once per file and session, never blocks a tool call, and stays silent on any error. After a compaction it speaks again, because the earlier notice may be gone.

Merge this into `.claude/settings.json`, keeping the hooks already there:

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Read|Edit|Write|MultiEdit",
        "hooks": [{ "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR/scripts/threat-model.mjs\" --hook", "timeout": 10 }]
      }
    ],
    "SessionStart": [
      {
        "matcher": "compact",
        "hooks": [{ "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR/scripts/threat-model.mjs\" --forget-session", "timeout": 10 }]
      }
    ]
  }
}
```

## Moving an older model to this format

Three older formats exist. Ask before migrating. Keep every ID, so citations in pull requests and ADRs still resolve.

**Threats with statuses, no index.**

1. Build the index from the document: IDs, titles, first lines, and the paths each entry cites.
2. Turn each bullet under "Controls in place" into a `C` entry with its paths and the threats it counters. Read the cited code first. A bullet that holds several defences becomes several controls.
3. For each Mitigated threat, find the test that shows it closed. With no test, the threat isn't shown to be closed: tell the user, who decides whether to write one or reopen it.
4. Run `--fix`, then compare the prose before and after. Only generated lines may differ.

**Threats with statuses and a project-specific index and checker.**

1. Add the `controls` list and any missing `fix` field to the existing index.
2. Compare the two checkers before replacing one. A project's own may do more, such as parsing test files to catch skipped tests. Tell the user what would be lost, and let them choose. The formats match either way.

**Design-level threats with `C` controls, and findings kept in a separate file.**

1. Keep the threats and controls with their IDs.
2. Give each threat a status, from its controls and findings: **Open** or **To verify** when a finding still leaves it uncountered, **Mitigated** when its controls close it and a test shows that, **Accepted** when an ADR does.
3. Move each finding's evidence into its threat, or into a new threat when the harm differs. In a public repository, stop and ask first: this publishes the weakness.
4. Leave entries marked Retired out of the index, and list them under `# Retired` at the end of the document, so their IDs aren't reused.
