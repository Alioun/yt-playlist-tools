# Feature switch authoring

The fixture drives ordinary shared feature edits through the serialized owner, native permission adapter and authenticated UI route. Its tests cover owner, native and wire routes, accepted auto-add cleanup, interrupted work and recovery. Relocated type negatives remain under `../key-settings/`.

## Checks

`bun run compile` checks the TypeScript sources. `bun run test:fixtures` runs the executable gates registered in `tools/fixtures/gates.ts`.

The suite runs `boundaries.bun-test.ts`, `consumer.bun-test.ts`, `owner.bun-test.ts`.
