# Account label verification fixture

`run.ts` drives the real Accounts service, canonical owner and Tabs through deterministic native job and storage ports. `consumer.bun-test.ts` compares the complete records with `expected.json`.

## Checks

`bun run compile` checks the TypeScript sources. `bun run test:fixtures` runs the executable gates registered in `tools/fixtures/gates.ts`.

The suite runs `consumer.bun-test.ts`.

[`consumer.bun-test.ts`](consumer.bun-test.ts) imports `run.ts` and checks its records.
