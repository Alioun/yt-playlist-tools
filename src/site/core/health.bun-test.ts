import { expect, test } from "bun:test"
import { createSiteHealth, HEALTH_SEND_MS } from "./health"
import type { BreakageSignal } from "../../shared/contracts/diagnostics"
import type { TabHealthReport } from "../../shared/contracts/tab-health"
import { context, monitorWorld, signalValue, syntheticHealthFacts } from "../../../tools/fixtures/monitor/harness"

function reporter(site: BreakageSignal["site"] = "www", acknowledged: () => Promise<boolean> = async () => true) {
  let now = 10_000
  const timers: { at: number; run: () => void }[] = [], batches: (readonly TabHealthReport[])[] = []
  let listener: (signal: BreakageSignal) => void = () => {}
  const health = createSiteHealth({
    site, now: () => now, online: () => true, send: reports => { batches.push(reports); return acknowledged() },
    later(run, ms) { const timer = { at: now + ms, run }; timers.push(timer); return () => { timers.splice(timers.indexOf(timer), 1) } },
    page: { onSignal(fn) { listener = fn; return () => {} }, state: { kind: "ready", snapshot: { pageType: "watch" } } as never }
  })
  function advance(ms: number) {
    now += ms
    for (const timer of [...timers].sort((x, y) => x.at - y.at)) if (timer.at <= now) { timers.splice(timers.indexOf(timer), 1); timer.run() }
  }
  const signal = (kind: BreakageSignal["kind"], job: BreakageSignal["job"] = "add"): BreakageSignal => ({ site, feature: null, job, route: "service.add" as never,
    kind, watchId: null, shape: null, clientVersion: null, pageType: "watch", count: 1, firstSeen: now, lastSeen: now })
  return { health, batches, advance, emit: (value: BreakageSignal) => listener(value), signal }
}
const kinds = (batch: readonly TabHealthReport[] | undefined) => batch?.map(report => report.kind === "signal" ? report.signal.kind : report.kind)

test("signals go out in one batch, then at most every 5 s, and a repeated one goes only once (HEALTH-28)", () => {
  const r = reporter()
  r.emit(r.signal("missing")); r.emit(r.signal("missing")); r.emit(r.signal("unrecognised"))
  r.advance(0)
  expect(kinds(r.batches[0])).toEqual(["missing", "unrecognised"])
  r.emit(r.signal("rejected"))
  r.advance(HEALTH_SEND_MS - 1)
  expect(r.batches).toHaveLength(1)
  r.advance(1)
  expect(kinds(r.batches[1])).toEqual(["rejected"])
})

test("Check now's delivery sends what's waiting at once and settles only when the background has it (HEALTH-23)", async () => {
  const waiting: (() => void)[] = []
  const r = reporter("www", () => new Promise<boolean>(resolve => { waiting.push(() => resolve(true)) }))
  r.emit(r.signal("missing"))
  r.advance(0)
  r.emit(r.signal("unrecognised"))
  let settled = false
  const delivery = r.health.deliver().then(() => { settled = true })
  expect(kinds(r.batches[1])).toEqual(["unrecognised"])
  await Promise.resolve()
  expect(settled).toBe(false)
  for (const acknowledge of waiting) acknowledge()
  await delivery
  expect(settled).toBe(true)
  r.advance(HEALTH_SEND_MS)
  expect(r.batches).toHaveLength(2)
})

test("a batch the background didn't take counts in every later delivery answer, and its reports go again when they recur (HEALTH-23, HEALTH-28)", async () => {
  const answers = [false, true, false, true, true, false]
  const r = reporter("www", async () => answers.shift() ?? true)
  const settle = () => new Promise<void>(resolve => setTimeout(resolve))
  r.emit(r.signal("missing")); r.advance(0)
  await settle()
  expect(await r.health.deliver()).toBe(1)
  expect(await r.health.deliver()).toBe(1)
  r.emit(r.signal("missing")); r.advance(HEALTH_SEND_MS)
  expect(kinds(r.batches[1])).toEqual(["missing"])
  await settle()
  r.health.answered("add"); r.advance(HEALTH_SEND_MS)
  expect(kinds(r.batches[2])).toEqual(["success"])
  await settle()
  r.health.answered("add"); r.advance(HEALTH_SEND_MS)
  expect(kinds(r.batches[3])).toEqual(["success"])
  await settle()
  r.health.cantMeasure(); r.advance(HEALTH_SEND_MS)
  await settle()
  r.health.measured(); r.advance(HEALTH_SEND_MS)
  expect(kinds(r.batches[5])).toEqual(["measured"])
  await settle()
  r.health.measured(); r.advance(HEALTH_SEND_MS)
  expect(kinds(r.batches[6])).toEqual(["measured"])
})

