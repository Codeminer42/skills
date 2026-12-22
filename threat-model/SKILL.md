---
name: threat-model
description: Write a threat model for a repository, kept in the repo next to the code. Maps what the system protects (assets), who from (actors), where trusted and untrusted data meet (trust boundaries) and every known threat, each with a stable ID, severity, status, STRIDE class and code citations, plus the numbered controls that counter them. Keeps the links between IDs, files, tests and ADRs in a JSON index, with a script that checks them in CI and checks that a pull request cites the IDs its files touch. Adds a section to AGENTS.md or CLAUDE.md. Threats inferred from reading code are marked To verify; nothing is fixed, accepted or committed. Use when asked to write, draft, bootstrap or update a threat model, migrate one to the standard format, map trust boundaries or the attack surface, do a STRIDE pass over a codebase, or add a threat model check to CI.
license: MIT
metadata:
  author: geeksilva97
  version: "3.0"
---

# Threat model

Writes `docs/threat-model.md`: one document that says what the system protects, who it protects it from, where its trust boundaries run, and which threats are known, and which controls counter them. Next to it, `docs/threat-model.json` indexes the IDs and the files, tests and ADRs each one links to. Then it wires both into the agent instructions and CI so they stay in use.

**The format is fixed.** Every project gets the same sections, the same first line on each threat and the same index, so people, agents and the check read any of them the same way. Don't adapt the format to the project.

A threat model is not an audit. An audit goes stale on the next pull request and nobody can cite it. This one lives in the repository, gives every threat an ID that never changes, and is updated by the pull requests that change the system.

An agent doesn't know where a system's trust boundaries are. It treats a database row as truth even when a system the team doesn't control wrote it, and it "simplifies" a check without knowing which threat the check exists for. The model gives people and agents the same map.

## What this skill does not do

- **It fixes nothing.** Each fix ships in its own pull request, later, reviewed like any change.
- **It accepts nothing.** Living with a threat is a business decision. Only people make it, in an ADR.
- **It doesn't attack anything.** It reads code and configuration. It never sends requests to a deployed environment, production or otherwise.
- **It doesn't commit.**

## Conventions the model follows

- **Stable IDs.** Assets `A1…`, actors `X1…`, boundaries `B1…`, threats `T1…`, controls `C1…`. An ID is never reused or renumbered. A fixed threat stays in the document with its status changed.
- **Statuses:**
  - **Open:** real today, no decision taken.
  - **To verify:** inferred from reading the code. Needs a check against a running environment.
  - **Mitigated:** fixed. The entry says by what.
  - **Accepted:** the team lives with it. The entry cites the ADR that says why.
