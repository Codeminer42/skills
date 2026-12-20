## Architecture Decision Records

Architectural decisions are recorded in `<adr-dir>/`. `<adr-dir>/INDEX.md` lists the ones that still stand; `<adr-dir>/README.md` lists every record, superseded and deprecated ones included.

- Before an architectural change (new dependency, data model, module boundaries, infrastructure, cross-cutting patterns), read `<adr-dir>/INDEX.md` and the relevant ADRs. Open `README.md` only to trace how a decision changed.
- Read a record's frontmatter and the notes under its title before acting on it. A later record may have revised or extended it, and the Status column names that record.
- Follow accepted ADRs. If a requested change conflicts with one, say so and stop for confirmation instead of silently breaking it.
- When your work makes a decision future developers will need the "why" for, or one that is architecturally significant, cross-team, or hard to reverse, write an ADR:
  - copy `<adr-dir>/template.md` to `<adr-dir>/$(date +%Y%m%d%H%M)-<decision-slug>.md`, naming the decision, not the topic;
  - keep `status: proposed` unless the user has agreed to it;
  - describe the real context and the alternatives considered, not generic pros and cons.
- Don't write ADRs for tiny, temporary, or already-documented decisions.
- Never edit a merged ADR's body. When a new decision changes an earlier one, make two additions to the earlier record, and nothing else:
  - the relation in its frontmatter, naming the new record by its file name without `.md`;
  - a note under its title, such as `> Extended by [<title>](./<file>.md) on YYYY-MM-DD: what it adds.`
- Pick the relation by asking whether the earlier record would still be right if read alone:
  - yes, all of it: `extended_by`, the new record only adds to it;
  - yes, but a detail, a consequence or a criterion is now wrong: `revised_by`;
  - only part of it: `partially_superseded_by`;
  - no: `superseded_by`, and set its `status: superseded`. Only this takes it out of `INDEX.md`.
- After adding an ADR or changing a frontmatter, regenerate both indexes from the files.
