# settings-import-execution fixture

The fixture drives the canonical local owner with the settings-file parser and import planner. The suites cover acceptance, recovery, publication, readback and quota refusal through deterministic ports.

## Checks

`bun run compile` checks the TypeScript sources. `bun run test:fixtures` runs the executable gates registered in `tools/fixtures/gates.ts`.

The suite runs `canonical.bun-test.ts`, `consumer.bun-test.ts`, `owner.bun-test.ts`, `publication.bun-test.ts`.