- **Where the fix lives:** **Here** (this repository can fix it alone) or **Outside** (another system, or hosting and cloud configuration this repository can't see, owns the fix; this repository can only contain it). Pick the project's own name for "here", such as "Portal" or "API", and use it everywhere the template says `<Here>`. A threat can be both. Write "Outside, contained by the Portal" when another system owns the fix and this one can only limit the damage, and "Portal and Outside" when both have to change.
- **Every threat cites evidence**: the files and functions involved. A threat with no citation is a guess and doesn't go in.
- **Links live in the index, reasoning in the document.** Every change to an ID or a link starts in `threat-model.json`. The script writes what the Markdown repeats from it: headings, first lines, **Countered by**, **Counters**, tests and order.
- **Every control says where it stops.** "The Host allowlist defends against DNS rebinding. It doesn't stop a client that can reach the port, because that client sets Host freely." This honesty is what makes the model useful.

## Flow

Track progress with these steps, in order. Steps 3 and 4 feed each other: the mapping raises premise questions, and the premise decides what matters in the mapping. Agree what you can first, map, then bring the new questions back to the user before step 6. Mapping raises many questions. Bring back only the ones that would change a boundary, an actor or a severity. Turn the rest into **Verify** lines on the threats they belong to.

### 1. Detect an existing model

Look before creating anything (skip `node_modules`, `vendor` and other dependency folders):

- files: `docs/threat-model.md`, `docs/threat-model.json`, `THREAT_MODEL.md`, `threat-model.md`, `docs/security/*`, anything named `*threat*`;
- a `## Threat model` (or similar) section in `SECURITY.md` or `docs/security.md`;
- mentions of "threat model" in `AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md`, ADRs and docs.

**If a model exists in another format, don't replace it.** Tell the user where it is and stop, unless they asked to update it. Then follow [Updating a model](#updating-a-model) in the format it already has.

**If it is this skill's format** (numbered controls and a `threat-model.json` with a `controls` list), go to [Updating a model](#updating-a-model).

**If it is an older format of this skill**, offer to migrate it: see [references/check.md](references/check.md#moving-an-older-model-to-this-format). The older formats are threats with statuses and no numbered controls, with or without an index, and design-level threats with a separate findings file.

A mention with no document means the model was intended but never written. Continue, and carry what the mention says into step 2.

### 2. Check where the document will be read

A threat model is also a map for an attacker. Check whether the repository is public: `gh repo view --json visibility`, or the remote's host and the user's answer.

**If it is public**, stop and ask before writing open threats into it. Offer:

- write only the premise, assets, boundaries, controls and out-of-scope sections in the repository, and keep open threats in a private place the user names. Keep them out of the index and out of each control's `counters` too, and number them so their IDs stay free;
- write it all locally without committing, for the user to decide;
- write it all in the repository (only if the user says the threats are already public or fixed).

For a private repository, continue.

### 3. Agree the premise with the user

The premise comes from people, not from the code. Everything else in the model follows from it. Read the README, `AGENTS.md` or `CLAUDE.md`, product docs and ADRs first, so you can propose an answer instead of asking an empty question. Then ask, with the structured question tool (`AskUserQuestion` in Claude Code) or in chat:

- **Scope.** Which apps and services in this repository are in scope?
- **Neighbours.** Which systems outside this repository read or write the same data, or receive commands from it? Which of them does the team control?
- **Exposure.** Is it on the open Internet, an internal network, a single machine?
- **Tenancy.** One customer per deployment, or several sharing one?
- **What hurts most.** What would the client least want to lose: money, physical control of devices, personal data, one tenant seeing another, uptime?

Propose your reading of each from what you read, and let the user correct it. Don't continue on an unconfirmed premise. If the user can't answer something, write it in the premise as an open question.

**A neighbour that writes this system's data is untrusted**, even when it is "ours". Say so in the premise: _"treat its rows as input, not truth"_.

### 4. Map the system

Read the code to find every place where data crosses from one trust level to another. When the agent can run subagents, split the mapping by area and run them in parallel. Each one returns findings with file and function citations.

[references/mapping-checklist.md](references/mapping-checklist.md) lists what to look for in each area:

- **entry points:** routes, webhooks, sockets, jobs, scheduled tasks, CLIs, admin panels;
- **authentication and sessions:** guards, tokens, cookies, password reset, invitations;
- **authorization:** where permissions are checked, and every early return that skips the check;
- **data stores:** what each holds, and who else writes it;
- **outbound integrations:** payment, devices, email, storage, third-party APIs, and how each one authenticates;
- **files and media:** uploads, signed links, who can read what;
- **secrets and configuration:** where they come from, and who else can read them;
- **build and deploy:** CI, package registries, action pinning, deploy targets;
- **logging and audit:** what is recorded for security-relevant actions, and who can change it.

Use four to six subagents, combining small areas (secrets with build and deploy, logging with data stores). The areas overlap, so the same finding will come back from several of them; that is expected, and step 6 merges them.

Give every subagent the same brief: [references/subagent-brief.md](references/subagent-brief.md), with the premise and its area filled in. It fixes the shape of what comes back. Without it, each subagent numbers its own threats and proposes its own severities, and reconciling six such reports costs more than the mapping.

**Check what comes back before using it.** Subagents return confident citations, and some are wrong. Before step 6, open the cited code yourself for every candidate that could be High, and for every candidate you plan to merge into a chain.

### 5. Name the assets, actors and boundaries

From the premise and the mapping:

- **Assets (`A1…`)**, ordered by the harm their loss does. Say in one line why each one matters.
- **Actors (`X1…`)**: anonymous Internet, each kind of signed-in user, another tenant, each kind of staff, a compromised staff account, each neighbouring system, a network peer, the supply chain. Keep the ones that apply.
- **Boundaries (`B1…`)**: one per crossing. For each, say what crosses it and what checks it. Draw an ASCII diagram when there are more than three. Keep it to one screen: group crossings that share a channel and a check (all browser traffic, all calls to one cloud provider) into one boundary.

### 6. Find the threats

Walk each boundary with STRIDE (Spoofing, Tampering, Repudiation, Information disclosure, Denial of service, Elevation of privilege). For each actor that can reach the boundary, ask what it could do to each asset behind it.

For every threat you keep:

- cite the evidence: files, functions, configuration;
- name the boundary, the STRIDE class and the assets;
- propose a severity with the rubric below. Say it's a proposal;
- set the status (see below);
- say where the fix lives;
- end with **Mitigation options**, and add a **Verify** line for whatever part the code doesn't show.

**Status.**

- **Open** when the code shows the harm, even if part of it depends on something outside. Put the outside part in a **Verify** line.
- **To verify** when the harm depends entirely on configuration, deployment or behaviour the code doesn't show.
- **Mitigated** only with the evidence of the fix.
- **Never decide Accepted yourself.** If an existing ADR already accepts the risk, check its assumptions. When they still hold, the threat is **Accepted** and cites that ADR. When one broke (a control it relied on was never built, a later ADR contradicts it), the threat is **Open**, and the entry says which assumption broke.

**Severity.** High means "the team would stop a release for this". A first model rarely has more than five or six. Rate the harm, then how easy it is to reach:

| Harm to the asset                                                                          | Anyone, or any signed-in user | A specific role, a neighbour, or a network position | A compromised account, or several unlikely steps |
| ------------------------------------------------------------------------------------------ | ----------------------------- | --------------------------------------------------- | ------------------------------------------------ |
| Physical harm, money moved, sensitive personal data, one tenant reaching another, takeover | High                          | High if the code shows it; Medium if To verify      | Medium                                           |
| Data of one tenant, an account, the audit trail, availability of a core flow               | Medium                        | Medium                                              | Low                                              |
| Hygiene: missing hardening, noise, cost                                                    | Low                           | Low                                                 | Low                                              |

Harm with no attacker (a double charge when a dependency is slow, data lost on a retry) is rated like the middle column.

Rank a **To verify** threat by what the evidence makes likely, not by its worst case. Write the worst case in the entry ("High if the port is reachable from outside"), so the team can raise it when the check confirms it.

**Merge.** Apply these in order. The first one that applies decides.

1. **Same root cause, or same fix:** one threat, whatever the actors. An email change with no proof is one threat, even if both a session thief and an operator squatting a staff address use it.
2. **Same actor completes the harm through them:** one threat. "Staff can sign in to the customer app" and "staff bypass permission checks" are one: together they are the harm, and splitting them hides the chain.
3. **Otherwise**, keep them separate and cross-reference the IDs when one feeds the other.

**Aim for a model people read.** A first model of a real product usually holds 10 to 20 threats. If you have many more, you are listing findings, not threats: merge findings that share a root cause or a fix, and fold small hygiene items into one Low entry per area ("Account security baseline", "Build hardening"). Every finding stays in the evidence bullets of the threat it belongs to. Still too many? Fold denial-of-service and hygiene findings first, then Medium threats that share an asset and a boundary.

**Number them.** Order by severity. Within a severity, put Open before To verify, then order by the highest-ranked asset the threat names. Then number. Numbers are permanent from now on.

### 7. List the controls

Record the defences that already work, with citations, grouped by area (sessions, credentials, tenant isolation, input validation, files, headers…). Number them `C1…` in the order of the document. For each:

- say what it stops and where it stops;
- list the threats it counters. A control can limit a threat that is still Open: the threat's evidence says what gets past it;
- keep one defence per entry. "Sessions" is an area; "a password change ends every other session" is a control.

This section is what stops a later change from weakening a defence without anyone noticing. Don't skip it because it has no findings.

### 8. Write the document

Copy these into `docs/` (or `doc/` if the repo has `doc/` and no `docs/`):

- [assets/threat-model.json](assets/threat-model.json), the index, and [assets/threat-model.schema.json](assets/threat-model.schema.json);
- [assets/threat-model.md](assets/threat-model.md), the document.

Copy [assets/threat-model.mjs](assets/threat-model.mjs) to `scripts/threat-model.mjs` (or `script/` or `bin/`, if the repo uses one of those instead). In the copy, set the constants under "Edit these for the project": the docs folder, the guide files, the ADR folders with their prefixes, and the fix command. Change nothing else.

Fill in the index first. [references/check.md](references/check.md#the-index) describes each field and how to choose `paths`. Then run the script with `--fix`, which writes a heading or a line for every entry, and write the prose under each. Keep the section order. Link the project's glossary, capability map and ADR index from the intro when they exist.

Cite decisions by the ID the project's ADRs use. Cite code by path, relative to the app root, and say which root in the intro. In a repository with several apps, cite from the repository root.

### 9. Add the agent-instructions section

Pick the target file:

| Repo has                            | Edit                                       |
| ----------------------------------- | ------------------------------------------ |
| `CLAUDE.md` that imports `@AGENTS.md` | `AGENTS.md`                                |
| only `AGENTS.md`                    | `AGENTS.md`                                |
| only `CLAUDE.md`                    | `CLAUDE.md`                                |
| both, no import between them        | ask the user which one (or both)           |
| neither                             | ask the user which file to create          |

Use the file at the repository root. Nested `apps/*/CLAUDE.md` or `AGENTS.md` files are for app-level rules.

Add [assets/agent-instructions.md](assets/agent-instructions.md) at the end of the file, replacing the placeholders. Keep its two `GENERATED` lines as they are: `--fix` writes the boundary table between them. If the file ends in blocks a tool generates (marked by comments such as `<!-- BEGIN … -->`), insert the section before them. If the premise names neighbours that write this system's data, keep the sentence about them and name them. Otherwise remove it.

**Run the script with `--fix`.** It must pass with no problems.

**Run the repository's own checks on every file you wrote.** Formatters (`prettier --check`), markdown linters, and doc checks such as an ADR checker that validates citations and links. The model cites many ADRs and paths, so expect a failure or two. Fix what fails in the files you wrote, then run the script again: a formatter must not undo what `--fix` writes.

### 10. Wire the check in

**CI.** Find what runs CI, read the pipeline, and draft the job in its style, to the requirements in [references/check.md](references/check.md#wiring-it-into-ci). Show the exact change with the question tool and ask before writing it. Offer to add it as shown, or to leave CI to the user. With no CI, ask whether the check stays local.

In a Node project, also add `threat-model:check` and `threat-model:fix` to the root `package.json` scripts.

**The hook.** Ask whether to add the [Claude Code hook](references/check.md#the-claude-code-hook), which shows the agent a file's boundaries, controls and threats before it changes the file. It is optional: the agent instructions already ask for the lookup, and the hook makes sure it happens. It changes `.claude/settings.json` for the whole team.

### 11. Offer an ADR

If the repository keeps ADRs, offer to write one that records the decision to keep a threat model in the repository, with stable IDs, an index checked in CI, acceptance through ADRs, and the same-PR rule. Follow the repository's own ADR format and naming. Status **Proposed**: the team accepts it in review.

If the repository has no ADRs, mention that accepting a threat needs one, and that the `adr-setup` skill sets them up.

### 12. Report

- every file created or changed;
- the count of threats by severity and status, and of controls;
- each **High** threat in one line, and whether any control counters it;
- every **To verify** threat, with what to check;
- the open questions from the premise;
- whether the check runs in CI and whether the hook was added;
- what the user should do next: read every threat against the cited code, agree the severities with the team, and open one task per fix.

Do not commit.

## Updating a model

When the model already exists, change the index first, run `--fix`, then write the prose:

- **Keep every ID.** Add new entries with the next free number. Never renumber, even if severities changed.
- **A threat that is fixed** turns **Mitigated**, and the entry says by what (commit, PR, file). Its `paths` become the files that keep it closed, its `tests` name the tests that show it, and a control counters it. Keep the entry.
- **A To verify threat** turns **Open** or **Mitigated** only with the evidence for it.
- **A control that changes** keeps its `paths`, its `counters` and where it stops true.
- **A new route, integration, shared table or neighbour** adds or extends a boundary.
- **When a dependency is retired**, revisit every threat whose fix lives outside.
- **Never change a status to Accepted.** Point the user to an ADR instead.

Report what changed, by ID.

## Gotchas

- **Don't write secrets into the model.** Cite the environment variable or the file that holds a secret, never its value. The same goes for internal hostnames and customer data seen in fixtures or seeds. When the threat *is* a credential in the repository (a seeded account, a committed key), cite the file and the function that holds it, and leave out the login and the secret. Leave out the names of the client's partners, suppliers and customers too: "an external manufacturer" says enough.
- **Frontend checks are not controls.** A button hidden from a role protects nothing if the route behind it doesn't check the permission. Check the server for every permission the UI enforces. On one project, most declared permissions were never checked by the server.
- **Look for early returns in authorization.** An `if (user.isAdmin) return next()` before the permission check makes every admin hold every permission, in every tenant. Then check which roles count as "admin".
- **Shared databases make neighbours into writers.** If another system writes a table this one reads, every field in it is input. That includes flags such as `is_admin`, statuses, and amounts.
- **Two records can each be right and together be wrong.** An early ADR that assumes all staff are trusted and a later one that adds narrow staff roles conflict. Read the ADRs about auth and roles together.
- **"Internal network" is not a control.** Say what stops a peer on that network, or say that nothing does.
- **Don't verify against production.** A To verify threat says what to check. A person checks it, in an environment they are allowed to test.
- **The model is only as true as the last pull request that touched it.** The script checks links, never whether an entry is right. Reviewers do that, which is why the agent-instructions section asks every boundary-crossing change to cite IDs.

## Further reading

- [Threat Modeling Manifesto](https://www.threatmodelingmanifesto.org/)
- [OWASP Threat Modeling Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Threat_Modeling_Cheat_Sheet.html)
- [STRIDE threat classes](https://learn.microsoft.com/en-us/azure/security/develop/threat-modeling-tool-threats)
- [ai-memory threat model](https://github.com/akitaonrails/ai-memory/blob/main/SECURITY.md#threat-model), a short example: premise, in scope with where each control stops, out of scope
