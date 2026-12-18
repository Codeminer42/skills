---
name: adr-review
description: Review an architecture decision record in <adr-dir>/ against the code that implements it, the ADR rules and template, the sources it relies on, and a first-time reader, with independent subagent passes; verify every finding, then propose changes one at a time. Use when asked to review, validate, check or proofread an ADR, to check whether an ADR matches the implementation, or before opening a pull request that adds or changes one.
argument-hint: "[ADR path] [commits, PRs or paths that implement it]"
---

# adr-review

The ADR check, if the project has one, checks a record's form; this checks its content. The rules live in the ADR section of the agent instructions and in the comments of `<adr-dir>/template.md`. The passes read them there: never restate them here, or the two drift apart.

## Input

- **The record**: a path in `<adr-dir>/`. Without one, take the records the branch adds or changes against the default branch.
- **The implementation**: the commits, PRs or paths that carry the decision. Without them, look for code citing the record (`git grep <record-name>`) and for commits that touch its distinctive terms (`git log -S`). If that finds nothing, ask.
- A merged record can only change its Status. Review it anyway, and present text findings as input for a record that supersedes it.

## Passes

Run each pass as its own subagent, in parallel. Give each the record's path, its sources and its question, never your reading of the record or another pass's findings: a pass handed a conclusion tends to confirm it. Each pass reports, per finding, the record's line quoted, the evidence (`file:line`, commit or URL) and a one-line wording, and says "unverifiable" instead of guessing.

1. **Implementation.** Read the implementing commits and the current code, in every service they touch. Report claims the code contradicts or doesn't support, then deliberate behavior the record leaves out, which a later change could remove by mistake. List the most important first.
2. **Rules.** Read the ADR section of the agent instructions, the template's comments and `<adr-dir>/INDEX.md`. Report each place the record breaks them, and any standing record it conflicts with or should supersede.
3. **Sources.** For each claim about a standard, a vendor's behavior or a law, read the source itself, not from memory: the standard's own data, the vendor's page for the exact product, on the web if needed. Report claims stronger than their source or contradicted by it, and legal conclusions the record draws without one.
4. **Reader.** Read only the record, as someone new to the project. Report what they would misread or not follow: an unclear reference, broken grammar, jargon, sections that contradict each other.
5. **Title.** Read only the record. Say whether the title names the decision the Context asks for and every alternative answers differently. If it doesn't, propose up to three titles.

Skip the Sources pass when the record relies on no outside source. Five passes is a heavy run: offer it before a pull request, not after every edit.

## Verify

Check every finding against its evidence yourself before showing it: a wrong finding comes back as confident as a right one. Drop the ones that don't hold, each with a one-line reason. List problems outside the record, such as a bug in the code or a stale doc, separately for the user: report them, don't fix them, and don't write them into the record.

## Present

- List the findings that hold, most important first: the quoted line, the evidence, the proposed wording.
- Ask the user for what only they know, such as why an option was rejected. Never fill that gap with a guess.
- Apply findings one at a time, as the user accepts them. After each, run the ADR check named in the agent instructions and the project's markdown lint, if it has them.
- Once the accepted changes are in, run the Reader and Title passes again on the new text: edits shift meaning, and the title may no longer fit.
- Never commit.

## Example

One finding as presented, after verification:

> **The retention period doesn't match the code.**
> Record: "Uploaded files are deleted after 30 days."
> Evidence: `app/jobs/purge_uploads_job.rb:12` deletes files older than 90 days; commit `a1b2c3d` changed it from 30.
> Proposed: "Uploaded files are deleted after 90 days."

## Gotchas

- The Reader and Title passes reopen points the user already settled, such as a title chosen on purpose. Drop those during verification instead of asking again.
- Findings add text. When the check warns on length, prefer a rewording to a new sentence, and leave out what the pull request already says.
