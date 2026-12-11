# key-settings fixture

The suites drive finite shortcut edits through the owner, native adapter, authenticated `ui.change` route and Backend. They cover account lifetimes, recording, recovery, sync and wire behavior. The template negatives and relocated feature negatives remain compiler checks.

## Checks

`bun run compile` checks the TypeScript sources. `bun run test:fixtures` runs the executable gates registered in `tools/fixtures/gates.ts`.

The suite runs `account-lifetime.bun-test.ts`, `consumer.bun-test.ts`, `owner.bun-test.ts`, `recorder.bun-test.ts`, `recovery.bun-test.ts`, `sync.bun-test.ts`, `wire.bun-test.ts`.
