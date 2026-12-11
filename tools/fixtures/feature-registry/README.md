# Qualify the production registry

`cases.ts` supplies independent settings and authority inputs to the production registry and its planners. `expected.json` fixes the complete catalogue, ownership, registration records and eager file lists. The source registry tests compare `registryRecord()` with that expectation.

`bun run compile` checks the TypeScript sources.
