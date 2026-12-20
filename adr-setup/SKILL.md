---
name: adr-setup
description: Set up Architecture Decision Records (ADRs) in a repository. Creates the ADR folder, the template (status in frontmatter), two generated indexes (a README listing every record, and an INDEX.md listing only the decisions still in effect, which agents read), a first ADR recording the adoption, and adds a section to AGENTS.md or CLAUDE.md so agents check existing decisions and record new ones while they work. A later decision names the earlier one it supersedes, partly supersedes, revises or extends, in the earlier record's frontmatter. Offers a check (a bash script, also wired into package.json scripts in Node projects) and writes the job for the project's own CI, so CI fails on malformed records, relations without notes, a stale index, dead links in agent instructions, citations of records that don't exist, and any edit to a merged record outside its frontmatter and notes. Does nothing if the repo already uses ADRs, except offer the check, or the upgrade to frontmatter, to a repo this skill set up. Use when asked to set up ADRs, start using architecture decision records, add a decision log, bootstrap docs/adr, add an ADR check or lint to CI, or extend or revise an ADR.
license: MIT
metadata:
  author: talyssonoc
  version: "2.2"
---

# ADR setup

Bootstraps a decision log in the current repository. This skill sets the structure up once. After that, two things keep ADRs written and true:

- the agent-instructions section it installs;
- the check it offers to add to CI.

An agent starts every session without memory of past discussions. If a decision isn't written down, the agent doesn't know it exists and may "improve" the code by undoing it. The setup below makes accepted decisions part of the context every session reads.

A log that drifts is worse than none. A stale record, or a code comment citing a replaced one, reads to an agent as current truth. That's why the CI check matters.

## Conventions this setup installs

- **One decision per file** in a dedicated folder (default `docs/adr/`).
- **File name**: `YYYYMMDDHHMM-<decision-slug>.md`, like a migration. The slug names the *decision*, not the topic: `use-postgresql-as-primary-database`, not `database`.
- **ID**: `ADR-` and the file name's timestamp, `ADR-YYYYMMDDHHMM`. It is unique, it never changes, and it is how code, docs, pull requests and relations name a record. The indexes show it in their first column.
- **Timestamps, not sequence numbers.** `0001-`, `0002-` collide when two branches add an ADR at the same time. Timestamps don't, and they keep the folder sorted.
- **Status in frontmatter**: `proposed`, `accepted`, `rejected`, `deprecated` or `superseded`, between `---` lines at the top of the record.
- **Relations.** When a later record changes an earlier one, the earlier record's frontmatter names it by its ID under one of four keys. A note under its title says when and why:

  | Key | Note | When the earlier record, read alone, is |
  |---|---|---|
  | `extended_by` | `> Extended by [..](./..) on YYYY-MM-DD: …` | still right; the later one only adds to it |
  | `revised_by` | `> Revised by …` | right, but a detail, consequence or criterion is now wrong |
  | `partially_superseded_by` | `> Partly superseded by …` | right only in part |
  | `superseded_by` | `> Superseded by …` | wrong; its status becomes `superseded` |

  "Extended" is a relation, not a status: an extended record is still `accepted`, and it can be extended many times. Its Status column in the indexes reads "Accepted; extended by […]".
- **Immutable.** Once merged, a record changes only in its frontmatter and the notes under its title, and those only grow. The status only moves forward. A changed decision gets a new record.
- **Two indexes**, generated from the frontmatter, both tables of date, linked decision and status. The Status column lists each relation both ways ("extended by" on the earlier record, "extends" on the later one):
  - `INDEX.md` lists only the records that still stand: accepted, proposed and rejected. This is the file agents read. With several ADR folders, the first folder's `INDEX.md` lists them all, a section each.
  - `README.md` is the folder's full log, every record including deprecated and superseded ones, between `<!-- BEGIN GENERATED` and `<!-- END GENERATED` lines.

  An agent that reads the full log spends context on decisions that no longer hold, and may take a superseded one as current. Each supersession shrinks `INDEX.md` instead of growing it. An extended or revised record stays, with the records that changed it in its row. Rejected records stay so an agent doesn't propose the same thing again.
