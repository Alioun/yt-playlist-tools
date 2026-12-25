// The `$core` library that the kit links to at `globalThis.__pp.core.lib` (ARC-MOD-11, ARC-MOD-12).
// It names the core's own code that the kit calls too, so `kit-*.js` links to it instead of bundling a second copy.
// The core hands the kit these values as `SiteCore.lib`, whose type is this module, so the two can't drift apart.
export { Scope } from "./scope"
export { createNoticeLayer } from "./notice/host"
