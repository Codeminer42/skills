---
status: accepted
---

# Record architecture decisions with ADRs

## Context

Decisions about this system get made in meetings, chat threads, and pull request comments. Months later nobody remembers why a library was picked, why a module is split the way it is, or why an obvious alternative was rejected. The team either rediscovers the reasons the hard way or reverses the decision without knowing it was deliberate.

Coding agents make this worse: they start every session with no memory of past discussions, so an unwritten decision doesn't exist for them. They will "fix" code that was shaped on purpose.

Commits and changelogs record *what* changed, not *why* one option won over the others.

## Decision

We will record architectural decisions as Architecture Decision Records in `<adr-dir>/`:

- One decision per file, named `YYYYMMDDHHMM-<decision-slug>.md`. Timestamps instead of sequence numbers so parallel branches don't collide.
- Each record's ID is `ADR-` and its timestamp (`ADR-YYYYMMDDHHMM`). Code, docs, pull requests and other records cite it by that ID.
- Each ADR follows `template.md`: frontmatter with its status, then Context, Decision, and Consequences split into Positive and Negative.
- Statuses: proposed, accepted, rejected, deprecated, superseded.
- A later decision that changes an earlier one is named on the earlier record: a relation in its frontmatter (superseded, partly superseded, revised or extended by) and a note under its title.
- ADRs are immutable. Once merged, only the frontmatter and the notes under the title change, and they only grow. A changed decision gets a new ADR.
- Two indexes, regenerated from the files: `INDEX.md` lists the ADRs that still stand, and `README.md` lists every ADR, superseded and deprecated ones included.
- The project's agent instructions tell agents to read `INDEX.md` before architectural changes and to propose an ADR when they make a significant decision. A replaced decision stays out of their way, and its file stays in the log.

Write an ADR when a change settles a choice someone could undo without knowing why: a real alternative was rejected, the code will look odd without the reason, it sets a rule future code has to follow, or it changes a contract other code relies on. What a change did goes in the commit message and the pull request description, plans go in the issue tracker, and how to run something goes in the README.

## Consequences

**Positive**

- New people and agents can learn why the system looks the way it does, and settled debates stay settled.
- Reviewers can check changes against accepted decisions.

**Negative**

- Writing an ADR adds a step to significant changes, and someone has to keep the relations current.
- The log is only useful if it stays selective. Trivial entries make it as hard to use as having none.
- Decisions made before this ADR are not recorded. They get ADRs when someone with the context writes them, not by guessing from the code.
