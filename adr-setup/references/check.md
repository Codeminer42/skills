# The ADR check

The check is `scripts/adr.sh`, one bash script for every kind of project. It needs bash, git and a POSIX awk, nothing else. In a Node project, `package.json` scripts call it.

It exists because a decision log that drifts from the code is worse than none. An agent reads a stale record, or a comment citing one, as current truth: stale docs are prompt injection you wrote yourself. The check makes drift fail CI instead of failing quietly in the next session.

## What it guarantees

On every pull request, and on every push to the default branch:

- **Every record is well formed.** It has a valid name, frontmatter with a status, a title and the three sections.
- **Relations agree.** Every relation in a record's frontmatter names a later record in effect, and has a note under the title. Every note that states a relation has it in the frontmatter.
- **The indexes tell the truth.** They are generated from the frontmatter. Each folder's `README.md` lists every record. The first folder's `INDEX.md` lists only the records that still stand (accepted, proposed, rejected), from every folder. Each Status cell lists the record's relations both ways.
- **Agent guides don't point at nothing.** Every relative link in a file an agent reads as instructions resolves.
- **Citations name real records.** Anywhere in the repo, and in the pull request's description, a reference to a record names one that exists. Code may not cite a record that no longer stands.
- **Merged records stay immutable** (pull requests only). A record on the base branch changes only in its frontmatter and the notes under its title. Those only grow, the status only moves forward, and the record is never deleted or renamed.

## What it checks, and where

| Check | Reads | Fails when | Warns when |
|---|---|---|---|
| Names | every `.md` in each `ADR_DIRS` folder, except `README.md`, `INDEX.md` and `template.md` | a file isn't `YYYYMMDDHHMM-<decision-slug>.md` with a real date and time; the name is over 143 characters (an encrypted home folder can't hold it); two folders hold the same name; two records share a timestamp, and so an ID | |
| Records | each record | no frontmatter, frontmatter it can't read or that isn't closed, an unknown key, a relation not written as a list, a status outside the five; no `# ` title, the template's `{{…}}` title left in; a missing `## Context`, `## Decision` or `## Consequences`; a leftover `## Status` section | |
| Relations | `superseded_by`, `partially_superseded_by`, `revised_by`, `extended_by`, each naming records by ID (`ADR-YYYYMMDDHHMM`) or by file name without `.md` | the named record doesn't exist, is the record itself, is older, or is proposed or rejected; `superseded` without `superseded_by`, or `superseded_by` with another status; a relation with no `> ...` note under the title naming its record; a note saying "Superseded by", "Partly superseded by", "Revised by" or "Extended by" whose record isn't under the matching key, or that names no record | |
| Index | the generated region of each folder's `README.md` | the `<!-- BEGIN GENERATED` / `<!-- END GENERATED` lines are missing; a row is missing, stale (ID, title, status or relations), lists a file that isn't a record, or is out of order. `--fix` rewrites it | |
| Standing index | the first folder's `INDEX.md` | the file is missing; its text outside the tables isn't what `--fix` writes; a row is missing or stale, lists a deprecated or superseded record or a file that isn't one, or is out of order; another folder holds an `INDEX.md` | |
| Folders | every file in the repo | a folder named `adr`, `adrs` or `decisions` holds records but isn't in `ADR_DIRS`; a listed folder is missing or holds no records (so the check can't pass on nothing) | |
| Links | records, each ADR folder's `README.md` and `INDEX.md`, `AGENTS.md`, `CLAUDE.md`, `GEMINI.md` (at any depth), the root `README.md` and `CONTRIBUTING.md`, `.github/copilot-instructions.md`, `.cursor/rules/`, `.claude/**/*.md` | a relative link (inline or reference-style) doesn't resolve. URLs, anchors, comments and code are skipped | |
| Citations | every text file git tracks or would track, minus dependencies, lockfiles and files over 1 MB | an ID (`ADR-YYYYMMDDHHMM`) or a `YYYYMMDDHHMM-<slug>` token names no record; something like `ADR-3` or `ADR 0012` cites a record by number; code, config or CI (anything but prose files) cites a superseded or deprecated record | prose outside the ADR folders (`.md`, `.txt`, …) cites a superseded or deprecated record, naming its replacement |
| Description | the pull request's description, from `PR_BODY` or `--body-file`, without comments and fenced code | a citation names no record, or cites by number | a citation names no record on a line that names another pull request (`#123`), which may hold it; it cites a deprecated record, or a superseded one without also citing what replaced it |
| Dead paths | backticked repository paths in the Decision section of accepted records | | the path no longer exists and no record that revises this one names it. With `--base`, only in a record the branch changes, or for a path the branch removed |
| History (`--base`) | records in `ADR_DIRS` where the branch left the base | a merged record is deleted or renamed; changes outside its frontmatter and the notes under its title; moves its status backwards or off a final one; drops a relation or a note | a new record runs over 800 words |

