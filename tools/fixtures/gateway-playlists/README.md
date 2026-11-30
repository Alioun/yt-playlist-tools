# Deferred gateway playlist qualification

This directory contains authored tests over the actual `createGateway`, native adapters, `servePage`, and PageLink.
No file in this directory was executed during source authoring.
There is no current runtime lease or real credential authority.

## Synthetic evidence limits

Every response and page value is hand-written synthetic data.
The supported renderer, view-model, entity-reference, status, command callback, service event, and Music fetch variants are candidate interpretations.
They are not raw captures or live qualification.
Unsupported variants fail or remain unconfirmed.

The dummy signer uses generated fixture strings and deterministic digest results.
It checks exact hash inputs, authorization construction, headers, context, delegation, cookie fallback, and failure privacy without real credentials.
Assertions report fixed codes instead of actual private fixture values.
No dummy secret value appears in argv or expected consumer output.
The platform's native SHA-1 implementation is outside the fake digest's claim.

## Bounded gates for a later executor

The coordinator must first grant the sole credential-free runtime lease.
Use a fresh stage copied from the sealed complete source.
Link only the explicitly pinned prepared dependencies and generated types.
Clear the child environment without reading or copying its previous values.
Use the existing sandbox and prohibit network and live credentials.
Every Bun invocation includes `--no-env-file` and `--no-install` and this directory's `bunfig.toml`.
Do not inherit the project's broader preload configuration.

The campaign records each argv, source identity, exit code, duration, and bounded output file.
An exit code of 124 is a timeout, never a reason to rerun the same command unchanged.
Every owned child is waited.
The exact planned order is:

1. Run the native scoped compiler with `--listFiles` under a 180-second bound. Confirm every scoped source and fixture is included.
2. Run the four new behavior groups and the existing read, live-read, and consumer groups under a 240-second bound.
3. Compile each intended-line negative alone under a 180-second bound. Require exactly its expected diagnostic at the next source line. Restore bytes and modes after each mutation.
4. Run each of the five controls in `controls.json`. Require its named baseline to pass, the mutant to compile, and the named behavior assertion to fail. Restore every source byte and mode, then require a restored compile and named test pass. A compiler failure gives no control credit.
5. Run the direct and DOM consumers twice each in fresh processes, under 60 seconds each. Require all 16 fixed records, a final newline, exact EOF bytes, and the sealed expected-output digest.
6. Run the unchanged channel and PageLink tests under a 240-second bound. Run the repository's whole-project native compiler under a 180-second bound using the exact prepared generated types.
7. Rehash all source and dependency identities and record child cleanup before releasing the runtime lease.

`qualify.py` authors the scoped baseline, negatives, controls, and fresh consumer campaign.
It requires explicit binary and dependency paths and never installs packages.
Whole-project compilation, the protected channel and PageLink group, and complete descendant accounting remain explicit coordinator gates.
The helper itself is unexecuted and needs inspection before its first authorized run.

## Controls and acceptance

The controls cover retrying an uncertain write, sending for the wrong account after signing, signing on Music, inferring batch success from an aggregate status, and including raw secret material in a signal.
A sixth control blocked direct reads behind the request lane. It was deleted when reads moved into `src/page/read-gateway.ts`, which owns no lane, so no single edit can make a read wait on one.
Their source anchors were checked as unique during authoring.
No mutant was applied, compiled, or run here.
No control receives acceptance credit from the anchor check.

Passing synthetic tests would authorize no real secret operation.
Real execution needs passing credential-free failure tests, a separate secret-flow review, and owner approval of the exact frozen source and all controlling code.
The covered-path inventory is in this unit's audit.
Native guarantees remain unproven, privacy approval is pending, activation is held, and 2.0 remains incomplete.
