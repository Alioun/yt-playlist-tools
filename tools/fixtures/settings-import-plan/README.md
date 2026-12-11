# Deferred import plan evidence

The specimens call the settings-file parser. Expected documents, tombstones and session records are independent of the planner. `consumer.ts` compares complete documents and cleanup, prepares the batch and repeats sync admission against expected documents. The guard checks that planning has no ambient effects.

## Checks

`bun run compile` checks the TypeScript sources. `bun run test:fixtures` runs the executable gates registered in `tools/fixtures/gates.ts`.

The suite runs `guard.bun-test.ts`.
