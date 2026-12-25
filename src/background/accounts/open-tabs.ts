import type { AccountKey } from "../../shared/model"
import type { Site } from "../../shared/contracts/vocabulary"
import type { TabPing } from "../../shared/contracts/tabs"
import type { TabContext, TabNativePort } from "../tabs/ports"
import { CANDIDATE_MS } from "../tabs/tabs"

export type OpenTabPorts = {
  readonly native: Pick<TabNativePort, "query" | "get" | "ping">
  /** Puts the core into a tab that has none, so it can answer a ping. Before consent no tab has one. */
  ensureCore(tabId: number, site: Site): Promise<boolean>
  /** The path a tab's hello takes: `Accounts.onSeen`, which checks the label and then claims. */
  seen(context: TabContext): Promise<unknown>
}

/**
 * After Agree, shows each open normal-window YouTube tab's account to `seen`, most recently used first and each account once, so
 * the first signed-in account claims without a reload (ACC-30). A tab whose core doesn't answer gets one first, because a site
 * with no feature on registers no scripts and its tabs never say hello.
 */
export async function seeOpenTabs(ports: OpenTabPorts, signal: AbortSignal): Promise<void> {
  const listed = await ports.native.query("all")
  if (listed.kind !== "tabs") return
  const tabs = listed.tabs.filter((tab): tab is typeof tab & { readonly site: Site } => !tab.incognito && tab.site !== null).sort((left, right) => right.lastAccessed - left.lastAccessed)
  const seenAccounts = new Set<AccountKey>()
  for (const tab of tabs) {
    if (signal.aborted) return
    const info = await reach(ports, tab.tabId, tab.site, signal)
    if (!info?.signedIn || seenAccounts.has(info.acct)) continue
    const current = await ports.native.get(tab.tabId)
    if (signal.aborted || current.kind !== "tab" || current.tab.incognito || current.tab.site !== tab.site) continue
    seenAccounts.add(info.acct)
    await ports.seen({ tab: { ...current.tab, site: tab.site }, info })
  }
}

async function reach(ports: OpenTabPorts, tabId: number, site: Site, signal: AbortSignal): Promise<TabPing | undefined> {
  let ping = await ports.native.ping(tabId, CANDIDATE_MS, signal)
  if (ping.kind === "failed" && (ping.failure === "transport" || ping.failure === "invalid-answer") && !signal.aborted) {
    if (!(await ports.ensureCore(tabId, site))) return
    ping = await ports.native.ping(tabId, CANDIDATE_MS, signal)
  }
  return ping.kind === "answered" && ping.result.site === site ? ping.result : undefined
}
