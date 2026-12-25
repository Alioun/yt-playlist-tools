# Items qualification sources

`harness.ts` uses Scope, Pointer, LiveReadPort, gateway, PageLink and serialized direct and DOM page channels. It supplies synthetic hit stacks, focus state, renderer properties and deadlines. These tests establish no browser layout or live YouTube guarantee.

## Checks

`bun run compile` checks the TypeScript sources. `bun run test:fixtures` runs the executable gates registered in `tools/fixtures/gates.ts`.

The suite runs `current-authority.bun-test.ts`, `page-reads.bun-test.ts`.

[`items-www.bun-test.ts`](../../../src/site/core/items-www.bun-test.ts) imports `run.ts` and checks its records.
