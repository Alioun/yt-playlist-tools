# Qualify the authored gateway reads

`run.ts` composes the gateway, `servePage`, PageLink and direct and DOM PageChannel adapters over synthetic page state. The source consumer test checks complete serialized results and cleanup. `check-source.py` bans forbidden APIs in the read modules.

## Checks

`bun run compile` checks the TypeScript sources. `bun run test:fixtures` runs the executable gates registered in `tools/fixtures/gates.ts`.

[`gateway-consumer.bun-test.ts`](../../../src/page/gateway-consumer.bun-test.ts) imports `run.ts` and checks its records.
