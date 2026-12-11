# Pointer and Keys qualification inputs

This fixture drives pointer and keyboard behavior through synthetic DOM and input ports. Its consumer compares the complete transcript with `expected.jsonl`.

## Checks

`bun run compile` checks the TypeScript sources. `bun run test:fixtures` runs the executable gates registered in `tools/fixtures/gates.ts`.
