# Gateway www queue fixture

The tests drive the gateway, app-state lane, account guard, route table and www queue parsers through synthetic native ports. The consumer suite compares direct and DOM adapters with complete `expected-output.jsonl` bytes.

## Checks

`bun run compile` checks the TypeScript sources. `bun run test:fixtures` runs the executable gates registered in `tools/fixtures/gates.ts`.

The suite runs `consumer.bun-test.ts`, `gateway.bun-test.ts`.

[`consumer.bun-test.ts`](consumer.bun-test.ts) imports `run.ts` and checks its records.
