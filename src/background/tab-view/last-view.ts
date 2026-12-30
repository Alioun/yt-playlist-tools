import type { AccountData } from "../../shared/contracts/jobs"
import { isTabView, type TabView } from "../../shared/contracts/tab-view"
import type { TabPing } from "../../shared/contracts/tabs"
import { isSite, type Site } from "../../shared/contracts/vocabulary"
import { isAccountKey, type AccountKey } from "../../shared/model/validation"
import type { TabViewProducer } from "../tabs/ports"

/** The slice of `storage.session` that holds last views. Session storage stays in memory, so it answers while the store's IndexedDB still opens. */
export type LastViewArea = {
  get(keys: string | null): Promise<Record<string, unknown>>
  set(items: Record<string, unknown>): Promise<void>
  remove(keys: string[]): Promise<void>
}
export type ViewScope = { readonly site: Site; readonly account: AccountData }
/** Produces a scope's view without a tab, and names the accounts beyond the kept ones that should have one. */
export type ScopeSource = {
  accounts(): Promise<readonly AccountKey[]>
  produce(scope: ViewScope): Promise<TabView | null>
}

const prefix = "view:"
const sites: readonly Site[] = ["www", "music"]
const keyOf = (site: Site, acct: AccountKey | null) => `${prefix}${site}:${acct ?? ""}`
function accountOf(key: string): AccountKey | null | undefined {
  if (!key.startsWith(prefix)) return
  const [site, acct = ""] = key.slice(prefix.length).split(/:(.*)/s)
  if (!isSite(site)) return
  return acct === "" ? null : isAccountKey(acct) ? acct : undefined
}

/** The view kept for a normal tab with this site, account and build, or null. */
export async function recallLastView(area: Pick<LastViewArea, "get">, ping: TabPing): Promise<TabView | null> {
  const key = keyOf(ping.site, ping.acct)
  const view = (await area.get(key))[key]
  if (!isTabView(view) || view.private || view.site !== ping.site || view.build !== ping.build || view.signedIn !== ping.signedIn || view.acct !== ping.acct) return null
  return view
}

/**
 * Keeps a view per site and account for `recallLastView`. A change a view could show blanks every kept view at once and
 * keeps its key, so `fill` knows which accounts to produce again. A view whose production overlapped a change is not kept,
 * so a kept view is never older than the store. `forget` removes the keys too, for an owner that is gone.
 */
export function createLastViews(area: LastViewArea) {
  let generation = 0
  // Notices and pending diagnostics belong to a single tab. The kept view is shared across tabs.
  const entry = ({ pendingJobs: _pending, ...view }: TabView) => [keyOf(view.site, view.acct), { ...view, notices: [] }] as const
  // One save at a time, so each view is compared with the one kept before it.
  let saving = Promise.resolve()
  function keep(started: number, view: TabView) {
    if (view.private || started !== generation) return
    const [key, next] = entry(view)
    saving = saving.then(async () => {
      try {
        // Every open tab asks for its view, and most answers are the one kept already.
        if (JSON.stringify((await area.get(key))[key]) === JSON.stringify(next) || started !== generation) return
        await area.set({ [key]: next })
      } catch {}
    })
  }
  async function kept(): Promise<string[]> {
    return Object.keys(await area.get(null)).filter(key => key.startsWith(prefix))
  }
  function remember(producer: TabViewProducer<TabView>): TabViewProducer<TabView> {
    return {
      isView: producer.isView,
      async produce(context) {
        const started = generation
        const result = await producer.produce(context)
        if (result.kind === "view") keep(started, result.view)
        return result
      }
    }
  }
  async function stale() {
    generation++
    try {
      const keys = await kept()
      if (keys.length) await area.set(Object.fromEntries(keys.map(key => [key, null])))
    } catch {}
  }
  async function forget() {
    generation++
    try {
      const keys = await kept()
      if (keys.length) await area.remove(keys)
    } catch {}
  }
  async function fill(source: ScopeSource) {
    const started = generation
    try {
      const accounts = new Set<AccountKey | null>([null])
      for (const key of await kept()) {
        const acct = accountOf(key)
        if (acct !== undefined) accounts.add(acct)
      }
      for (const acct of await source.accounts()) accounts.add(acct)
      const views: TabView[] = []
      for (const site of sites)
        for (const acct of accounts) {
          if (started !== generation) return
          const view = await source.produce({ site, account: acct === null ? { signedIn: false, acct: null } : { signedIn: true, acct } })
          if (view && !view.private) views.push(view)
        }
      if (started === generation && views.length) await area.set(Object.fromEntries(views.map(entry)))
    } catch {}
  }
  return { remember, stale, forget, fill }
}
export type LastViews = ReturnType<typeof createLastViews>
