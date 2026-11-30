import { expect, test } from "bun:test"
import type { TabView } from "../../shared/contracts/tab-view"
import type { TabPing } from "../../shared/contracts/tabs"
import type { TabContext, TabViewProducer } from "../tabs/ports"
import { account, wireView } from "../../../tools/fixtures/tab-view/cases"
import { build } from "../../../tools/fixtures/page-link/support"
import { createLastViews, recallLastView, type LastViewArea } from "./last-view"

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
