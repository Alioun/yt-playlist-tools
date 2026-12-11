# Qualify the starting-owner facade

`run.ts` passes the starting facade through `createFirstRunReceiver`, sender authentication and RPC. Synthetic storage ports cover readiness, held startup, first-run choice, Setup access, session persistence, duplicate-owner refusal and teardown.

## Checks

`bun run compile` checks the TypeScript sources. `bun run test:fixtures` runs the executable gates registered in `tools/fixtures/gates.ts`.

[`starting-owner.bun-test.ts`](../../../src/background/adapters/starting-owner.bun-test.ts) imports `run.ts` and checks its records.
