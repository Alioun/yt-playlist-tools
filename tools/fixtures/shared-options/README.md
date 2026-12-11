# Ordinary shared options

The fixture checks ordinary Settings edits through the reducer, canonical owner and native facade. The consumer suite compares every record in `expected.jsonl`. Negative templates check rejected option and value combinations.

## Checks

`bun run compile` checks the TypeScript sources. `bun run test:fixtures` runs the executable gates registered in `tools/fixtures/gates.ts`.

The suite runs `consumer.bun-test.ts`, `owner.bun-test.ts`.
