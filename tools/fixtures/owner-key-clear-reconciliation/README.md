# Owner, key and Clear-all reconciliation fixture

`owner.bun-test.ts` composes the Store lifecycle, owner, native adapters, router and Backend through `../clear-all/harness.ts`. It covers merged shortcut, clear-all and recovery races. The negative templates continue to check rejected type shapes.

## Checks

`bun run compile` checks the TypeScript sources. `bun run test:fixtures` runs the executable gates registered in `tools/fixtures/gates.ts`.

The suite runs `owner.bun-test.ts`.
