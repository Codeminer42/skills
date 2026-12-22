# Codeminer42 Skills

A collection of [Agent Skills](https://agentskills.io) by [Codeminer42](https://codeminer42.com) — reusable capabilities that help AI coding agents perform specialized tasks more effectively.

## Available Skills

| Skill | Description |
|-------|-------------|
| [adr-setup](./adr-setup/) | Set up Architecture Decision Records in a repository: ADR folder, template with the status in frontmatter, a generated full-log README and an INDEX.md of only the decisions in effect, a first ADR, and agent instructions that point agents at INDEX.md so they check existing decisions and record new ones. A later decision supersedes, partly supersedes, revises or extends an earlier one, named in the earlier record's frontmatter and shown both ways in the indexes. Optionally adds a check (one bash script, also wired into package.json scripts in Node projects) and writes the job for the project's own CI, so CI fails on a stale index, relations without notes, dead links in agent instructions, citations of records that don't exist, and any edit to a merged record outside its frontmatter and notes. |
| [capability-map](./capability-map/) | Draft a capability map of the client's domain: one page with every capability's language, what it owns, its contracts, who acts, what it is not, where its code lives, its ADRs and state. Builds it from the client's documents as well as the code, keeps the client's words, records disagreements and ends with questions for the team and the client. Adds a generated capability table to the agent instructions, and optionally a bash check that fails CI on a stale table, a broken entry or a glossary term no capability speaks. |
| [review-that-runs](./review-that-runs/) | Review a pull request by running it: detects the forge and stack, isolated worktree, the project's own CI gates, the app driven in a real browser for frontend changes with a marked screenshot or a short video for each visual finding, every finding verified and written to a local notes file, worktree and containers removed afterwards. Posts nothing to the code host. |
| [sherlock](./sherlock/) | Autonomous investigation loop for finding and fixing performance issues, flaky tests, memory leaks, and reliability problems. |
| [threat-model](./threat-model/) | Write a threat model kept in the repository: premise agreed with the team, assets, actors, trust boundaries, every known threat with a stable ID, severity, status, STRIDE class and code citations, and the numbered controls that counter them. A JSON index links each ID to its files, tests and ADRs, and a script checks the links in CI and that a pull request cites the IDs its files touch. Inferred threats stay To verify; fixes nothing, accepts nothing, commits nothing. |
| [user-qa](./user-qa/) | Manual QA of a pull request played like a real user: logs in as each role the PR names, plays every scenario from a JSON file with Playwright (video with a visible cursor, screenshots), and publishes a page with the step-by-step guide teammates can read and replay with one command. Works against the running local stack or the branch built in a scratch worktree. |
| [privacy-assessment-rails](./privacy-assessment-rails/) | Assess a Rails app's full codebase for compliance with privacy laws, like GDPR and LGPD. |
| [privacy-by-design-rails](./privacy-by-design-rails/) | Privacy-by-design patterns for Rails features that handle personal data — encryption, consent flows, DSAR endpoints, anonymization, and compliance with privacy laws like GDPR and LGPD. |
| [privacy-review-rails](./privacy-review-rails/) | Review uncommitted or recently changed files for privacy-by-design rule violations (based on privacy laws like GDPR and LGPD) before committing. |

## Installation

Install all skills from this repository:

```bash
npx skills add Codeminer42/skills
```

Install a specific skill:

```bash
npx skills add Codeminer42/skills --skill skill-name
```

### Manual Installation

For Claude Code, copy a skill directory directly:

```bash
cp -r skill-name/ ~/.claude/skills/
```

## What Are Agent Skills?

Skills are folders of instructions, scripts, and resources that AI agents can discover and use to perform better at specific tasks. They follow the open [Agent Skills specification](https://agentskills.io/specification) and work across compatible agents including Claude Code, GitHub Copilot, Cursor, and others.

Each skill contains at minimum a `SKILL.md` file with YAML frontmatter (name and description) followed by markdown instructions.

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md) for guidelines on creating and submitting new skills.

## License

This project is licensed under the MIT License. See [LICENSE](./LICENSE) for details.