test("another check's ask between a check's two asks leaves that check's lost batch countable (HEALTH-23)", async () => {
  const answers = [false]
  const r = reporter("www", async () => answers.shift() ?? true)
  const before = await r.health.deliver()
  r.emit(r.signal("unrecognised", "account"))
  // The other check asks before its own reads, and the first check's batch is lost while it waits.
  const other = await r.health.deliver()
  expect(await r.health.deliver()).not.toBe(before)
  expect(await r.health.deliver()).toBe(other)
})

test("timeouts keep up to three in a batch, since only three in a row count (HEALTH-01)", () => {
  const r = reporter()
  for (let n = 0; n < 5; n++) r.emit(r.signal("timeout"))
  r.advance(0)
  expect(kinds(r.batches[0])).toEqual(["timeout", "timeout", "timeout"])
  expect(r.batches[0]?.[0]).toMatchObject({ evidence: "job", online: true, answered: false })
})

test("Music can report the same membership error again after the background recovers through YouTube", () => {
  const r = reporter("music")
  r.emit(r.signal("unrecognised", "membership"))
  r.advance(0)
  r.emit(r.signal("unrecognised", "membership"))
  r.advance(HEALTH_SEND_MS)
  expect(r.batches.map(kinds)).toEqual([["unrecognised"], ["unrecognised"]])
})

test("after reload the first successful Music item read clears the diagnostic only in its tab", async () => {
  const h = monitorWorld(), tab = context("music"), other = context("music", false, 2)
  async function load(c: typeof tab) {
    const result = await h.producer.produce(c)
    if (result.kind !== "view") throw Error("No Music view")
    const r = reporter("music")
    r.health.observe(result.view.statuses, result.view.pendingJobs)
    expect(result.view.statuses.every(row => row.state === "working")).toBe(true)
    return r
  }
  try {
    for (const c of [tab, other]) h.seedContext(c, { visible: true, fullscreen: false }, syntheticHealthFacts("music"))
    const signal = signalValue("unrecognised", { site: "music", feature: null, job: "itemInfo" })
    await h.monitor.signal(tab, signal, { kind: "job", online: true, otherRequestsAnswer: true })
    await h.monitor.reloadPassed(tab, 1)
    const healthy = await load(other)
    healthy.health.answered("itemInfo")
    await healthy.health.deliver()
    expect(healthy.batches).toEqual([])
    const fresh = await load(tab)
    fresh.health.answered("nowPlaying")
    fresh.health.answered("itemInfo")
    fresh.health.answered("itemInfo")
    await fresh.health.deliver()
    expect(fresh.batches).toEqual([[{ kind: "success", job: "itemInfo", at: 10_000 }]])
    for (const report of fresh.batches.flat()) if (report.kind === "success") await h.monitor.succeeded(tab, report.job, report.at)
    expect((await h.monitor.diagnostics(tab))?.signals[0]?.cleared).toBe(true)
    const recovered = await load(tab)
    recovered.health.answered("itemInfo")
    await recovered.health.deliver()
    expect(recovered.batches).toEqual([])
  } finally { await h.dispose() }
})

test("a complete Music membership read clears a previous partial response recorded in the background", () => {
  const r = reporter("music")
  r.health.answered("membership", false)
  r.advance(0)
  expect(r.batches).toEqual([])
  r.health.answered("membership")
  r.advance(0)
  expect(r.batches).toEqual([[{ kind: "success", job: "membership", at: 10_000 }]])
})

test("a success goes only for a job with a signal, and after it the job's failure is reported again (HEALTH-12)", () => {
  const r = reporter()
  r.health.answered("membership")
  r.emit(r.signal("missing")); r.advance(0)
  r.health.answered("add"); r.advance(HEALTH_SEND_MS)
  expect(kinds(r.batches[1])).toEqual(["success"])
  r.emit(r.signal("missing")); r.advance(HEALTH_SEND_MS)
  expect(kinds(r.batches[2])).toEqual(["missing"])
  expect(r.batches.flat().filter(report => report.kind === "success")).toEqual([{ kind: "success", job: "add", at: 10_000 }])
})

