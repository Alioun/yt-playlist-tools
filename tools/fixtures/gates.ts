// Every executable gate under tools/fixtures. scripts/run-fixture-gates.ts runs them, and
// tests/guards/fixture-gates.test.ts fails when a fixture test, consumer or type project has no entry here.
// Paths are relative to the fixture folder. Suites run with --config=<fixture>/bunfig.toml, which holds
// their preloads; a consumer uses the same file when it exists.

export type Checker = "tsc" | "svelte-check"

export type NegativeSource = { readonly cases: string } | { readonly directivesIn: string; readonly codes: readonly number[] } | { readonly svelteFiles: Readonly<Record<string, number>> }

export type FixtureGate =
  | { readonly kind: "suite"; readonly fixture: string; readonly files: readonly string[]; readonly testTimeoutMs?: number; readonly timeoutMs?: number }
  | { readonly kind: "consumer"; readonly fixture: string; readonly variants?: readonly (readonly string[])[]; readonly expected?: string; readonly timeoutMs?: number }
  | { readonly kind: "library"; readonly fixture: string; readonly file: string; readonly importedBy: string }
  | { readonly kind: "types"; readonly fixture: string; readonly project: string; readonly checker: Checker; readonly timeoutMs?: number }
  | { readonly kind: "negatives"; readonly fixture: string; readonly project: string; readonly source: NegativeSource; readonly timeoutMs?: number }
  | { readonly kind: "script"; readonly fixture: string; readonly file: string; readonly args?: readonly string[]; readonly timeoutMs?: number }

const adapters = [["direct"], ["dom"]] as const
const svelte = (fixture: string, project = "tsconfig.json"): FixtureGate => ({ kind: "types", fixture, project, checker: "svelte-check" })
const consumer = (fixture: string, rest: Omit<Extract<FixtureGate, { kind: "consumer" }>, "kind" | "fixture"> = {}): FixtureGate => ({ kind: "consumer", fixture, ...rest })
const suite = (fixture: string, files: readonly string[], rest: Omit<Extract<FixtureGate, { kind: "suite" }>, "kind" | "fixture" | "files"> = {}): FixtureGate => ({
  kind: "suite",
  fixture,
  files,
  ...rest
})
const heavy = 540_000

