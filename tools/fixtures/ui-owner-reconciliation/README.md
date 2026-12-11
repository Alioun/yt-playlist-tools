# UI owner reconciliation

`run.ts` composes Backend, memory RPC, the authenticated UI router, canonical owner, Tabs and Playlists. The consumer suite checks complete first-run, Setup, auto-add, cached row, refresh, uncertain creation and disposal observations against `expected.json`.

## Checks

`bun run compile` checks the TypeScript sources. `bun run test:fixtures` runs the executable gates registered in `tools/fixtures/gates.ts`.

The suite runs `consumer.bun-test.ts`.

[`consumer.bun-test.ts`](consumer.bun-test.ts) imports `run.ts` and checks its records.
