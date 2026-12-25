# Settings-file authoring evidence

The fixture exercises the settings-file parser with authored specimens and independent expected results. Its consumer compares stdout with `expected-stdout.jsonl`. Historical source manifests remain records of installation.

## Checks

`bun run compile` checks the TypeScript sources. `bun run test:fixtures` runs the executable gates registered in `tools/fixtures/gates.ts`.