export const fixtureGates: readonly FixtureGate[] = [
  consumer("account-removal-admission", { timeoutMs: heavy }),

  consumer("account-removal-execution", { variants: [["--withdrawal-only"]], timeoutMs: heavy }),

  suite("accounts-label", ["consumer.bun-test.ts"], { testTimeoutMs: 10_000 }),
  { kind: "library", fixture: "accounts-label", file: "run.ts", importedBy: "tools/fixtures/accounts-label/consumer.bun-test.ts" },

  consumer("add-feedback"),
  consumer("add-flow"),
  consumer("add-flow-session"),

  suite("auto-add-choice", ["consumer.bun-test.ts"], { testTimeoutMs: 10_000 }),
  { kind: "library", fixture: "auto-add-choice", file: "run.ts", importedBy: "tools/fixtures/auto-add-choice/consumer.bun-test.ts" },

  { kind: "library", fixture: "claim-transaction", file: "run.ts", importedBy: "src/background/store/consent-agreement.bun-test.ts" },

  suite("clear-all", ["owner.bun-test.ts", "rpc.bun-test.ts", "teardown.bun-test.ts"]),
  consumer("clear-all", { variants: [["direct"]], expected: "expected-direct.jsonl" }),
  consumer("clear-all", { variants: [["wire"]], expected: "expected-wire.jsonl" }),
  consumer("clear-all", { variants: [["receive"]], expected: "expected-receive.jsonl" }),
  { kind: "library", fixture: "clear-all", file: "tsconfig.json", importedBy: "tools/fixtures/clear-all/negative-tsconfig.json" },
  { kind: "negatives", fixture: "clear-all", project: "negative-tsconfig.json", source: { cases: "negatives.json" } },

  consumer("device-lifecycle", { variants: [["--withdrawal-only"]], timeoutMs: heavy }),

  { kind: "library", fixture: "extlink", file: "run.ts", importedBy: "src/site/core/extlink-consumer.bun-test.ts" },

  suite("feature-switches", ["boundaries.bun-test.ts", "consumer.bun-test.ts", "owner.bun-test.ts"], { testTimeoutMs: 60_000, timeoutMs: heavy }),

  { kind: "library", fixture: "first-edit-owner", file: "run.ts", importedBy: "src/background/store/store-composition.bun-test.ts" },
  consumer("first-edit-provenance"),

  { kind: "library", fixture: "first-run-backend", file: "run.ts", importedBy: "src/background/router/first-run.bun-test.ts" },

  suite("gateway-playlists", ["consumer.bun-test.ts", "gateway.bun-test.ts", "live.bun-test.ts", "signer.bun-test.ts"], { testTimeoutMs: 15_000 }),
  { kind: "library", fixture: "gateway-playlists", file: "run.ts", importedBy: "tools/fixtures/gateway-playlists/consumer.bun-test.ts" },

  { kind: "library", fixture: "gateway-reads", file: "run.ts", importedBy: "src/page/gateway-consumer.bun-test.ts" },
  { kind: "script", fixture: "gateway-reads", file: "check-source.py" },

  consumer("gateway-music", { variants: adapters, expected: "expected-output.jsonl" }),

  suite("gateway-www-queue", ["consumer.bun-test.ts", "gateway.bun-test.ts", "playing.bun-test.ts"], { testTimeoutMs: 15_000 }),
  { kind: "library", fixture: "gateway-www-queue", file: "run.ts", importedBy: "tools/fixtures/gateway-www-queue/consumer.bun-test.ts" },

  suite("gather-controller", ["gather.bun-test.ts", "manual-completion.bun-test.ts"]),

  { kind: "library", fixture: "interim-conversion", file: "run.ts", importedBy: "src/background/store/interim-installation.bun-test.ts" },

  consumer("interim-recovery-review", { timeoutMs: heavy }),

  suite("items-music", ["page-consumer.bun-test.ts"]),
  consumer("items-music", { variants: adapters, expected: "expected.jsonl" }),

  suite("items-www", ["current-authority.bun-test.ts", "page-reads.bun-test.ts"]),
  { kind: "library", fixture: "items-www", file: "run.ts", importedBy: "src/site/core/items-www.bun-test.ts" },

  suite("key-settings", ["account-lifetime.bun-test.ts", "consumer.bun-test.ts", "owner.bun-test.ts", "recorder.bun-test.ts", "recovery.bun-test.ts", "sync.bun-test.ts", "wire.bun-test.ts"], {
    testTimeoutMs: 60_000,
    timeoutMs: heavy
  }),

  { kind: "negatives", fixture: "key-settings", project: "tsconfig.json", source: { cases: "negatives.json" } },
  { kind: "negatives", fixture: "key-settings", project: "../feature-switches/tsconfig.json", source: { cases: "relocated-feature-negatives.json" } },

  suite("localization", ["qualification.bun-test.ts", "run.bun-test.ts"]),
  { kind: "library", fixture: "localization", file: "run.ts", importedBy: "tools/fixtures/localization/run.bun-test.ts" },
  { kind: "script", fixture: "localization", file: "check-catalogue.ts" },

  suite("monitor", ["consumer.bun-test.ts"], { testTimeoutMs: 10_000 }),
  { kind: "library", fixture: "monitor", file: "run.ts", importedBy: "tools/fixtures/monitor/consumer.bun-test.ts" },

  suite("music-ad-transport", ["wire.bun-test.ts"]),

  consumer("native-runtime"),

  suite("owner-key-clear-reconciliation", ["owner.bun-test.ts"]),
  { kind: "negatives", fixture: "owner-key-clear-reconciliation", project: "negative-tsconfig.json", source: { cases: "negatives.json" } },

  suite("owner-services-reconciliation", ["consumer.bun-test.ts", "owner.bun-test.ts"], { testTimeoutMs: 60_000 }),
  { kind: "library", fixture: "owner-services-reconciliation", file: "run.ts", importedBy: "tools/fixtures/owner-services-reconciliation/consumer.bun-test.ts" },

  consumer("page-channel"),
  consumer("page-link", { variants: adapters }),

  suite("picker-ui", ["integrated.bun-test.ts"]),
  consumer("picker-ui", { expected: "expected-consumer.jsonl" }),
  svelte("picker-ui"),
  {
    kind: "negatives",
    fixture: "picker-ui",
    project: "tsconfig.json",
    source: {
      svelteFiles: {
        "negatives/FakeModel.svelte": 6,
        "negatives/OutcomeReceipt.svelte": 6,
        "negatives/SharedModel.svelte": 7,
        "negatives/RawAccount.svelte": 6,
        "negatives/ManyWithItem.svelte": 4,
        "negatives/Uncontrolled.svelte": 6,
        "negatives/MissingRelease.svelte": 6
      }
    }
  },

  suite("playlists-cache", ["consumer.bun-test.ts"], { testTimeoutMs: 10_000 }),
  { kind: "library", fixture: "playlists-cache", file: "run.ts", importedBy: "tools/fixtures/playlists-cache/consumer.bun-test.ts" },

  consumer("pointer-keys", { expected: "expected.jsonl" }),

  consumer("registrar"),

  consumer("runtime-rpc"),

  consumer("settings-file", { expected: "expected-stdout.jsonl" }),

  suite("settings-file-owner", ["consumer.bun-test.ts"], { testTimeoutMs: 10_000 }),
  consumer("settings-file-owner", { expected: "expected-stdout.jsonl" }),

  suite("settings-import-execution", ["canonical.bun-test.ts", "consumer.bun-test.ts", "owner.bun-test.ts", "publication.bun-test.ts"], { testTimeoutMs: 10_000, timeoutMs: 1_200_000 }),

  suite("settings-import-plan", ["guard.bun-test.ts"], { testTimeoutMs: 60_000 }),
  consumer("settings-import-plan", { expected: "expected-stdout.jsonl" }),

  { kind: "library", fixture: "setup-destination", file: "run.ts", importedBy: "src/background/store/store-composition.bun-test.ts" },

  suite("shared-options", ["consumer.bun-test.ts", "owner.bun-test.ts"], { testTimeoutMs: 60_000, timeoutMs: heavy }),

  { kind: "library", fixture: "shared-options", file: "tsconfig.json", importedBy: "tools/fixtures/shared-options/negative-tsconfig.json" },
  { kind: "negatives", fixture: "shared-options", project: "negative-tsconfig.json", source: { cases: "negatives.json" } },

  consumer("site-card-menu", { expected: "expected.jsonl" }),

  { kind: "library", fixture: "site-core-lifecycle", file: "run.ts", importedBy: "src/site/core/feature-host.bun-test.ts" },
  { kind: "library", fixture: "site-core-lifecycle", file: "tsconfig.json", importedBy: "tools/fixtures/site-core-lifecycle/tsconfig.svelte.json" },
  svelte("site-core-lifecycle", "tsconfig.svelte.json"),

  suite("site-toaster", ["architecture.bun-test.ts", "consumer.bun-test.ts", "dom.bun-test.ts", "model.bun-test.ts"]),

  svelte("site-toaster"),
  { kind: "negatives", fixture: "site-toaster", project: "tsconfig.json", source: { cases: "negatives.json" } },

  { kind: "library", fixture: "starting-owner", file: "run.ts", importedBy: "src/background/adapters/starting-owner.bun-test.ts" },

  svelte("svelte-pilot"),
  svelte("svelte-pilot", "page-link/tsconfig.json"),

  { kind: "library", fixture: "sync-join-lookup", file: "run.ts", importedBy: "src/background/store/sync-join-lookup.bun-test.ts" },

  suite("tab-projection", ["integration.bun-test.ts", "native.bun-test.ts"]),
  { kind: "library", fixture: "tab-projection", file: "run.ts", importedBy: "src/background/store/tab-projection.bun-test.ts" },

  suite("tab-view", ["consumer.bun-test.ts"], { testTimeoutMs: 10_000 }),
  { kind: "library", fixture: "tab-view", file: "run.ts", importedBy: "tools/fixtures/tab-view/consumer.bun-test.ts" },

  consumer("tabs"),

  svelte("ui-foundation"),

  suite("ui-owner-reconciliation", ["consumer.bun-test.ts"]),
  { kind: "library", fixture: "ui-owner-reconciliation", file: "run.ts", importedBy: "tools/fixtures/ui-owner-reconciliation/consumer.bun-test.ts" },

  suite("ui-playlist-progressive", ["consumer.bun-test.ts", "progressive.bun-test.ts", "wire.bun-test.ts"]),
  { kind: "library", fixture: "ui-playlist-progressive", file: "run.ts", importedBy: "tools/fixtures/ui-playlist-progressive/consumer.bun-test.ts" },

  suite("ui-read-playlist-bridge", ["consumer.bun-test.ts"]),
  { kind: "library", fixture: "ui-read-playlist-bridge", file: "run.ts", importedBy: "tools/fixtures/ui-read-playlist-bridge/consumer.bun-test.ts" },

  suite("view-publication", ["consumer.bun-test.ts"], { testTimeoutMs: 10_000 }),
  { kind: "library", fixture: "view-publication", file: "run.ts", importedBy: "tools/fixtures/view-publication/consumer.bun-test.ts" },

  consumer("withdrawn-document-recovery", { variants: [["--playlist-v2-only"]], timeoutMs: 900_000 })
]

export function gateId(gate: FixtureGate): string {
  switch (gate.kind) {
    case "suite":
      return `${gate.fixture} suite`
    case "consumer":
      return `${gate.fixture} consumer${gate.variants ? ` ${gate.variants.map(variant => variant.join(" ")).join("|")}` : ""}`
    case "library":
      return `${gate.fixture} library ${gate.file}`
    case "types":
      return `${gate.fixture} types ${gate.project}`
    case "negatives":
      return `${gate.fixture} negatives ${"cases" in gate.source ? gate.source.cases : "directivesIn" in gate.source ? gate.source.directivesIn : "svelte files"}`
    case "script":
      return `${gate.fixture} script ${[gate.file, ...(gate.args ?? [])].join(" ")}`
  }
}
