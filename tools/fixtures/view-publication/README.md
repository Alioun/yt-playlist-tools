# Publication authoring fixture

The fixture composes the canonical owner, Tabs, AddFlow, Monitor and complete TabView producer. Native tabs, storage, clock, visibility and health facts use synthetic ports. The suite compares every observation with `expected.jsonl`.

## Checks

`bun run compile` checks the TypeScript sources. `bun run test:fixtures` runs the executable gates registered in `tools/fixtures/gates.ts`.

The suite runs `consumer.bun-test.ts`.

[`consumer.bun-test.ts`](consumer.bun-test.ts) imports `run.ts` and checks its records.
