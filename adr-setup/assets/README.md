# Architecture Decision Records

This folder is the project's decision log. Each file records one architectural decision: the context that led to it, the decision itself, and its consequences. Commits record *what* changed; ADRs record *why*.

## When to write one

Write an ADR when:

- future developers will need to understand the "why" behind what's being done;
- the decision is architecturally significant, cross-team, or hard to reverse.

Skip it when:

- the decision isn't architectural, or is tiny (minimal-risk, self-contained, single-developer);
- it's already fully covered by an existing standard, policy, or document;
- it's temporary: a workaround, a proof of concept, or an experiment.

An ADR is not a changelog and not a feature spec.

## How to add one

1. Copy `template.md` to `YYYYMMDDHHMM-<decision-slug>.md` (`date +%Y%m%d%H%M`).
2. Name the decision, not the topic: `use-postgresql-as-primary-database`, not `database`. If the name needs "and", split it into two ADRs.
3. Fill in Context, Decision, and Consequences. Start with `status: proposed`.
4. If it changes an earlier decision, record the relation on the earlier one (see below).
5. Regenerate the index below and [INDEX.md](./INDEX.md).

## Statuses

A record's status lives in its frontmatter, the block between the `---` lines at the top.

| Status | Meaning |
| --- | --- |
| `proposed` | Under discussion, not yet agreed. |
| `accepted` | Agreed and in effect. |
| `rejected` | Considered and turned down. Kept so nobody proposes it again blindly. |
| `deprecated` | No longer applies, with nothing replacing it. |
| `superseded` | Replaced by a newer decision, which `superseded_by` names. |

## When a later decision changes an earlier one

The earlier record says so in two places, and nowhere else.

**Its frontmatter** names the later record by its file name without `.md`, under one of four keys:

```yaml
---
status: accepted
extended_by: [YYYYMMDDHHMM-<later-decision-slug>]
---
```

**A note under its title** says when and why:

```markdown
> Extended by [<later title>](./YYYYMMDDHHMM-<later-decision-slug>.md) on YYYY-MM-DD: what it adds.
```

To pick the key, ask whether the earlier record would still be right if someone read it alone:

- **Yes, all of it:** `extended_by` ("Extended by"). The later record only adds to it.
- **Yes, but a detail is now wrong:** `revised_by` ("Revised by"). A consequence, a criterion or a detail changed.
- **Only part of it:** `partially_superseded_by` ("Partly superseded by").
- **No:** `superseded_by` ("Superseded by"), and set `status: superseded`.

Only a supersession takes a record out of [INDEX.md](./INDEX.md). An extended, revised or partly superseded record still decides something, so it stays, with its relations in its Status column.

## ADRs are immutable

Once merged, an ADR's body is not edited. Only its frontmatter and the notes under its title change, and they only grow:

- a relation or a note, once added, stays;
- the status only moves forward: proposed to accepted or rejected, accepted to deprecated or superseded, deprecated to superseded.

A changed mind gets a new record and a relation on the old one. Older code may still follow the earlier decision; the log explains why.

## Index

Every record ever written, with the relations between them. For the ones that still stand, read [INDEX.md](./INDEX.md).

Regenerate this table from the files rather than editing it by hand:

> Read every ADR in this folder (except `README.md`, `INDEX.md` and `template.md`), oldest first, and write a row for each: its date, a link to it, and its status. After the status, list each relation in its frontmatter ("superseded by", "partly superseded by", "revised by", "extended by"), then each relation another record holds to it ("supersedes", "partly supersedes", "revises", "extends"), each with a link, separated by "; ".

<!-- BEGIN GENERATED index: do not edit by hand; change the records, then regenerate it -->

| Date | Decision | Status |
| --- | --- | --- |

<!-- END GENERATED index -->