Allowed status moves for a merged record:

- proposed → accepted or rejected
- accepted → deprecated or superseded
- deprecated → superseded

Rejected and superseded are final.

A merged note may be rewritten or dropped in one case: one of its links pointed at a file missing from the base. The relation only that note names may go with it. Every other note and relation stays as merged.

A record from an earlier setup, with a `## Status` section and no frontmatter, is read as it was. Moving that section into frontmatter, as `--migrate` does, passes the history check.

Warnings don't fail the run. In GitHub Actions they print as `::warning` annotations, so they show on the diff line.

## Commands

| Command | `package.json` script (Node projects) | Does |
|---|---|---|
| `scripts/adr.sh` | `adr:check` | check |
| `scripts/adr.sh --base <commit>` | | check, plus history against where the branch left `<commit>` |
| `scripts/adr.sh --body-file <file>` | | check, plus the citations in a description (`PR_BODY` does the same) |
| `scripts/adr.sh --fix` | `adr:index` | regenerate every index, then check |
| `scripts/adr.sh --migrate` | | move each `## Status` section into frontmatter, then `--fix` |
| `scripts/adr.sh new "<title>"` | `adr:new` | copy the template to a timestamped file, set its title, regenerate the indexes |

With more than one folder in `ADR_DIRS`, `new` takes `--dir <folder>`.

## Wiring it into CI

The skill ships no CI file. The agent writes the job for the project's own CI, in that project's style. Whatever the system, the job has to do these things:

- **Run on every pull or merge request, and on every push to the default branch.** No path filters: a code-only change can cite a record that doesn't exist, or delete a file a record names.
- **Run the plain check on the default branch**, and `--base <commit>` on a pull request (see below).
- **Pass the description** in `PR_BODY` on a pull request, where the CI exposes it. Without it the check says so and skips that part.
- **Have the history `--base` reads.** A depth-1 clone doesn't have the base commit.
- **Need only bash and git.** No language runtime and no dependency install, even in a Node project: call `bash scripts/adr.sh` directly, not the `package.json` script.

### Picking `--base`

`--base` is the branch the pull request merges into. The check compares with `git merge-base <base> HEAD`, so records merged to the target after the branch was cut don't look deleted. The clone needs enough history for that merge base to exist; without it the check fails and names `git fetch --unshallow`.

- **Checkout is a merge commit** (GitHub Actions on `pull_request`, GitLab merged-results pipelines): pass `HEAD^1`, the target branch tip. A fetch depth of 2 is enough.
- **Checkout is the branch head** (GitLab merge request pipelines, most other CIs): pass the target branch after fetching it, with history deep enough to reach where the branch left it.

### Per system

| CI | Pull request base | Description | History | Notes |
|---|---|---|---|---|
| GitHub Actions | `HEAD^1` on `pull_request` | `PR_BODY: ${{ github.event.pull_request.body }}` | `fetch-depth: 2` on `actions/checkout` | `ubuntu-*` runners have bash, git and mawk. Listen to `pull_request: edited` too, so a changed description or base runs again. |
| GitLab CI | `$CI_MERGE_REQUEST_DIFF_BASE_SHA` in merge request pipelines | `PR_BODY: $CI_MERGE_REQUEST_DESCRIPTION` | `GIT_DEPTH: 0`, or deep enough for the merge base | The image needs bash and git; Alpine images lack bash. |
| Bitbucket Pipelines | `origin/$BITBUCKET_PR_DESTINATION_BRANCH` | not exposed; leave it out | `clone: depth: full`, then fetch the destination branch | |
| CircleCI, Jenkins, Buildkite, Azure | `origin/<default-branch>` after fetching the target branch | where the system exposes it | whatever the fetch above needs | Check how the pipeline tells a pull request from a branch build before relying on it. |

Before writing anything, read the project's pipeline. Put the check where its other lint-type checks run, and copy its conventions: action refs or pinned SHAs, runner labels or images, triggers, job names, concurrency settings.

## Changing the rules

`ADR_DIRS`, the list of guide files, the prose file extensions, the word limit, the longest file name and the skipped paths sit at the top of each script.

Editing those settings in a repository is fine. A change to a rule itself belongs upstream in the adr-setup skill.

The skill's tests install the script into throwaway repositories and run it, the way CI does. Node is the test runner only:

```bash
node --test adr-setup/tests/adr.test.mjs                        # with the bash on PATH
ADR_TEST_BASH=/bin/bash node --test adr-setup/tests/adr.test.mjs  # macOS's bash 3.2
```

Run them on macOS and on Linux before merging a change. BSD awk and mawk differ in small ways, and the script has to work under both.
