# Deferred gateway playlist qualification

The tests compose `createGateway`, native adapters, `servePage` and PageLink. The consumer suite compares direct and DOM adapters with the independent records returned by `expectedPlaylistOutput()`.

## Checks

`bun run compile` checks the TypeScript sources. `bun run test:fixtures` runs the executable gates registered in `tools/fixtures/gates.ts`.

The suite runs `consumer.bun-test.ts`, `gateway.bun-test.ts`, `live.bun-test.ts`, `signer.bun-test.ts`.

[`consumer.bun-test.ts`](consumer.bun-test.ts) imports `run.ts` and checks its records.
