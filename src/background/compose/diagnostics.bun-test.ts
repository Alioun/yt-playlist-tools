import { expect, test } from "bun:test"
import { createDiagnostics } from "./diagnostics"
import { createSiteHealth } from "../../site/core/health"
import { applyMonitorOperation, emptyMonitorJournal, type MonitorJournal, type MonitorOperation } from "../store/monitor-session"
import { deriveStatus } from "../monitor/derive"
import type { BreakageSignal } from "../../shared/contracts/diagnostics"
import type { TabHealthReport } from "../../shared/contracts/tab-health"
import { instance, pageFeature, signalValue, syntheticHealthFacts } from "../../../tools/fixtures/monitor/harness"

const acct = "AAAAAAAAAAAAAAAA"
function world(
  options: {
    journal?: MonitorJournal
    consented?: boolean
    deliver?: () => Promise<number | null>
    tabs?: { tabId: number; acct: string | null; privateTab: boolean; site: "www" | "music" | null }[]
  } = {}
) {
  const tabs = options.tabs ?? [
    { tabId: 4, acct, privateTab: false, site: "www" },
    { tabId: 5, acct, privateTab: true, site: "www" }
  ]
  const runs: unknown[] = []
  const diagnostics = createDiagnostics({
    tabs: {
      known: async () => tabs.map(({ tabId, acct, privateTab }) => ({ tabId, acct, privateTab })) as never,
      async runIn(tabId, invocation) {
        runs.push([tabId, invocation.job.kind])
        return { kind: "result", tabId, result: invocation.job.kind === "playlists" ? { ok: false, reason: "failed" } : { ok: true, data: {}, route: "r" } } as never
      }
    },
    async deliver(tabId) {
      runs.push([tabId, "deliver"])
      return options.deliver ? options.deliver() : 0
    },
    tab: async tabId => {
      const tab = tabs.find(row => row.tabId === tabId)
      return tab ? { kind: "tab", tab: { tabId, windowId: 1, incognito: tab.privateTab, site: tab.site, lastAccessed: tabId, active: true, discarded: false, frozen: false } } : { kind: "gone" }
    },
    monitor: {
      diagnostics: async () =>
        options.journal ??
        ({
          signals: [
            {
              tabId: 4,
              active: true,
              evidence: { kind: "diagnostic" },
              signal: {
                site: "www",
                feature: null,
                job: "add",
                route: "service.add",
                kind: "fell-back",
                watchId: null,
                shape: null,
                clientVersion: null,
                pageType: "watch",
                count: 1,
                firstSeen: 3,
                lastSeen: 3
              }
            }
          ],
          counters: [],
          seen: {},
          passed: []
        } as never)
    },
    build: "test" as never,
    consented: () => options.consented ?? true,
    now: () => 77
  })
  return { diagnostics, runs }
}

test("Check now runs each read once in the newest normal tab, and the session's signals come with it (HEALTH-23)", async () => {
  const { diagnostics, runs } = world()
  expect(await diagnostics.read(true)).toEqual({
    kind: "diagnostics",
    tabs: { www: true, music: false },
    checks: [
      {
        site: "www",
        at: 77,
        skipped: [],
        jobs: [
          { job: "account", ok: true },
          { job: "accountLabel", ok: true },
          { job: "playlists", ok: false }
        ]
      },
      {
        site: "music",
        at: 0,
        jobs: [],
        skipped: [
          { job: "account", reason: "tab" },
          { job: "castState", reason: "tab" },
          { job: "nowPlaying", reason: "tab" }
        ]
      }
    ],
    signals: [{ site: "www", feature: null, job: "add", route: "service.add", kind: "fell-back", pageType: "watch", clientVersion: null, shape: null, count: 1, firstSeen: 3, lastSeen: 3 }]
  })
  expect(runs).toEqual([
    [4, "deliver"],
    [4, "account"],
    [4, "accountLabel"],
    [4, "playlists"],
    [4, "deliver"]
  ])
  expect((await diagnostics.read(false)).kind === "diagnostics" && runs.length).toBe(5)
})

