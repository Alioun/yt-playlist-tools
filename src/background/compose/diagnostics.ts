import type { Monitor } from "../monitor/monitor"
import type { Requester, TabContext, TabLookup, Tabs } from "../tabs/ports"
import type { BuildId, Job, Site } from "../../shared/contracts"
import { isCheckRead, type CheckRead, type SkippedRead, type UiCheck, type UiDiagnostics, type UiSignal } from "../../shared/contracts/ui-pages"
import type { AccountKey } from "../../shared/model"

// One read per read job that needs no item, as Check now runs them (HEALTH-23). Account jobs need a signed-in tab.
const reads: Readonly<Record<Site, readonly { readonly job: CheckRead; readonly account: boolean }[]>> = {
  www: [
    { job: "account", account: false },
    { job: "accountLabel", account: true },
    { job: "playlists", account: true }
  ],
  music: [
    { job: "account", account: false },
    { job: "castState", account: false },
    { job: "nowPlaying", account: false }
  ]
}

/**
 * Diagnostics' session evidence (HEALTH-22 to HEALTH-24): the breakage signals the Monitor holds for every open tab's
 * account, and Check now, which runs each site's read jobs once in its most recent normal tab and writes nothing.
 * The jobs' own signals reach the Monitor through the tab, which Check now has deliver them before it answers.
 * A check is kept until the worker stops.
 */
