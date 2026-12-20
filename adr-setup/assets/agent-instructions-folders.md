- Which folder takes an ADR. Ask in order; the first yes decides:
  1. Does it change one <unit>'s code or behaviour, and nothing another <unit> relies on? That <unit>'s folder.
  2. Does it change shared code, the tooling or CI, or a convention every <unit> follows? `<adr-dir>`.
  3. Does it change a contract between <units>? The folder of the <unit> that owns the contract. A <unit> that builds its own decision on top of it writes a second record in its folder, and the owner's record lists that one under `extended_by`.

  None of the three means it isn't an architectural decision: its reasoning goes in the commit message and the pull request description.
