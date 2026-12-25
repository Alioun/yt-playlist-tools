# Clear all authoring return

`harness.ts` composes the clear supervisor, native starting owner, storage codecs, shared clock, RPC transport, router and Backend. The owner, RPC and teardown tests cover supported-layout reset and deliberate reception. `run.ts` has direct, wire and two-browser reception routes with independent JSONL expectations.

## Checks

`bun run compile` checks the TypeScript sources. `bun run test:fixtures` runs the executable gates registered in `tools/fixtures/gates.ts`.

The suite runs `owner.bun-test.ts`, `rpc.bun-test.ts`, `teardown.bun-test.ts`.
