import { isTabView, type TabView } from "../../shared/contracts/tab-view"
import type { TabPing } from "../../shared/contracts/tabs"
import type { TabViewProducer } from "../tabs/ports"

/** The slice of `storage.session` that holds last views. Session storage stays in memory, so it answers while the store's IndexedDB still opens. */
export type LastViewArea = {
  get(keys: string | null): Promise<Record<string, unknown>>
  set(items: Record<string, unknown>): Promise<void>
  remove(keys: string[]): Promise<void>
}

const prefix = "view:"
const keyOf = (view: Pick<TabPing, "site" | "acct">) => `${prefix}${view.site}:${view.acct ?? ""}`

/** The view last sent to a normal tab with this site, account and build, or null. */
export async function recallLastView(area: Pick<LastViewArea, "get">, ping: TabPing): Promise<TabView | null> {
  const key = keyOf(ping)
  const view = (await area.get(key))[key]
  if (!isTabView(view) || view.private || view.site !== ping.site || view.build !== ping.build || view.signedIn !== ping.signedIn || view.acct !== ping.acct) return null
  return view
}

/**
 * Keeps each normal tab's last view, per site and account, for `recallLastView`. `forget` runs on every change a view
 * could show, and a view whose production overlapped a change is not kept, so a kept view is never older than the store.
 */
export function createLastViews(area: LastViewArea) {
  let generation = 0
  function remember(producer: TabViewProducer<TabView>): TabViewProducer<TabView> {
    return {
      isView: producer.isView,
      async produce(context) {
        const started = generation
        const result = await producer.produce(context)
        // A due notice belongs to the page it was sent to, so a kept view carries none.
        if (result.kind === "view" && !result.view.private && started === generation) void area.set({ [keyOf(result.view)]: { ...result.view, notices: [] } }).catch(() => {})
        return result
      }
    }
  }
  async function forget() {
    generation++
    try {
      const keys = Object.keys(await area.get(null)).filter(key => key.startsWith(prefix))
      if (keys.length) await area.remove(keys)
    } catch {}
  }
  return { remember, forget }
}
export type LastViews = ReturnType<typeof createLastViews>
