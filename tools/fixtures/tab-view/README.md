# Complete TabView consumer

The fixture connects account projection, AddFlow private memory, the TabView producer, Tabs, native callback adapters, memory RPC, PageLink and ExtLink. Four cases cover normal and private YouTube, YouTube Music and signed-out YouTube. The suite compares complete observations and cleanup with `expected.jsonl`.

## Checks

`bun run compile` checks the TypeScript sources. `bun run test:fixtures` runs the executable gates registered in `tools/fixtures/gates.ts`.

The suite runs `consumer.bun-test.ts`.

[`consumer.bun-test.ts`](consumer.bun-test.ts) imports `run.ts` and checks its records.