- **Citations** in code, docs and pull request descriptions name a record by its ID (`ADR-YYYYMMDDHHMM`), never by a sequence number. The file name without `.md` still counts as a citation, so records and comments written before IDs keep passing.

## Flow

Track progress with these steps, in order.

### 1. Detect an existing setup

Look for any form of ADRs before creating anything (skip `node_modules`, `vendor` and other dependency folders):

- folders: `docs/adr`, `doc/adr`, `docs/adrs`, `adr`, `adrs`, `docs/decisions`, `doc/decisions`, `docs/architecture/decisions`, `architecture/decisions`
- tool config: `.adr-dir` (adr-tools), `.log4brains.yml` (log4brains)
- files named like `*-record-architecture-decisions.md`, `adr-*.md` or `*-adr.md` (case-insensitive)
- markdown files that have both a Status and a Decision heading (Nygard, MADR and similar templates)

**If anything turns up, stop here. This skill is a no-op on such a repo.** Tell the user the project already uses ADRs, and say where (folder, tool, naming scheme), then finish without creating or changing any file. Don't recommend migrating, renaming, adopting this skill's conventions, or dropping their tooling: the team's existing practice wins.

**The exception is this skill's own layout.** The folder holds a `template.md`, a `README.md` with an `## Index` section, and records named `YYYYMMDDHHMM-<slug>.md`. An earlier version of this skill set the repo up. Don't redo the setup, and take that folder as `<adr-dir>`. Its records are merged, so leave the first ADR as it is: the bullets steps 5 and 6 describe are for a fresh setup only.