test("a feature's own breakage names the feature; a measurable playback is sent only after one that wasn't (HEALTH-11)", () => {
  const r = reporter()
  r.health.measured()
  r.health.itemUnrecognised("shortcuts"); r.health.cantMeasure(); r.health.measured()
  r.advance(0)
  expect(r.batches[0]?.map(report => report.kind === "signal" ? [report.signal.kind, report.signal.feature, report.evidence] : [report.kind]))
    .toEqual([["item-unrecognised", "shortcuts", "diagnostic"], ["cannot-measure", "auto-add", "playback"], ["measured"]])
})

test("only a visible page with too few recognised cards reports them missing (HEALTH-02)", () => {
  const r = reporter()
  const settled = { kind: "page-settle", site: "www", anchor: "www-cards", navigation: {} as never, delayMs: 3000, relevant: true, distinctMainLinks: 8, recognised: 1 } as const
  r.health.settled({ ...settled, visible: false, anchorMissing: true })
  r.health.settled({ ...settled, visible: true, anchorMissing: false, recognised: 7 })
  r.health.settled({ ...settled, visible: true, anchorMissing: true })
  r.advance(0)
  expect(r.batches[0]).toEqual([{ kind: "anchor", anchor: "www-cards", signal: expect.objectContaining({ kind: "anchor-missing", feature: null }),
    observation: { relevant: true, visible: true, settledMs: 3000, distinctMainLinks: 8, recognised: 1 } }])
})

test("the player bar can return before navigation without a write", async () => {
  const r = reporter("music")
  r.health.playerBarMissing()
  r.advance(0)
  r.health.anchorPresent("music-player-bar")
  r.health.navigated()
  r.advance(HEALTH_SEND_MS)
  expect(kinds(r.batches[1])).toEqual(["anchor-present", "navigation"])
})

test("a later item checks only lost commands and reports only the command that returned", async () => {
  let checks = 0
  const received: TabHealthReport[] = []
  const health = createSiteHealth({
    site: "music", now: () => 10, online: () => true, later: () => () => {},
    send: async reports => { received.push(...reports); return true },
    page: {
      onSignal: () => () => {},
      state: { kind: "unavailable" },
      probe: async () => {
        checks++
        return { ok: true, report: { site: "music", entries: [
          { id: "like", present: true }, { id: "insert", present: false }, { id: "save", present: true }
        ] } } as never
      }
    }
  })
  health.recheck()
  expect(checks).toBe(0)
  health.observe([{ feature: "music-actions", state: "not-working", jobs: ["like", "queueInsert"], kinds: ["missing"],
    actions: ["like", "queue"], anchors: [], missingCommands: ["like" as never, "insert" as never] }])
  health.recheck()
  health.recheck()
  await Promise.resolve()
  await health.deliver()
  expect(checks).toBe(1)
  expect(received).toEqual([{ kind: "command-present", watchId: "like" as never, at: 10 }])
  health.dispose()
})

test("an account warning and a blocked picker allow fresh reads and pace repeated item events", async () => {
  const calls: string[] = []
  const health = createSiteHealth({
    site: "music", now: () => 10, online: () => true, later: () => () => {}, send: async () => true,
    page: { onSignal: () => () => {}, state: { kind: "unavailable" } },
    checkAccount: async () => { calls.push("account") },
    checkMembership: async video => { calls.push(video) }
  })
  health.observe([{ feature: "music-keys", state: "not-working", jobs: ["account", "membership"], kinds: ["missing"],
    actions: ["picker"], anchors: [], pickerBlocked: true }])
  health.recheck("synthetic01" as never)
  health.recheck("synthetic02" as never)
  expect(calls).toEqual(["account", "synthetic01"])
  health.observe([])
  await Promise.resolve()
  health.recheck("synthetic03" as never)
  expect(calls).toEqual(["account", "synthetic01"])
  health.dispose()
})

test("late failures cannot reopen a newer healthy read that needed no report", () => {
  const r = reporter()
  const late = r.signal("missing")
  r.advance(10)
  r.health.answered("add")
  r.emit(late)
  r.advance(0)
  expect(r.batches).toEqual([])
  r.advance(10)
  r.emit(r.signal("missing"))
  r.health.answered("add", true, 10_010)
  r.health.answered("add", true, 10_030)
  r.advance(0)
  expect(r.batches[0]?.map(report => report.kind === "success" ? report.at : report.kind)).toEqual(["signal", 10_030])
})

test("every item without its commands is counted, and a batch keeps three at most", () => {
  const r = reporter("music")
  r.emit(r.signal("unrecognised", "itemInfo"))
  r.advance(0)
  for (let n = 0; n < 5; n++) r.emit(r.signal("unrecognised", "itemInfo"))
  r.advance(HEALTH_SEND_MS)
  expect(r.batches.map(batch => batch.length)).toEqual([1, 3])
})
