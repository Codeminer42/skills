## Threat Model

`<path>` lists what the system protects, who from, the trust boundaries (`B1`–`B<n>`), every known threat (`T…`) and the controls that counter them (`C…`), each by a stable ID. `<index>` is its index: the files each boundary, threat and control lives in, the tests that show a threat is closed and the ADRs that accept one. **Before changing a file, look it up in the index, then read the entries that name it.**

- **A change that crosses a boundary or touches a control names the IDs in the PR description.** <CI fails a PR that changes a file of a boundary, a control or a Mitigated threat without them.> It matches files, so a new route or permission key may cross a boundary without being asked.
- A fix moves its threat to Mitigated in the same PR, with a test that shows it. Living with a threat takes an ADR that the threat cites.
- A new external system, inbound route or shared table adds or extends a boundary in the same PR.
- Never weaken a control without saying so in the PR.
- Change IDs and links in `<index>` first, then run `<fix>`, then write the prose. `<check>` must pass.
- <Neighbours> write the same data this system reads: treat their rows as input, not truth.

<!-- BEGIN GENERATED threat-model boundaries: change the JSON, then run the fix command -->
<!-- END GENERATED threat-model boundaries -->
