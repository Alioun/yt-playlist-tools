# Localization fixtures

`scripted.ts` substitutes positional values into the English catalogue and supplies expanded pseudo text. `run.bun-test.ts` checks the complete deterministic transcript. `check-catalogue.ts` validates shipped locales, placeholders, parameter metadata, emphasis and feedback keys.

## Checks

`bun run compile` checks the TypeScript sources. `bun run test:fixtures` runs the executable gates registered in `tools/fixtures/gates.ts`.

The suite runs `qualification.bun-test.ts`, `run.bun-test.ts`.

[`run.bun-test.ts`](run.bun-test.ts) imports `run.ts` and checks its records.
