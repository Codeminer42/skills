
### The ADR check

`<check>` checks the records, their frontmatter and relations, both indexes, the links in every file agents read, and every place code, docs or a pull request's description cite a record. CI runs it on every pull request; run it before pushing.

- `<new>` creates a record from the template and adds it to both indexes.
- `<index>` regenerates both indexes after a status or relation changes. Don't edit them by hand.
- Cite a record by its ID: `ADR-` and the timestamp its file name starts with (`ADR-YYYYMMDDHHMM`), as the indexes show it. Never by a sequence number. The check fails a citation that names no record. A citation of a superseded or deprecated record fails in code and warns in docs: it points at a decision that no longer stands.
- Every relation needs its note under the title, and every note that says "Extended by", "Revised by", "Partly superseded by" or "Superseded by" needs its relation.
- Once a record is merged, the check allows changes only to its frontmatter and the notes under its title. Relations and notes only grow, and the status only moves forward:
  - proposed → accepted or rejected
  - accepted → deprecated or superseded
  - deprecated → superseded
- An accepted record whose Decision names a repository path that no longer exists warns. Fix it with a new record that revises the old one, not by editing the old one.
