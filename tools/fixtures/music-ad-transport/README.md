# Music ad transport authoring

The fixture checks admission of fixed `music-ad` detail for unavailable `nowPlaying` results. It exercises serialization and guards while preserving ordinary success and stream shapes. Native ad markup and browser behavior require separate evidence.

## Checks

`bun run compile` checks the TypeScript sources. `bun run test:fixtures` runs the executable gates registered in `tools/fixtures/gates.ts`.

The suite runs `wire.bun-test.ts`.
