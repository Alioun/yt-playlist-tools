## Agent skills

### Issue tracker

Issues live as local markdown files under `.scratch/<feature>/`. See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

When the code moves on from an ADR, a new ADR records the new decision and lists the old approach under Considered options, and the old ADR is deleted. Any ADR that fails the bar in `docs/agents/domain.md` is deleted too.

## Developer checks

Run `bun run check:build` before pushing. For one English Perchling diagnostics report, run `bun run diagnose < report.txt` locally. See [Tests and CI](docs/development/testing-and-ci.md) for the Music browser check and how to read the summary.