test("Check now can't run before consent or with no YouTube tab open, and reading evidence never runs a job", async () => {
  expect(await world({ consented: false }).diagnostics.read(true)).toEqual({ kind: "refused", reason: "consent" })
  const none = world({ tabs: [{ tabId: 9, acct, privateTab: true, site: "www" }] })
  expect(await none.diagnostics.read(true)).toEqual({ kind: "refused", reason: "no-tab" })
  expect(await none.diagnostics.read(false)).toMatchObject({ kind: "diagnostics", tabs: { www: false, music: false }, checks: [] })
  expect(none.runs).toEqual([])
})

test("Check now answers once its reads' signals have reached the Monitor, so the report and statuses agree with its result (HEALTH-23)", async () => {
  let journal: MonitorJournal = structuredClone(emptyMonitorJournal),
    sequence = 0,
    raise: (signal: BreakageSignal) => void = () => {}
  const health = createSiteHealth({
    site: "www",
    page: {
      onSignal(listener) {
        raise = listener
        return () => {}
      },
      state: { kind: "ready", snapshot: { pageType: "watch" } } as never
    },
    async send(reports) {
      for (const report of reports)
        journal = applyMonitorOperation(journal, {
          ...(report.kind === "signal" ? { kind: "signal", signal: report.signal, evidence: { kind: "job", online: true, otherRequestsAnswer: true } } : report),
          instance: instance(),
          sequence: ++sequence,
          tabId: 4,
          site: "www"
        } as MonitorOperation)
      return true
    },
    now: () => 100,
    online: () => true,
    // The 5 s batch timer never fires here, so only Check now's own delivery can carry the signal.
    later: () => () => {}
  })
  const deps = {
    tabs: {
      known: async () => [{ tabId: 4, acct, privateTab: false }] as never,
      async runIn(_tabId: number, invocation: { readonly job: { readonly kind: string } }) {
        if (invocation.job.kind === "playlists") {
          raise(signalValue("unrecognised", { feature: null, job: "playlists", firstSeen: 100, lastSeen: 100 }))
          return { kind: "result", tabId: 4, result: { ok: false, reason: "unavailable" } } as never
        }
        return { kind: "result", tabId: 4, result: { ok: true, data: {}, route: "r" } } as never
      }
    },
    tab: async () => ({ kind: "tab", tab: { tabId: 4, windowId: 1, incognito: false, site: "www", lastAccessed: 4, active: true, discarded: false, frozen: false } }) as never,
    monitor: { diagnostics: async () => journal as never },
    deliver: async () => health.deliver(),
    build: "test" as never,
    consented: () => true,
    now: () => 100
  }
  const result = await createDiagnostics(deps).read(true)
  if (result.kind !== "diagnostics") throw Error("Check now refused")
  expect(result.checks[0]?.jobs).toContainEqual({ job: "playlists", ok: false })
  expect(result.signals).toMatchObject([{ job: "playlists", kind: "unrecognised" }])
  expect(deriveStatus({ enabled: [pageFeature("quick-save")], facts: syntheticHealthFacts("www"), journal, tabId: 4 })).toMatchObject({
    statuses: [{ feature: "quick-save", state: "partly-working" }]
  })
})

test("Check now replaces a previous result with skipped reads when a site closes", async () => {
  const tabs = [
    { tabId: 4, acct, privateTab: false, site: "www" as const },
    { tabId: 5, acct, privateTab: false, site: "music" as const }
  ]
  const { diagnostics } = world({ tabs })
  expect(await diagnostics.read(true)).toMatchObject({ kind: "diagnostics", checks: [{ site: "www" }, { site: "music" }] })
  tabs.pop()
  expect(await diagnostics.read(true)).toMatchObject({ kind: "diagnostics", checks: [{ site: "www" }, { site: "music", jobs: [] }] })
  expect(await diagnostics.read(false)).toMatchObject({ kind: "diagnostics", checks: [{ site: "www" }, { site: "music", jobs: [] }] })
})

