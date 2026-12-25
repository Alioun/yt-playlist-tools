# Qualify canonical tabs under a later runtime lease

`run.ts` drives Tabs and the canonical owner through scripted native, RPC and Registrar ports. Source tests cover native calls, stored records, deadlines, removal races, privacy and transport outcomes.

## Checks

`bun run compile` checks the TypeScript sources. `bun run test:fixtures` runs the executable gates registered in `tools/fixtures/gates.ts`.
