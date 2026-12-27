import type { BuildId, Site } from "../../shared/contracts/vocabulary"
import { isTabView, type TabView } from "../../shared/contracts/tab-view"
import { tabMessages, type TabMessages } from "../../shared/contracts/tabs"
import { siteBundles } from "../../shared/features/registration"
import { createRpcCaller } from "../../shared/rpc/rpc"
import type { NativeBrowser } from "../adapters/browser"
import { tabTarget, timerDeadline } from "../adapters/runtime"

/**
 * Tells every open tab which sites Perchling may run on (FT-51). The browser hides the addresses of tabs on a site without
 * access, so the core in each tab decides. A tab too busy to answer still acts on the message once it can. A read that a
 * later change overtakes tells nobody.
 */
export function createAccessNotice(native: Pick<NativeBrowser, "permissions" | "tabs">, build: BuildId) {
  let latest = 0
  return async () => {
    const turn = ++latest
    try {
      const tabs = await native.tabs.query({})
      const sites: Site[] = []
      for (const site of ["www", "music"] as const) if (await native.permissions.contains({ origins: [siteBundles[site].match] })) sites.push(site)
      if (turn !== latest) return
      for (const { id } of tabs) {
        if (id === undefined) continue
        const caller = createRpcCaller<TabMessages<TabView>>(tabTarget(native.tabs, id), { build, deadline: timerDeadline, contract: tabMessages(isTabView) })
        void caller.call("bg.access", sites).finally(caller.dispose)
      }
    } catch {}
  }
}