test("Check now publishes a result only after the tab confirms delivery", async () => {
  const delivery = Promise.withResolvers<number | null>()
  const started = Promise.withResolvers<void>()
  let asks = 0
  const { diagnostics } = world({
    deliver: async () => {
      if (++asks === 1) return 0
      started.resolve()
      return delivery.promise
    }
  })
  const result = diagnostics.read(true)
  await started.promise
  expect(await diagnostics.read(false)).toMatchObject({ kind: "diagnostics", checks: [] })
  delivery.resolve(1)
  expect(await result).toMatchObject({ kind: "unavailable" })
  expect(await diagnostics.read(false)).toMatchObject({ kind: "diagnostics", checks: [] })
})

// Check now in tab 4 through the tab's own health reporter. The account read fails and raises its signal, as the page does.
function checkedTab(taken: (reports: readonly TabHealthReport[]) => boolean, reading: () => Promise<void> = async () => {}) {
  let journal: MonitorJournal = structuredClone(emptyMonitorJournal),
    sequence = 0,
    raise: (signal: BreakageSignal) => void = () => {},
    timer: (() => void) | undefined
  const health = createSiteHealth({
    site: "www",
    page: {
      onSignal(listener) {
        raise = listener
        return () => {}
      },
      state: { kind: "ready", snapshot: { pageType: "watch" } } as never
    },
    async send(reports) {
      if (!taken(reports)) return false
      for (const report of reports)
        journal = applyMonitorOperation(journal, {
          ...(report.kind === "signal" ? { kind: "signal", signal: report.signal, evidence: { kind: "job", online: true, otherRequestsAnswer: true } } : report),
          instance: instance(),
          sequence: ++sequence,
          tabId: 4,
          site: "www"
        } as MonitorOperation)
      return true
    },
    now: () => 100,
    online: () => true,
    later(run) {
      timer = run
      return () => {
        timer = undefined
      }
    }
  })
  // The 5 s batch goes out and settles, as it does while the check's later reads run.
  async function batch() {
    timer?.()
    await new Promise<void>(resolve => setTimeout(resolve))
  }
  const fail = () => raise(signalValue("unrecognised", { feature: null, job: "account", firstSeen: 100, lastSeen: 100 }))
  const diagnostics = createDiagnostics({
    tabs: {
      known: async () => [{ tabId: 4, acct, privateTab: false }] as never,
      async runIn(_tabId, invocation) {
        if (invocation.job.kind !== "account") return { kind: "result", tabId: 4, result: { ok: true, data: {}, route: "r" } } as never
        fail()
        await batch()
        await reading()
        return { kind: "result", tabId: 4, result: { ok: false, reason: "unavailable" } } as never
      }
    },
    tab: async () => ({ kind: "tab", tab: { tabId: 4, windowId: 1, incognito: false, site: "www", lastAccessed: 4, active: true, discarded: false, frozen: false } }) as never,
    monitor: { diagnostics: async () => journal as never },
    deliver: async () => health.deliver(),
    build: "test" as never,
    consented: () => true,
    now: () => 100
  })
  return { diagnostics, fail, batch }
}

test("Check now can't confirm a check whose health batch failed during its reads, and trying again delivers the evidence (HEALTH-23)", async () => {
  let sends = 0
  const { diagnostics } = checkedTab(() => ++sends > 1)
  expect(await diagnostics.read(true)).toEqual({ kind: "unavailable", reason: "collaborator" })
  expect(await diagnostics.read(false)).toMatchObject({ kind: "diagnostics", checks: [], signals: [] })
  expect(await diagnostics.read(true)).toMatchObject({
    kind: "diagnostics",
    checks: [
      {
        site: "www",
        jobs: [
          { job: "account", ok: false },
          { job: "accountLabel", ok: true },
          { job: "playlists", ok: true }
        ]
      },
      { site: "music", jobs: [] }
    ],
    signals: [{ job: "account", kind: "unrecognised" }]
  })
})

test("a health batch that failed before the check doesn't fail Check now (HEALTH-23)", async () => {
  let sends = 0
  const { diagnostics, fail, batch } = checkedTab(() => ++sends > 1)
  fail()
  await batch()
  expect(await diagnostics.read(true)).toMatchObject({ kind: "diagnostics", checks: [{ site: "www" }, { site: "music", jobs: [] }], signals: [{ job: "account", kind: "unrecognised" }] })
})