export function createDiagnostics(deps: {
  readonly tabs: Pick<Tabs, "known" | "runIn">
  tab(tabId: number): Promise<TabLookup>
  /** Asks a tab to send its waiting health reports. Answers with the batches that page has lost so far, or `null` when it can't say. */
  deliver(tabId: number): Promise<number | null>
  readonly monitor: Pick<Monitor, "diagnostics">
  readonly build: BuildId
  consented(): boolean
  now(): number
}) {
  type Attempt = UiCheck & { readonly tabId: number }
  let checks: readonly Attempt[] = []
  // Normal tabs only: a private tab's evidence stays in that window, and Check now never reads YouTube there.
  async function open(): Promise<{ readonly context: TabContext; readonly acct: AccountKey | null }[]> {
    const rows: { readonly context: TabContext; readonly acct: AccountKey | null }[] = []
    for (const known of await deps.tabs.known({ kind: "all" })) {
      if (known.privateTab) continue
      const lookup = await deps.tab(known.tabId).catch(() => null)
      if (lookup?.kind !== "tab" || lookup.tab.site === null || lookup.tab.incognito || lookup.tab.discarded || lookup.tab.frozen) continue
      const site = lookup.tab.site
      rows.push({
        acct: known.acct,
        context: { tab: { ...lookup.tab, site }, info: known.acct === null ? { site, build: deps.build, signedIn: false, acct: null } : { site, build: deps.build, signedIn: true, acct: known.acct } }
      })
    }
    return rows.sort((x, y) => y.context.tab.lastAccessed - x.context.tab.lastAccessed)
  }
  async function check(serving: { readonly context: TabContext; readonly acct: AccountKey | null }): Promise<Attempt> {
    const { site } = serving.context.tab
    const req: Requester = { windowId: serving.context.tab.windowId, incognito: false, activeTabId: serving.context.tab.tabId }
    const jobs = []
    for (const read of reads[site]) {
      if (read.account && serving.acct === null) continue
      const invocation = (read.account ? { job: { kind: read.job }, acct: serving.acct } : { job: { kind: read.job } }) as never
      const outcome = await deps.tabs
        .runIn<Job>(serving.context.tab.tabId, invocation, { site, req, account: serving.acct === null ? { kind: "any" } : { kind: "account", acct: serving.acct, signedIn: true } })
        .catch(() => null)
      jobs.push({ job: read.job, ok: outcome?.kind === "result" && outcome.result.ok })
    }
    return { site, tabId: serving.context.tab.tabId, at: deps.now(), jobs }
  }
  function coverage(site: Site, result: readonly Attempt[], unresolved: Map<CheckRead, Set<number>>): UiCheck {
    const attempt = result.find(row => row.site === site)
    const jobs = (attempt?.jobs ?? []).map(job => (job.ok && [...(unresolved.get(job.job) ?? [])].some(tabId => tabId !== attempt?.tabId) ? { ...job, otherTab: true as const } : job))
    const skipped: SkippedRead[] = []
    const routine = reads[site].map(read => read.job)
    for (const job of new Set([...routine, ...unresolved.keys()])) {
      if (jobs.some(row => row.job === job)) continue
      const reason = !attempt ? "tab" : routine.includes(job) ? "account" : job === "ownedPlaylists" || job === "accountLabel" ? "manual" : "item"
      skipped.push({ job, reason })
    }
    return { site, at: attempt?.at ?? 0, jobs, skipped }
  }
  function evidence(journals: readonly Awaited<ReturnType<Monitor["diagnostics"]>>[], result: readonly Attempt[]) {
    const outstanding = { www: new Map<CheckRead, Set<number>>(), music: new Map<CheckRead, Set<number>>() }
    const seen = new Map<string, UiSignal>()
    for (const journal of journals)
      for (const row of journal?.signals ?? []) {
        const s = row.signal,
          shape = s.shape === null ? null : JSON.stringify(s.shape).slice(0, 2048)
        const cleared = !row.active && journal?.passed.some(pass => pass.tabId === row.tabId && pass.site === s.site && (pass.job === null || pass.job === s.job))
        if (!cleared && isCheckRead(s.job) && s.kind !== "fell-back" && s.kind !== "cosmetic" && s.kind !== "resolver-ambiguous") {
          const pending = outstanding[s.site]
          const tabs = pending.get(s.job) ?? new Set<number>()
          tabs.add(row.tabId)
          pending.set(s.job, tabs)
        }
        const signal: UiSignal = {
          ...(cleared ? { cleared: true } : {}),
          site: s.site,
          feature: s.feature,
          job: s.job,
          route: s.route,
          kind: s.kind,
          pageType: s.pageType,
          clientVersion: s.clientVersion,
          shape,
          count: s.count,
          firstSeen: s.firstSeen,
          lastSeen: s.lastSeen
        }
        seen.set(JSON.stringify([signal.site, signal.feature, signal.job, signal.route, signal.kind, signal.pageType, shape, row.tabId]), signal)
      }
    return {
      signals: [...seen.values()].sort((x, y) => x.firstSeen - y.firstSeen).slice(-200),
      checks: result.length ? [coverage("www", result, outstanding.www), coverage("music", result, outstanding.music)] : []
    }
  }
  return {
    async read(run: boolean): Promise<UiDiagnostics> {
      const rows = await open()
      const serving = { www: rows.find(row => row.context.tab.site === "www"), music: rows.find(row => row.context.tab.site === "music") }
      let result = checks
      if (run) {
        if (!deps.consented()) return { kind: "refused", reason: "consent" }
        const targets = [serving.www, serving.music].filter(tab => tab !== undefined)
        if (!targets.length) return { kind: "refused", reason: "no-tab" }
        const checked = await Promise.all(
          targets.map(async tab => {
            // The first ask settles the tab's earlier reports. Only a batch lost between this check's own two asks fails it.
            const before = await deps.deliver(tab.context.tab.tabId).catch(() => null)
            const answer = await check(tab)
            const after = await deps.deliver(tab.context.tab.tabId).catch(() => null)
            return before !== null && after === before ? answer : null
          })
        )
        const confirmed = checked.filter(answer => answer !== null)
        if (confirmed.length !== targets.length) return { kind: "unavailable", reason: "collaborator" }
        result = confirmed
      }
      const journals = await Promise.all(rows.map(row => deps.monitor.diagnostics(row.context).catch(() => undefined)))
      if (run) checks = result
      return { kind: "diagnostics", ...evidence(journals, result), tabs: { www: serving.www !== undefined, music: serving.music !== undefined } }
    }
  }
}