- **Records with a `## Status` section, not frontmatter.** An earlier version kept the status there. Ask whether to upgrade: status and relations move to frontmatter, and extending or revising a record becomes possible. On a yes, follow [Upgrading an earlier setup](#upgrading-an-earlier-setup).
- **No `INDEX.md` in the folder.** Also from an earlier version. The upgrade adds it.
- **Indexes whose first column is Date, not ID.** Also from an earlier version. Run `<script> --fix` with the current `adr.sh` to regenerate them, and replace the ADR sections of the agent instructions with the current assets, so agents cite records by ID. Records already merged don't change: a relation or citation by file name still counts.
- **A `template.md` with no Positive and Negative under Consequences.** Also from an earlier version. Offer to bring the guidance up to date: copy [assets/template.md](assets/template.md) over it, replace the README's "When to write one" section with the asset's, and replace the ADR section of the agent instructions with [assets/agent-instructions.md](assets/agent-instructions.md). None of these is a record, so no new ADR is needed and the history check allows it. Records already merged keep their shape.
- **No `adr.sh` anywhere in the repo.** Run step 3, and if the user wants the check, go to step 9.

Run the check before reporting, if there is one. Records written by hand since the setup may fail it, and 9e covers what to do then.

Also grep `AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md` and the docs for "ADR" or "decision record". A mention alone, with no records on disk, means the practice was intended but never set up: **don't stop**, continue the setup and carry what the mention says into step 2.

### 2. Pick the folder

If a mention found in step 1 names a folder for ADRs, use it. Otherwise default to `docs/adr/`. Use `doc/adr/` only if the repo already has a `doc/` folder and no `docs/`. Below, `<adr-dir>` means the chosen path relative to the repo root.

### 3. Ask whether to add the CI check

Ask with the agent's structured question tool (`AskUserQuestion` in Claude Code). Without one, ask in chat and wait for the answer. Don't assume a yes.

Before asking, look at the repo so the question is concrete:

- **Which CI runs.** See the table in step 9f.
- **Whether it's a Node project.** A `package.json` at the root means the check also gets `package.json` scripts (step 9b).

The check is one bash script, `adr.sh`, in every project. It needs only bash, git and awk, which CI runners and every macOS or Linux machine have.

Offer two options, the first marked recommended:

- **Add the check (Recommended).** Name the script and where it would run in *this* project's CI, for example "`scripts/adr.sh`, run as a step in your `lint` job in `.github/workflows/ci.yml`". With no CI found, say the check will run locally and that you'll ask which CI to wire it into.
- **Skip it.**

Say in one line what the check does: it fails CI on malformed records, relations without notes, a stale index, dead links in agent instructions, citations of records that don't exist, and any edit to a merged record outside its frontmatter and notes.

### 4. Write the template

Copy [assets/template.md](assets/template.md) to `<adr-dir>/template.md` unchanged.

### 5. Write the first ADR

Get the timestamp with `date +%Y%m%d%H%M` and copy [assets/first-adr.md](assets/first-adr.md) to `<adr-dir>/<timestamp>-record-architecture-decisions-with-adrs.md`. Replace `<adr-dir>` inside it. Its status is `accepted`: setting the log up *is* the decision being taken.

If step 9f ends with the check running in CI, come back and add one more bullet to its Decision list: "`<check>` enforces these rules in CI on every pull request." Take `<check>` from step 9d. If CI doesn't run it, leave the bullet out. Nothing is committed yet, so this edit is still allowed.

### 6. Write the two indexes

Copy [assets/README.md](assets/README.md) to `<adr-dir>/README.md` and [assets/INDEX.md](assets/INDEX.md) to `<adr-dir>/INDEX.md`.

- **Without the check:** fill both tables by hand, oldest first, excluding `README.md`, `INDEX.md` and `template.md`. The ID column is `ADR-` and the file name's timestamp. Keep the `<!-- BEGIN GENERATED` and `<!-- END GENERATED` lines around the README's table.
  - `README.md` gets one row per ADR.
  - `INDEX.md` gets one row per ADR whose status is accepted, proposed or rejected.
  - The Status cell is the status, capitalized, then each relation the record's frontmatter holds, then each one another record holds to it, separated by `; `: `Accepted; extended by [<title>](./<file>.md); supersedes [<title>](./<file>.md)`.
- **With the check:** leave both tables empty. Step 9e generates them.

### 7. Add the agent-instructions section

Pick the target file:

| Repo has | Edit |
|---|---|
| `CLAUDE.md` that imports `@AGENTS.md` | `AGENTS.md` |
| only `AGENTS.md` | `AGENTS.md` |
| only `CLAUDE.md` | `CLAUDE.md` |
| both, no import between them | ask the user which one (or both) |
| neither | ask the user which file to create; don't pick one |

Append the contents of [assets/agent-instructions.md](assets/agent-instructions.md), replacing every `<adr-dir>`. If the file already mentions ADRs (step 1), leave that text as is and append the section anyway. Keep its "when to write one" test and the list of what goes elsewhere: they are what stop agents from writing an ADR for every change, or for none.

Also check for other agent instruction files the project keeps (`.github/copilot-instructions.md`, `.cursor/rules/`, `GEMINI.md`). Mention them in the report; don't edit them unasked.

### 8. Without the check, report

If the user skipped the check, go to step 10.

### 9. Install the check

#### 9a. Copy the script

Copy [assets/adr.sh](assets/adr.sh) to `scripts/adr.sh`, unless the repo keeps its scripts in `script/` or `bin/` and has no `scripts/`.

In the copy, set `ADR_DIRS=(<adr-dir>)`. Change nothing else. Run `chmod +x` on it.

#### 9b. Add package.json scripts (Node only)

Add these to `scripts` in the root `package.json`, with the path from 9a. Don't overwrite a key that already exists; if one does, tell the user and use a free name.

```json
"adr:check": "bash scripts/adr.sh",
"adr:index": "bash scripts/adr.sh --fix",
"adr:new": "bash scripts/adr.sh new"
```

Edit the JSON as text and keep its formatting.

#### 9c. Point the indexes at the script

In `<adr-dir>/README.md`, replace the blockquote under "Regenerate this table…" with:

```markdown
> Generated by <index>. Don't edit it by hand: change the records, then run it.
```

Replace the `<!-- BEGIN GENERATED …` line with `<!-- BEGIN GENERATED by <index>: do not edit; change the records, then run it -->`, and the `<!-- END GENERATED …` line with `<!-- END GENERATED by <index> -->`.

In `<adr-dir>/INDEX.md`, replace the first line with `<!-- Generated by <index>: do not edit; change the records, then run it -->`. The check reads these lines by their first words only, so the wording is yours.

#### 9d. Extend the agent instructions

Append [assets/agent-instructions-check.md](assets/agent-instructions-check.md) right after the section from step 7. Replace the placeholders:

| Placeholder | Node (run with the repo's package manager, read from its lockfile) | Other |
|---|---|---|
| `<check>` | `` `npm run adr:check` `` / `` `pnpm adr:check` `` / `` `yarn adr:check` `` / `` `bun run adr:check` `` | `` `scripts/adr.sh` `` |
| `<new>` | `` `npm run adr:new -- "<decision title>"` `` / `` `pnpm adr:new "<decision title>"` `` / … | `` `scripts/adr.sh new "<decision title>"` `` |
| `<index>` | `` `npm run adr:index` `` / `` `pnpm adr:index` `` / … | `` `scripts/adr.sh --fix` `` |

#### 9e. Run it

Run the index command once to fill both tables, then the check. It must pass on everything this skill wrote.

If it fails on files that were there before, don't fix them silently and don't loosen the script. Typical causes are a dead link in `README.md` or `AGENTS.md`, or an "ADR 3" mention left from an earlier attempt. List each violation for the user and say CI will go red on them once 9f wires the check in. Offer to fix them.

#### 9f. Wire it into the project's CI

The skill ships no CI file. Write the job for this project, in its CI system and its own style.

**Find what runs CI:**

| Found | CI |
|---|---|
| `.github/workflows/*.yml` or `*.yaml` | GitHub Actions |
| `.gitlab-ci.yml` | GitLab CI |
| `bitbucket-pipelines.yml` | Bitbucket Pipelines |
| `.circleci/config.yml`, `Jenkinsfile`, `.buildkite/`, `azure-pipelines.yml` | that system |
| nothing | none |

With no CI, don't pick one: ask which CI the project uses, or whether the check stays local for now.

Find the default branch with `git symbolic-ref --short refs/remotes/origin/HEAD` (strip `origin/`), or `gh repo view --json defaultBranchRef`. Fall back to `main` and say so.

**Read the pipeline before drafting.**

- **Placement.** Where do its lint-type checks live? If there's a `lint` or `checks` job, add a step there. If the project keeps one file per check, add a file next to them.
- **Conventions to copy:** how actions or orbs are referenced (tags, pinned SHAs), runner labels or images, triggers and branch filters, job and step naming, concurrency or cancel settings, required-check names if branch protection lists them.
- **Watch for:** `paths:` filters that would skip the check, depth-1 checkouts, and images without bash.

**Draft the job** to the requirements in [references/check.md](references/check.md#wiring-it-into-ci):

- run on every pull request and on pushes to `<default-branch>`;
- plain check on the default branch, `--base` on pull requests, with the base and the fetch depth that fit this CI;
- on pull requests, the description in `PR_BODY` where the CI exposes it, so its citations are checked too;
- bash and git only, calling `bash <script>` directly, with no runtime setup or install.

**Confirm with the question tool before writing.** Use the exact change as the preview: the new file, or the diff of the file you're editing.

Offer:

- "Add it as shown (Recommended)";
- "Leave CI to me" (then give the user the two commands and the base to use);
- a free-text option to change something.

**Write it, then validate.** Run the project's CI linter if one is installed (`actionlint`, `circleci config validate`). If none is, say so in the report.

### 10. Report

List every file created or changed and anything skipped and why. If the check was installed, give the commands to run it locally, where it runs in CI, and what CI now enforces. [references/check.md](references/check.md) has the full list, if the user asks. Do not commit.

## Upgrading an earlier setup

An earlier version of this skill kept each record's status in a `## Status` section, and knew only one relation: superseded. Upgrading is a decision too, so it gets its own record, which revises the first ADR.

1. Copy [assets/adr.sh](assets/adr.sh) over the repo's `adr.sh`, keeping its `ADR_DIRS` line. With no `adr.sh` in the repo, copy it to `scripts/adr.sh` for now, and ask at the end whether to keep it (step 3).
2. Run `<script> --migrate`. It moves each `## Status` section into frontmatter, adds a `> Superseded by …` note under the title of each superseded record, writes both indexes, and names any record whose status it can't read. Convert those by hand.
3. Copy [assets/template.md](assets/template.md) over `<adr-dir>/template.md`.
4. In `<adr-dir>/README.md`, replace the "When to write one", "How to add one", "Statuses" and "ADRs are immutable" sections with the asset's, and add its "When a later decision changes an earlier one" section. Keep the team's own edits elsewhere. Then run 9c.
5. Write [assets/upgrade-adr.md](assets/upgrade-adr.md) as `<adr-dir>/<timestamp>-keep-each-adrs-status-and-relations-in-its-frontmatter.md`. On the first ADR, add `revised_by: [ADR-<its timestamp>]` to its frontmatter and the note `> Revised by [Keep each ADR's status and relations in its frontmatter](./<that file>) on <YYYY-MM-DD>: the status and the relations now live in the frontmatter, which is all a merged record may change.` under its title.
6. Replace the section from step 7 in the agent instructions, and the one from 9d, with the current assets.
7. Run `<script> --fix`, then the check, then `<script> --base <default-branch>`. The history check reads a record from an earlier setup as it was, so the conversion passes it.

## Gotchas

- `date` uses local time. That's fine: the timestamp only orders files and avoids collisions, it is not an audit trail.
- Do not seed ADRs for decisions you infer from the code ("uses PostgreSQL", "uses React"). Without the real context and alternatives, they are guesses dressed as records. Offer to write them with the user instead.
- Do not add a status column value that isn't in the frontmatter. The indexes mirror the files; the files are the source of truth. "extends", "supersedes" and the other reverse relations come from the other records' frontmatter.
- A superseded ADR keeps its file. Its frontmatter gets `status: superseded` and `superseded_by`, it gets a note under its title, and nothing else in it changes. It leaves `INDEX.md` and stays in `README.md`.
- A relation names a record that is accepted or later. While the new record is still `proposed`, the check refuses the relation on the earlier one: add it when the new record is accepted.
- With several folders in `ADR_DIRS`, only the first holds `INDEX.md`. The other folders' READMEs link to it with a relative path (`../../../../docs/adr/INDEX.md`), not `./INDEX.md`, or the link check fails.
- When a second folder goes into `ADR_DIRS` (an app, service or package with its own decisions), append [assets/agent-instructions-folders.md](assets/agent-instructions-folders.md) to the ADR section of the agent instructions. Replace `<unit>` and `<units>` with what the repo calls the things that own a folder, and `<adr-dir>` with the first folder. Without it, agents guess which folder a decision belongs in.
- Point agents at `INDEX.md`, never at `README.md`. The full log is for tracing how a decision changed, not for deciding what holds now.
- The indexes are regenerated from the files, not hand-merged. When two branches both add rows, resolve the conflict by regenerating.
- A formatter (Prettier) that pads the tables is fine: the check compares cells, not spacing.
- The check reads every `ADR-` followed by 12 digits and every `YYYYMMDDHHMM-<slug>` token in the repo as a citation, and every "ADR" followed by one to four digits as a numbered one. Write examples in docs with placeholders (`ADR-YYYYMMDDHHMM`), as the assets do, or the check will fail them.
- Two records with the same timestamp would share an ID, and the check fails them. Two branches that each add a record in the same minute both pass alone; the run after the second merge catches it, and the fix is a new timestamp on the record that isn't merged yet, or on the later one before anything cites it.
- `--base` takes the target branch, and the check compares with where the branch left it (`git merge-base`). The clone needs that much history: a depth-1 checkout fails with a message naming `git fetch --unshallow`. See [references/check.md](references/check.md#picking---base).
- A citation of a superseded or deprecated record fails in code, config and CI files, and only warns in prose (`.md`, `.txt` and the like). A comment in code is read as an instruction; a doc is read as history.
- `adr.sh` must stay portable: bash 3.2 (macOS), POSIX awk (BSD awk on macOS, mawk on Ubuntu), no gawk or GNU-only flags. After changing it, run `node --test adr-setup/tests/adr.test.mjs`, once with `ADR_TEST_BASH=/bin/bash` on macOS and once on Linux. Node is only the test runner.

## Further reading

- [Documenting Architecture Decisions](https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions), Michael Nygard
- [Architecture Decision Records](https://architecture-decision-record.github.io/): overview, templates, examples
- [ADR writing guide](https://github.com/architecture-decision-record/architecture-decision-record/blob/main/skills/architecture-decision-record-skill/reference/writing-guide.md)
- [Stale docs are prompt injection you wrote yourself](https://blog.codeminer42.com/stale-docs-are-prompt-injection-you-wrote-yourself/), the case for the check
