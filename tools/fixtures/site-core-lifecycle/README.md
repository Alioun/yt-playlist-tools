# Site core lifecycle qualification

The fixture supplies complete TabView values to FeatureHost, Scope, ExtLink, memory RPC and PageLink. The source consumer test compares the lifecycle transcript with `expected.jsonl`. `Owned.svelte` and `svelte-props.ts` check the scope component API.

## Checks

`bun run compile` checks the TypeScript sources. `bun run test:fixtures` runs the executable gates registered in `tools/fixtures/gates.ts`.

[`feature-host.bun-test.ts`](../../../src/site/core/feature-host.bun-test.ts) imports `run.ts` and checks its records.