test("two Check nows at once each fail only for a batch lost during their own reads (HEALTH-23)", async () => {
  let sends = 0
  let second: Promise<unknown> | undefined
  const delivered = Promise.withResolvers<void>()
  // The first check's batch is lost. Another Settings page clicks Check now while the first check still reads.
  const { diagnostics } = checkedTab(
    () => {
      if (++sends === 1) return false
      delivered.resolve()
      return true
    },
    async () => {
      if (second) return
      second = diagnostics.read(true)
      await delivered.promise
    }
  )
  expect(await diagnostics.read(true)).toEqual({ kind: "unavailable", reason: "collaborator" })
  expect(await second).toMatchObject({ kind: "diagnostics", checks: [{ site: "www" }, { site: "music", jobs: [] }], signals: [{ job: "account", kind: "unrecognised" }] })
})

test("a passing check in another tab cannot clear an item failure or count it as tested", async () => {
  const tabs = [4, 5].map(tabId => ({ tabId, acct, privateTab: false, site: "music" as const }))
  const journal = structuredClone(emptyMonitorJournal)
  const failure = (job: "itemInfo" | "castState") => ({
    tabId: 4,
    active: true,
    evidence: { kind: "diagnostic" as const },
    signal: signalValue("unrecognised", { site: "music", job, feature: null })
  })
  const evidence = { ...journal, signals: [failure("itemInfo"), failure("castState")] }
  const { diagnostics, runs } = world({ tabs, journal: evidence })
  const result = await diagnostics.read(true)
  if (result.kind !== "diagnostics") throw Error("check failed")
  expect(result.checks.find(c => c.site === "music")).toEqual({
    site: "music",
    at: 77,
    jobs: [
      { job: "account", ok: true },
      { job: "castState", ok: true, otherTab: true },
      { job: "nowPlaying", ok: true }
    ],
    skipped: [{ job: "itemInfo", reason: "item" }]
  })
  expect(JSON.stringify(result)).not.toContain("tabId")
  expect(runs).toEqual([
    [5, "deliver"],
    [5, "account"],
    [5, "castState"],
    [5, "nowPlaying"],
    [5, "deliver"]
  ])
  evidence.signals[0]!.active = false
  evidence.passed = [{ tabId: 4, site: "music", job: "itemInfo" }]
  const pending = await diagnostics.read(false)
  if (pending.kind !== "diagnostics") throw Error("read failed")
  expect(pending.checks.find(c => c.site === "music")?.skipped).toEqual([{ job: "itemInfo", reason: "item" }])
  Object.assign(evidence.signals[0]!, { cleared: true })
  const next = await diagnostics.read(false)
  if (next.kind !== "diagnostics") throw Error("read failed")
  expect(next.signals.find(s => s.job === "itemInfo")?.cleared).toBe(true)
  expect(next.checks.find(c => c.site === "music")?.skipped).toEqual([])
  expect(runs).toHaveLength(5)
})

test("signed out and missing tabs explain the skipped reads without additional attempts", async () => {
  const { diagnostics, runs } = world({
    tabs: [
      { tabId: 4, acct: null, privateTab: false, site: "www" },
      { tabId: 5, acct, privateTab: true, site: "music" }
    ]
  })
  expect(await diagnostics.read(true)).toMatchObject({
    checks: [
      {
        site: "www",
        jobs: [{ job: "account", ok: true }],
        skipped: [
          { job: "accountLabel", reason: "account" },
          { job: "playlists", reason: "account" }
        ]
      },
      {
        site: "music",
        jobs: [],
        skipped: [
          { job: "account", reason: "tab" },
          { job: "castState", reason: "tab" },
          { job: "nowPlaying", reason: "tab" }
        ]
      }
    ]
  })
  expect(runs).toEqual([
    [4, "deliver"],
    [4, "account"],
    [4, "deliver"]
  ])
})
