import { expect, test } from "bun:test"
import type { TabView } from "../../shared/contracts/tab-view"
import type { TabPing } from "../../shared/contracts/tabs"
import type { TabContext, TabViewProducer } from "../tabs/ports"
import { account, wireView } from "../../../tools/fixtures/tab-view/cases"
import { build, checked } from "../../../tools/fixtures/page-link/support"
import { isAccountKey, type AccountKey } from "../../shared/model/validation"
import { createLastViews, recallLastView, type LastViewArea, type ScopeSource } from "./last-view"

function area(seed: Record<string, unknown> = {}) {
  const items = new Map(Object.entries(seed))
  const native: LastViewArea = {
    async get(keys) {
      if (keys === null) return Object.fromEntries(items)
      return items.has(keys) ? { [keys]: structuredClone(items.get(keys)) } : {}
    },
    async set(values) {
      for (const [key, value] of Object.entries(values)) items.set(key, structuredClone(value))
    },
    async remove(keys) {
      for (const key of keys) items.delete(key)
    }
  }
  return { native, items }
}
function producer(next: () => Promise<TabView | null>): TabViewProducer<TabView> {
  return {
    isView: (value): value is TabView => value !== null,
    async produce() {
      const view = await next()
      return view ? { kind: "view", view } : { kind: "unavailable" }
    }
  }
}
const context = {} as TabContext
const signedIn: TabPing = { site: "www", build, signedIn: true, acct: account }
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

test("a normal tab's view is kept without its notices and recalled for the same site, account and build", async () => {
  const { native } = area()
  const views = createLastViews(native)
  const view = { ...wireView("www"), notices: [{ kind: "not-working", features: ["quick-save"] }] } as TabView
  await views.remember(producer(async () => view)).produce(context)
  await settle()
  expect(await recallLastView(native, signedIn)).toEqual({ ...view, notices: [] })
  expect(await recallLastView(native, { site: "music", build, signedIn: true, acct: account })).toBeNull()
  expect(await recallLastView(native, { site: "www", build, signedIn: false, acct: null })).toBeNull()
})

test("a tab's pending diagnostic jobs never reach another tab through the kept view", async () => {
  const { native } = area()
  const view = wireView("www")
  await createLastViews(native)
    .remember(producer(async () => ({ ...view, pendingJobs: ["add"] })))
    .produce(context)
  await settle()
  expect(await recallLastView(native, signedIn)).toEqual(view)
})

test("a view that is kept already isn't written again, and a changed one is", async () => {
  const { native } = area()
  const writes: Record<string, unknown>[] = []
  const views = createLastViews({ ...native, set: items => (writes.push(items), native.set(items)) })
  let view = wireView("www")
  const answers = views.remember(producer(async () => view))
  for (let i = 0; i < 3; i++) {
    await answers.produce(context)
    await settle()
  }
  expect(writes).toHaveLength(1)
  view = { ...view, paused: !view.paused }
  await answers.produce(context)
  await settle()
  expect(writes).toHaveLength(2)
  expect(await recallLastView(native, signedIn)).toEqual(view)
})

test("a private tab's view is never kept", async () => {
  const { native, items } = area()
  await createLastViews(native)
    .remember(producer(async () => wireView("www", true, true)))
    .produce(context)
  await settle()
  expect(items.size).toBe(0)
})

test("a change during production keeps no view, and forget removes only kept views", async () => {
  const { native, items } = area({ tabs: { v: 1 } })
  const views = createLastViews(native)
  let release = () => {}
  const pending = views.remember(producer(() => new Promise(resolve => (release = () => resolve(wireView("www")))))).produce(context)
  await views.forget()
  release()
  await pending
  await settle()
  expect([...items.keys()]).toEqual(["tabs"])
  await views.remember(producer(async () => wireView("www"))).produce(context)
  await settle()
  expect(items.size).toBe(2)
  await views.forget()
  expect([...items.keys()]).toEqual(["tabs"])
})

test("a kept value that no longer reads as a view for this build is not recalled", async () => {
  for (const value of [{ ...wireView("www"), build: "0.0.0-other" }, { ...wireView("www"), features: "broken" }, null]) {
    const { native } = area({ [`view:www:${account}`]: value })
    expect(await recallLastView(native, signedIn)).toBeNull()
  }
})

function scopes(accounts: readonly AccountKey[] = []) {
  const produced: string[] = []
  const source: ScopeSource = {
    async accounts() {
      return accounts
    },
    async produce({ site, account: scope }) {
      produced.push(`${site}:${scope.acct ?? ""}`)
      return { ...wireView(site, scope.signedIn), signedIn: scope.signedIn, acct: scope.acct } as TabView
    }
  }
  return { source, produced }
}

test("fill keeps a view for both sites and every account without a tab, so a first page has one", async () => {
  const { native } = area()
  const { source, produced } = scopes([account])
  await createLastViews(native).fill(source)
  expect(produced.sort()).toEqual(["music:", `music:${account}`, "www:", `www:${account}`])
  expect(await recallLastView(native, signedIn)).toMatchObject({ site: "www", acct: account })
  expect(await recallLastView(native, { site: "music", build, signedIn: false, acct: null })).toMatchObject({ site: "music", acct: null })
})

test("stale blanks kept views at once, and fill produces them again for the accounts it kept", async () => {
  const other = checked(isAccountKey, "CCCCCCCCCCCCCCCC")
  const { native, items } = area({ tabs: { v: 1 } })
  const views = createLastViews(native)
  await views.fill(scopes([other]).source)
  await views.stale()
  expect(await recallLastView(native, { site: "www", build, signedIn: true, acct: other })).toBeNull()
  expect(items.get("tabs")).toEqual({ v: 1 })
  const { source, produced } = scopes()
  await views.fill(source)
  expect(produced).toContain(`www:${other}`)
  expect(await recallLastView(native, { site: "www", build, signedIn: true, acct: other })).toMatchObject({ acct: other })
})

test("a change during fill keeps nothing from it", async () => {
  const { native, items } = area()
  const views = createLastViews(native)
  let release = () => {}
  const gate = new Promise<void>(resolve => (release = resolve))
  const source: ScopeSource = {
    async accounts() {
      await gate
      return []
    },
    async produce({ site }) {
      return wireView(site, false)
    }
  }
  const pending = views.fill(source)
  await views.stale()
  release()
  await pending
  expect(items.size).toBe(0)
})

test("a view that changes and changes back at once is kept as it ended", async () => {
  const { native } = area()
  const views = createLastViews(native)
  const first = { ...wireView("www", true), signedIn: true, acct: account } as TabView
  const second = { ...first, features: [] } as TabView
  await views.remember(producer(async () => first)).produce(context)
  await settle()
  await Promise.all([second, first].map(view => views.remember(producer(async () => view)).produce(context)))
  await settle()
  await settle()
  expect(await recallLastView(native, signedIn)).toEqual({ ...first, notices: [] })
})
