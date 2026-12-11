# Exercise the page-bundle linker

This WXT project consumes `build/page-link.ts` and builds independent page IIFEs. Its retained build and browser checkers exercise the synthetic extension and routed YouTube fixture pages.

`bun run compile` checks the TypeScript sources.

The retained checkers are `typecheck.mjs`, `check-build.mjs` and `check-browser.mjs`.
