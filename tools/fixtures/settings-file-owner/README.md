# Settings-file owner authoring

The fixture exercises settings-file parsing and canonical owner behavior through deterministic storage and native ports. The consumer suite compares the complete expected records. Historical source manifests remain records of installation.

## Checks

`bun run compile` checks the TypeScript sources. `bun run test:fixtures` runs the executable gates registered in `tools/fixtures/gates.ts`.

The suite runs `consumer.bun-test.ts`.
