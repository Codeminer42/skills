---
status: accepted
---

# Keep each ADR's status and relations in its frontmatter

## Context

The log was set up with each record's status in a "## Status" section. The only way for a later record to change an earlier one was to supersede it.

That left most changes with nowhere to go. A record that only adds to an earlier decision, or corrects one detail of it, could not say so. The earlier record either kept reading as unchanged, or was superseded while most of it still held.

The immutability rule said only the status changes. So there was no room on the earlier record to point at the later one.

## Decision

We will keep each record's status, and the later records that changed it, in its frontmatter:

- Each record opens with frontmatter: its status, and the later records that changed it, under `superseded_by`, `partially_superseded_by`, `revised_by` or `extended_by`.
- Each relation also gets a note under the earlier record's title, naming the later record, its date and why.
- Once merged, a record changes only in its frontmatter and those notes. Relations and notes only grow, and the status only moves forward.
- The indexes are generated from the frontmatter. A record's Status column lists its relations both ways: "extended by", and "extends" on the later record.
- The existing records were converted in place: each "## Status" section moved into the frontmatter, and nothing else in them changed.

## Consequences

**Positive**

- A record that is extended or revised stays in the index of decisions in effect, and says what changed it.
- The indexes can't fall behind the records: they are generated from them.

**Negative**

- Writing a later decision now takes one more step: the relation and the note on the earlier record.
- Picking the relation is a judgment call. The folder's README says how to choose.
