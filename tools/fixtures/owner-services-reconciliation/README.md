# Owner services reconciliation

The consumer composes the canonical owner, Accounts and Tabs through deterministic native ports. The suites compare complete independent expectations in `expected.json` and exercise owner service behavior.

## Checks

`bun run compile` checks the TypeScript sources. `bun run test:fixtures` runs the executable gates registered in `tools/fixtures/gates.ts`.

The suite runs `consumer.bun-test.ts`, `owner.bun-test.ts`.

[`consumer.bun-test.ts`](consumer.bun-test.ts) imports `run.ts` and checks its records.
