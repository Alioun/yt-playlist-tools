# Qualify the extension-page picker

This fixture renders production picker components and PickerModel over deterministic synthetic PickerSource implementations. `integrated.bun-test.ts` exercises integration. `ApiChecks.svelte` holds positive API cases, and seven negative Svelte files check rejected component props.

## Checks

`bun run compile` checks the TypeScript sources. `bun run test:fixtures` runs the executable gates registered in `tools/fixtures/gates.ts`.

The suite runs `integrated.bun-test.ts`.
