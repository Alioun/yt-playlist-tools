# Qualify the Monitor candidate

`run.ts` composes the canonical owner, registry, Monitor, Tabs hello receiver, AddFlow and complete TabView producer. Storage, native tabs, routes, probes, visibility and clocks use synthetic ports. The consumer suite checks every byte of `expected.jsonl` through EOF.

## Checks

`bun run compile` checks the TypeScript sources. `bun run test:fixtures` runs the executable gates registered in `tools/fixtures/gates.ts`.

The suite runs `consumer.bun-test.ts`.

[`consumer.bun-test.ts`](consumer.bun-test.ts) imports `run.ts` and checks its records.
