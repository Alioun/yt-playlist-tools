# ExtLink qualification reference

This fixture connects `createNativeExtLink`, the callback bridge, memory transport, `createBrowserTabs().bindHello`, Tabs and PageLink. The complete transcript in `expected.jsonl` includes cleanup through EOF. The fixture supplies synthetic native facts and establishes no native-browser guarantee.

## Checks

`bun run compile` checks the TypeScript sources. `bun run test:fixtures` runs the executable gates registered in `tools/fixtures/gates.ts`.

[`extlink-consumer.bun-test.ts`](../../../src/site/core/extlink-consumer.bun-test.ts) imports `run.ts` and checks its records.
