# Auto-add choice consumer

`run.ts` drives the canonical owner, Backend, JSON RPC and authenticated native receiver through deterministic storage and removal ports. `consumer.bun-test.ts` compares both runs with the complete transcript in `expected.json`.

## Checks

`bun run compile` checks the TypeScript sources. `bun run test:fixtures` runs the executable gates registered in `tools/fixtures/gates.ts`.

The suite runs `consumer.bun-test.ts`.

[`consumer.bun-test.ts`](consumer.bun-test.ts) imports `run.ts` and checks its records.
