import { expect, test } from "bun:test"
import type { TabPing } from "../../shared/contracts/tabs"
import type { Site } from "../../shared/contracts/vocabulary"
import type { NativeTab, TabContext, TabNativePort, TabReply } from "../tabs/ports"
import { seeOpenTabs, type OpenTabPorts } from "./open-tabs"
import { a, b, nativeTab, signedIn, signedOut } from "../../../tools/fixtures/tabs/harness"

function browser(tabs: NativeTab[], pings: Map<number, TabReply<TabPing>>) {
  const open = new Map(tabs.map(tab => [tab.tabId, tab]))
  const calls: string[] = [],
    seen: TabContext[] = []
  let core = (tabId: number, _site: Site) => {
    pings.set(tabId, { kind: "answered", result: signedIn(b) })
    return true
  }
  let onSeen = async (_context: TabContext) => {}
  const native: Pick<TabNativePort, "query" | "get" | "ping"> = {
    async query(site) {
      calls.push(`query:${site}`)
      return { kind: "tabs", tabs: [...open.values()] }
    },
    async get(tabId) {
      calls.push(`get:${tabId}`)
      const tab = open.get(tabId)
      return tab ? { kind: "tab", tab } : { kind: "gone" }
    },
    async ping(tabId) {
      calls.push(`ping:${tabId}`)
      return pings.get(tabId) ?? { kind: "failed", failure: "transport" }
    }
  }
  const ports: OpenTabPorts = {
    native,
    async ensureCore(tabId, site) {
      calls.push(`core:${tabId}:${site}`)
      return core(tabId, site)
    },
    async seen(context) {
      seen.push(context)
      await onSeen(context)
    }
  }
  return {
    ports,
    calls,
    seen,
    open,
    core(fn: typeof core) {
      core = fn
    },
    onSeen(fn: typeof onSeen) {
      onSeen = fn
    }
  }
}
const answered = (result: TabPing): TabReply<TabPing> => ({ kind: "answered", result })

test("open normal tabs reach claiming most recently used first, each account once", async () => {
  const pings = new Map([
    [1, answered(signedIn(a))],
    [2, answered(signedIn(a))],
    [3, answered(signedOut())],
    [4, answered(signedIn(b))]
  ])
  const h = browser(
    [
      nativeTab(1, { lastAccessed: 10 }),
      nativeTab(2, { lastAccessed: 30 }),
      nativeTab(3, { lastAccessed: 40 }),
      nativeTab(4, { lastAccessed: 20 }),
      nativeTab(5, { lastAccessed: 50, incognito: true, windowId: 2 }),
      nativeTab(6, { lastAccessed: 60, site: null })
    ],
    pings
  )
  await seeOpenTabs(h.ports, new AbortController().signal)
  expect(h.seen.map(context => [context.tab.tabId, context.info.acct])).toEqual([
    [2, a],
    [4, b]
  ])
  expect<unknown>(h.seen[0]).toEqual({ tab: nativeTab(2, { lastAccessed: 30 }), info: signedIn(a) })
  expect(h.calls, "private and non-YouTube tabs are never touched, and a seen account's older tab is only pinged").toEqual(["query:all", "ping:3", "ping:2", "get:2", "ping:4", "get:4", "ping:1"])
})

test("a tab with no core gets one before its ping, so a site with no feature on still claims", async () => {
  const pings = new Map<number, TabReply<TabPing>>([[2, { kind: "failed", failure: "timeout" }]])
  const h = browser([nativeTab(1, { lastAccessed: 2 }), nativeTab(2, { lastAccessed: 1, site: "music" }), nativeTab(3, { lastAccessed: 0 })], pings)
  h.core((tabId, site) => {
    if (tabId === 3) return false
    pings.set(tabId, answered({ ...signedIn(b), site }))
    return true
  })
  await seeOpenTabs(h.ports, new AbortController().signal)
  expect(h.seen.map(context => [context.tab.tabId, context.info.acct])).toEqual([[1, b]])
  expect(h.calls, "a slow core gets no second copy, and a refused injection skips the tab").toEqual(["query:all", "ping:1", "core:1:www", "ping:1", "get:1", "ping:2", "ping:3", "core:3:www"])
})

test("a tab that closes, leaves its site or answers for another site before it is shown is skipped", async () => {
  const pings = new Map([
    [1, answered(signedIn(a))],
    [2, answered(signedIn(b))],
    [3, answered({ ...signedIn(b), site: "music" })]
  ])
  const h = browser([nativeTab(1, { lastAccessed: 3 }), nativeTab(2, { lastAccessed: 2 }), nativeTab(3, { lastAccessed: 1 })], pings)
  const ping = h.ports.native.ping
  h.ports.native.ping = async (tabId, milliseconds, signal) => {
    const reply = await ping(tabId, milliseconds, signal)
    if (tabId === 1) h.open.delete(1)
    if (tabId === 2) h.open.set(2, nativeTab(2, { lastAccessed: 2, site: "music" }))
    return reply
  }
  await seeOpenTabs(h.ports, new AbortController().signal)
  expect(h.seen).toEqual([])
})

test("aborting stops before the next tab, and no tab list means nothing to show", async () => {
  const pings = new Map([
    [1, answered(signedIn(a))],
    [2, answered(signedIn(b))]
  ])
  const h = browser([nativeTab(1, { lastAccessed: 2 }), nativeTab(2, { lastAccessed: 1 })], pings)
  const stop = new AbortController()
  h.onSeen(async () => stop.abort())
  await seeOpenTabs(h.ports, stop.signal)
  expect(h.seen.map(context => context.tab.tabId)).toEqual([1])
  const none = browser([], new Map())
  none.ports.native.query = async () => ({ kind: "unavailable" })
  await seeOpenTabs(none.ports, new AbortController().signal)
  expect(none.seen).toEqual([])
})
