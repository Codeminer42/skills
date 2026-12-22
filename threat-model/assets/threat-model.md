# Threat Model

> What <system> protects, who it protects it from, where the trust boundaries run, and which threats are open, accepted or mitigated. The model covers <apps and services in scope>, and every system they trust. <Neighbour> is not in scope as a target; it is in scope as a neighbour that <writes the same data / receives the same commands>.
>
> Every asset, actor, boundary, threat and control has a stable ID (`A1`, `X1`, `B1`, `T1`, `C1`). Cite threats by ID in pull requests, reviews and ADRs. An ID is never reused: a threat that is fixed stays here with its status changed. <Words are defined in <glossary>; capabilities in <capability map>; decisions are cited by ID (<ADR index>).> Paths are relative to <root>. [`threat-model.json`](threat-model.json) is the index: it holds the IDs and every link between them.

**Status:** **Open** — real today, no decision taken. **Accepted** — an ADR records why we live with it. **To verify** — inferred from code, needs a check against a running environment. **Mitigated** — fixed; the entry says by what.

**Where the fix lives:** **<Here>** — this repository can fix it alone. **Outside** — the fix belongs to <the systems that own it>, or to hosting and cloud configuration this repository can't see; this repository can only contain it.

# The premise

What kind of system this is, who is trusted, and what it shares with systems it does not control.

So the model treats <neighbours> as **untrusted neighbours that write this system's data**, not as internal components.

Open questions: <what the team could not answer yet>.

# Assets

Ordered by the harm their loss does.

- **A1 — <asset>.** Why losing it hurts.

# Actors

- **X1 — Anonymous internet.** What it reaches.

# Trust boundaries

```
<small diagram of the boundaries>
```

- **B1 — <from> to <to>.** What crosses it and what checks it.

# Threats

Ordered by severity, then status, then ID. Each heading, first line, **Countered by** line and list of tests is written from the index by `<fix>`. The rest is written by hand.

## T1 — <one sentence that states the harm>

**High · Open · <Here>** · B1 · Spoofing · A1

- Evidence, with the files and functions involved.
- **Countered by:** C1.
- **Mitigation options:** what would fix or contain it.
- **Verify:** what the code doesn't show, what to check, and where. (Omit when the code shows it all.)

<!-- Guidance, delete it. First line: High, Medium or Low; Open, To verify, Mitigated or Accepted; <Here>, Outside, "<Here> and Outside" or "Outside, contained by <Here>". For a fixed threat, replace the last two lines with "**Mitigated by:** the change that fixed it", and list its tests in the index. For an accepted one, with "**Accepted in:** the ADR, and what would make the team revisit it". -->

# Controls

What stops the threats today, so changes do not weaken it unknowingly. Grouped by area. Each control cites the code that implements it and says where it stops. The **Counters** list is written from the index.

## <Area, such as Sessions>

- **C1 — <control>.** What it does, in `<path>` (`<function>`). Stops <what>. Doesn't stop <what>. **Counters:** T1.

A control this repository can't see says so: _Outside: not visible from this repository_.

# Out of scope

What this system does not defend against, and why.

# Keeping it true

Every change to an ID or a link starts in `threat-model.json`. Then `<fix>` writes what follows from it here and in <guide>, and `<check>` fails on a link that does not hold.

- **Add a threat.** Add its entry with the next free ID, run `<fix>`, then write what goes wrong and where in the code under its new heading.
- **Mitigate a threat.** In the pull request with the fix, set its `status` to `Mitigated`, point `paths` at the files that keep it closed, and list under `tests` each test that shows it. Add the control that closed it, or add the threat to the `counters` of an existing one. Run `<fix>`, then say what closed it. The entry stays.
- **Accept a threat.** Write the ADR that says why we live with it, set `status` to `Accepted`, cite the ADR under `decisions`, and run `<fix>`.
- **Add or change a control.** Keep its `paths` and `counters` true in the same pull request. A change that weakens one says so in the description.
- **Add a boundary.** A new external system, inbound route or shared table adds a boundary or extends one, in the same pull request that brings it.
- **Retire an entry.** When a feature is removed, take its entries out of the index and the sections above, and list their IDs under a `# Retired` heading at the end, with the reason. No ID is reused. A fixed threat is not retired: it stays, Mitigated.
- **Retire a dependency.** Revisit every **Outside** entry.

A pull request that crosses a boundary (`B1`–`B?`), or changes a control, names the IDs it touches in its description. <CI asks for them, but it matches files, not what a change does.> A reviewer who sees a boundary crossed with no ID asks for one.
