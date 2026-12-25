# Build the first-run UI fixture

This WXT fixture builds the production first-run page over `synthetic-owner.ts`. The owner reads no storage, permissions, tabs or YouTube. `ApiChecks.svelte` supplies component API cases to the retained Svelte gate.

## Checks

`bun run compile` checks the TypeScript sources. `bun run test:fixtures` runs the executable gates registered in `tools/fixtures/gates.ts`.
