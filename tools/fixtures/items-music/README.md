# Music Items future qualification

The fixture uses synthetic page IO with LiveReadPort, gateway, `servePage`, PageChannel, PageLink, Scope, Pointer and MusicItems. The consumer compares direct and DOM routes with the complete independent records in `expected.jsonl`.

## Checks

`bun run compile` checks the TypeScript sources. `bun run test:fixtures` runs the executable gates registered in `tools/fixtures/gates.ts`.

The suite runs `page-consumer.bun-test.ts`.
