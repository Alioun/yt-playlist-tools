# Gather controller fixture

The fixture composes the canonical session owner, Tabs, AddFlow and Gather. Native tab operations and YouTube page jobs use synthetic ports. The suites cover gathering and manual completion.

## Checks

`bun run compile` checks the TypeScript sources. `bun run test:fixtures` runs the executable gates registered in `tools/fixtures/gates.ts`.

The suite runs `gather.bun-test.ts`, `manual-completion.bun-test.ts`.
