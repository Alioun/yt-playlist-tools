import {
  createAddFlow,
  type AccountSettings,
  type AddFlow,
  type BatchReport,
  type BatchRequest,
  type Feature,
  type Mark,
  type Opener,
  type Owner,
  type Shared,
  type Target,
  type View
} from "../add-flow/add-flow"
import { authenticateTab, runtimeTransport, timerDeadline, type RuntimePort, type TabContext } from "../adapters/runtime"
import type { NativeSender, SenderOriginPorts } from "../adapters/sender-origin"
import { createTabsExecution } from "../gather/execution"
import type { Playlists } from "../playlists/playlists"
import type { Registrar } from "../registrar/ports"
import { projectDestination } from "../router/first-run-results"
import type { StartingOwner } from "../store/store-lifecycle"
import type { Requester, Tabs } from "../tabs/ports"
import type { BuildId, FeatureId, Origin, Site } from "../../shared/contracts"
import { toastPlan, type ExplicitOutcome } from "../../shared/rules/outcomes"
import {
  tabActionContract,
  type PlaylistTitles,
  type TabActionMessages,
  type TabAddReport,
  type TabAddRequest,
  type TabCreated,
  type TabDestinations,
  type TabMembershipAnswer,
  type TabPlaylists,
  type TabUndoReport,
  type UndoHandle,
  type YouTubeChecks
} from "../../shared/contracts/tab-actions"
import type { PopupAddRequest, PopupRemoveRequest, UiMembershipAnswer, UiRemoveAnswer } from "../../shared/contracts/ui-add"
import type { JobOf } from "../../shared/contracts"
import { cacheRows } from "../../shared/model/account-cache"
import { decodeSettings } from "../../shared/model/decodeSettings"
import type { AccountKey, Filter, PlaylistId, Settings, Setup, VideoId } from "../../shared/model"
import { createRpc } from "../../shared/rpc/rpc"

type Switch = { readonly on: boolean; readonly feedback?: boolean }
type AccountView = {
  readonly setup: Setup | null
  readonly filters: ReadonlyMap<PlaylistId, Filter>
  readonly titles: Partial<Record<PlaylistId, string>>
  readonly created: Readonly<Partial<Record<PlaylistId, number>>>
}

const switches: Partial<Record<FeatureId, (settings: Settings) => Switch>> = {
  "auto-add": s => s.autoAdd,
  shortcuts: s => s.shortcuts,
  "quick-save": s => s.quickSave,
  "queue-button": s => s.queueButton,
  "watch-button": s => s.watchButton,
  "browser-menu": s => s.browserMenu,
  "any-tab-keys": s => s.anyTabKeys,
  "music-actions": s => s.musicActions,
  "music-keys": s => s.musicKeys,
  gather: s => s.gather
}

/**
 * AddFlow reads its view synchronously, so each action first loads the tab's projection into a view of its own:
 * shared settings for every feature's switch and Show feedback, Keep a list of recent adds, and the acting
 * account's setup, filters and cached playlist titles (ARC-MSG-05). A failed read loads no view.
 */
export function createAddFlowOwner(owner: Pick<StartingOwner, "readTabProjection" | "readPlaylistCache" | "markPlaylists">, writable: () => boolean) {
  // Cached titles name playlists in toasts and Recent adds; creation times hold an add to a new playlist until it's 30 s old (YT-ADD-39).
  async function cached(acct: AccountKey, incognito: boolean, site: Site): Promise<Pick<AccountView, "titles" | "created">> {
    const read = await owner.readPlaylistCache({ acct, private: incognito }).catch(() => null)
    if (read?.kind !== "cache" || read.cache === null) return { titles: {}, created: {} }
    return {
      titles: Object.fromEntries(
        cacheRows(read.cache, site)
          .filter(row => row.title)
          .map(row => [row.id, row.title])
      ),
      created: Object.fromEntries(read.cache.created.map(row => [row.id, row.at]))
    }
  }
  // A mark is the setup's own write, so it syncs; a private window writes none (YT-ADD-36).
  function mark(change: Mark, origin: Origin) {
    if (origin.kind !== "tab" && origin.kind !== "ui") return
    void owner.markPlaylists({ acct: change.acct, private: origin.incognito, marks: [{ playlist: change.playlist, mark: change.mark }] }).catch(() => {})
  }
  async function load(incognito: boolean, acct: AccountKey | null, site: Site): Promise<(View & { destinationsKnown: boolean }) | null> {
    const read = await owner.readTabProjection({ private: incognito, account: acct === null ? { kind: "unknown" } : { kind: "signed-in", acct } }).catch(() => null)
    if (read?.kind !== "projection") return null
    const projection = read.projection
    if (projection.settings.kind !== "value") return null
    const settings = decodeSettings(projection.settings.settings)
    let account: (AccountView & { readonly acct: AccountKey }) | null = null
    if (projection.account.kind === "signed-in") {
      const setup = projection.account.setup
      const filters = new Map<PlaylistId, Filter>()
      for (const entry of projection.account.filters) {
        if (entry.state.kind === "value" || entry.state.kind === "default") filters.set(entry.playlist, structuredClone(entry.state.filter) as Filter)
      }
      account = {
        acct: projection.account.acct,
        setup: setup.kind === "value" && setup.view.kind === "live" ? (structuredClone(setup.view.setup) as Setup) : null,
        filters,
        ...(await cached(projection.account.acct, incognito, site))
      }
    }
    const of = (acct: AccountKey) => (account?.acct === acct ? account : null)
    return {
      destinationsKnown: projection.account.kind === "signed-in" && projection.account.acct === acct && projection.account.setup.kind === "value" && projection.account.setup.view.acct === acct,
      shared(feature): Shared {
        const opener = opened(feature)
        // Playing now shows only while the YouTube Music section is on, whichever of its features are (YM-POP-10).
        if (opener === "playing-now") return { on: settings.musicSection, feedback: true }
        // The popup's own picker sheet answers in place, so no feature switch gates it (UI-POP-14).
        if (opener === "popup") return { on: true, feedback: true }
        const current = switches[opener]?.(settings)
        return { on: current?.on === true, feedback: current?.feedback !== false }
      },
      account(feature, acct): AccountSettings | null {
        const view = of(acct)
        return view && { targets: targets(feature, view, settings), created: view.created }
      },
      mark(change, origin) {
        // Every confirmed add clears its playlist's mark, so a playlist already in that state costs no store turn.
        const marks = of(change.acct)?.setup?.marks
        if (marks && (marks[change.playlist] ?? "clear") === change.mark) return
        mark(change, origin)
      },
      recentAdds: projection.recentAdds,
      titles: acct => of(acct)?.titles ?? {}
    }
  }
  function opened(feature: Feature): Opener {
    switch (feature.kind) {
      case "auto-add":
        return "auto-add"
      case "shortcut":
        return "shortcuts"
      case "quick-save":
      case "picker":
        return feature.opener
    }
  }
  function targets(feature: Feature, view: AccountView, settings: Settings): readonly Target[] {
    const setup = view.setup
    switch (feature.kind) {
      case "auto-add":
        return (setup?.autoAdd ?? []).map(({ pl }) => {
          const playlist = pl as PlaylistId,
            filter = view.filters.get(playlist)
          return filter ? { playlist, filter } : { playlist }
        })
      case "shortcut": {
        const shortcut = settings.shortcuts.list.find(entry => entry.id === feature.shortcut)
        if (!shortcut) return []
        const playlist = setup?.targets[feature.shortcut] ?? (shortcut.watchLaterOnEveryAccount ? "WL" : null)
        return playlist ? [{ playlist: playlist as PlaylistId }] : []
      }
      case "quick-save": {
        const playlist = feature.site === "music" ? setup?.musicSave : setup?.quickSave
        return playlist ? [{ playlist: playlist as PlaylistId }] : []
      }
      case "picker":
        return []
    }
  }
  // Undo carries no view, so its marks always reach the store.
  const port: Owner = { writable, mark }
  return { port, load }
}

export type ActingTab = { readonly tabId: number; readonly incognito: boolean; readonly site: Site }
/**
 * How a YouTube Music picker's check marks ended. "noYouTubeTab" is an expected limit, because YouTube Music's own
 * answer carries none and only an open YouTube tab can supply them. "incomplete" had a tab to ask and still lacks some.
 */
export type MusicChecks = "complete" | "incomplete" | "noYouTubeTab"
export type Actions = {
  readonly flow: AddFlow
  /** A gather's batch, once the projection is loaded, so it records Recent adds only while Keep a list of recent adds is on (DATA-52). */
  batch(request: BatchRequest, origin: Origin): Promise<BatchReport>
  /** An explicit add in a tab the background chose, as that tab's account (YT-ANY-05, YT-BM-04). */
  addInTab(tab: ActingTab, request: TabAddRequest): Promise<TabAddReport>
  /** Playing now's save in the tab it read, only while that tab still shows `acct` in the popup's window kind (ARC-ACC-68). */
  addFromPopup(tab: ActingTab, acct: AccountKey, request: PopupAddRequest): Promise<TabAddReport | { readonly kind: "account-changed" }>
  /** The popup picker sheet's untick and membership read, in the same tab, while it still shows `acct` (UI-POP-14, YM-POP-4). */
  removeFromPopup(tab: ActingTab, acct: AccountKey, request: PopupRemoveRequest): Promise<UiRemoveAnswer>
  membershipFromPopup(tab: ActingTab, acct: AccountKey, video: VideoId, req: Requester, youtube?: YouTubeChecks): Promise<UiMembershipAnswer>
  /** Undo of Playing now's save, in the same tab, while it still shows `acct` (YM-POP-3). */
  undoFromPopup(tab: ActingTab, acct: AccountKey, handle: UndoHandle): Promise<TabUndoReport | { readonly kind: "account-changed" }>
  settings(incognito: boolean): Promise<Settings | null>
  /** A new page load in the tab: the earlier load's toasts are gone, so their Undo handles go too (06 §6.8.2). */
  pageStarted(tabId: number): void
  dispose(): void
}

/** The add flow over the Tabs engine, and the tab routes a page's user actions use (06 §6.8.2). */
export function composeActions(deps: {
  readonly native: SenderOriginPorts & { readonly runtime: SenderOriginPorts["runtime"] & RuntimePort }
  readonly build: BuildId
  readonly owner: Pick<
    StartingOwner,
    "readTabProjection" | "readSession" | "changeSession" | "changeSetupDestination" | "readPlaylistCache" | "markPlaylists" | "changeDeviceSetting" | "refreshChannelLabels" | "changeFilterChannel"
  >
  readonly tabs: Tabs
  readonly playlists: Playlists
  /** `newest` is false once a read asked later has recorded. The recorder asks it again right before it writes. */
  readonly musicMembershipHealth?: (tab: ActingTab, acct: AccountKey, outcome: { readonly checks: MusicChecks; readonly pickerBlocked?: true; readonly at: number; newest(): boolean }) => Promise<void>
  readonly registrar: Pick<Registrar, "ensure">
  readonly writable: () => boolean
  readonly requester: (origin: Extract<Origin, { kind: "ui" }>) => Promise<Requester | null>
  /** A tab whose current video auto-add just added to a playlist, for the toolbar's tick (YT-AA-42). */
  readonly ticked?: (tabId: number) => void
  /** Opens Settings at a hash, beside the tab that asked (YT-ADD-29). */
  readonly openSettings?: (hash: string, tabId: number) => void
  readonly log?: (line: string) => void
}): Actions {
  const { native, owner, tabs, playlists, registrar } = deps
  const view = createAddFlowOwner(owner, deps.writable)
  const log = deps.log ?? (line => console.info(`[Perchling] ${line}`))
  const flow = createAddFlow({
    log,
    execution: createTabsExecution(tabs, deps.requester),
    async musicChecks({ tabId, incognito }, acct, video, playlist) {
      const req = { windowId: -1, activeTabId: tabId, incognito }
      const result = await membership({ site: "music", tabId, incognito }, acct, video, req, { need: [playlist] })
      if (result.kind === "account-changed") return { kind: "failed", failure: "account-changed" }
      return result.kind === "read" ? { kind: "rows", rows: result.rows } : { kind: "unreadable" }
    },
    owner: view.port,
    session: { read: () => owner.readSession(), change: change => owner.changeSession(change) },
    now: () => Date.now(),
    wait: ms =>
      new Promise(resolve => {
        setTimeout(resolve, ms)
      }),
    generation: () => crypto.randomUUID()
  })
  const rpc = createRpc<TabActionMessages, NativeSender>(runtimeTransport(native.runtime), { build: deps.build, deadline: timerDeadline, contract: tabActionContract })

  async function pinned(context: TabContext, acct: AccountKey | null): Promise<boolean> {
    const [known] = await tabs.known({ kind: "tab", tabId: context.origin.tabId })
    return known !== undefined && known.acct === acct && known.privateTab === context.origin.incognito
  }
  function titlesOf(loaded: View, acct: AccountKey | null, ids: readonly PlaylistId[]): PlaylistTitles {
    if (acct === null) return {}
    const known = loaded.titles(acct)
    return Object.fromEntries(ids.flatMap(id => (known[id] ? [[id, known[id]]] : [])))
  }
  async function addIn(tab: ActingTab, acct: AccountKey | null, request: TabAddRequest | PopupAddRequest): Promise<TabAddReport> {
    const loaded = await view.load(tab.incognito, acct, tab.site)
    if (acct && (request.via === "quick-save" || request.via === "shortcut") && !loaded?.destinationsKnown) {
      const [current] = await tabs.known({ kind: "tab", tabId: tab.tabId })
      return current?.acct === acct && current.privateTab === tab.incognito ? { kind: "choose", once: true } : { kind: "no-tab" }
    }
    if (!loaded) return { kind: "stopped", outcomes: {}, pending: [], feedback: false, toast: null, undo: null, titles: {} }
    const { memory: _memory, ...report } = await flow.add(request, { kind: "tab", tabId: tab.tabId, incognito: tab.incognito }, loaded)
    if (report.kind !== "report" && report.kind !== "stopped") return report
    const ids = Object.keys(report.outcomes) as PlaylistId[]
    if (ids.length)
      log(
        `add (${request.via}) ${Object.entries(report.outcomes)
          .map(([playlist, outcome]) => `${playlist}=${outcome.kind === "failed" ? outcome.failure : outcome.kind}`)
          .join(" ")}`
      )
    // A pick's toast belongs to its picker, but a save from the browser's menu or a key from any tab has no picker to plan it.
    const toast =
      report.kind === "report" && report.toast === null && request.via === "picker" && (request.opener === "browser-menu" || request.opener === "any-tab-keys")
        ? toastPlan({ kind: "quick-save", outcomes: report.outcomes as Record<PlaylistId, ExplicitOutcome> }, report.feedback)
        : report.toast
    return { ...report, toast, titles: titlesOf(loaded, acct, ids) } as TabAddReport
  }
  function requestOf(context: TabContext): Requester {
    return { windowId: context.windowId, incognito: context.origin.incognito, activeTabId: context.origin.tabId }
  }
  // Each tab's latest membership read whose health was recorded, by the order the reads were asked in.
  const membershipRecorded = new Map<number, number>()
  let membershipReads = 0
  /**
   * The tab's own list, or with `youtube` the second part of a YouTube Music read (YM-PICK-6). The two are separate
   * requests so the picker can show the tab's rows before the YouTube tab answers.
   */
  async function membership(tab: ActingTab, acct: AccountKey, video: VideoId, req: Requester, youtube?: YouTubeChecks): Promise<UiMembershipAnswer> {
    const at = Date.now(),
      asked = ++membershipReads
    const [known] = await tabs.known({ kind: "tab", tabId: tab.tabId })
    if (!known) return { kind: "no-tab" }
    if (known.acct !== acct || known.privateTab !== tab.incognito) return { kind: "account-changed" }
    const request = { job: { kind: "membership", videoId: video }, acct } as const
    const account = { kind: "account", acct, signedIn: true } as const
    // A read that ends after a later one's result was recorded says nothing about the tab's check marks now.
    const newest = () => (membershipRecorded.get(tab.tabId) ?? 0) <= asked
    async function health(checks: MusicChecks, blocked = false) {
      if (!newest()) return
      membershipRecorded.set(tab.tabId, asked)
      await deps.musicMembershipHealth?.(tab, acct, { checks, at, newest, ...(blocked ? { pickerBlocked: true } : {}) }).catch(() => {})
    }
    if (!youtube) {
      const outcome = await tabs.runIn<JobOf<"membership">>(tab.tabId, request, { site: tab.site, req, account })
      if (outcome.kind !== "result" || !outcome.result.ok) return { kind: "unreadable" }
      const rows = outcome.result.data
      if (tab.site === "music" && rows.every(row => row.contains !== null)) await health("complete")
      return { kind: "read", rows }
    }
    if (tab.site !== "music") return { kind: "unreadable" }
    const outcome = await tabs.serve<JobOf<"membership">>(request, { site: "www", req, account }).catch(() => null)
    const [current] = await tabs.known({ kind: "tab", tabId: tab.tabId })
    if (current !== known) return { kind: "account-changed" }
    if (outcome?.kind === "no-tab") {
      // A tried tab the registry holds for this account didn't serve, which is a failed read and not a missing YouTube tab. A tried tab that answered as another account isn't held for this one.
      const held = await tabs.known({ kind: "account", acct, scope: tab.incognito ? "private" : "normal" })
      if (!held.some(row => outcome.attempted.includes(row.tabId))) {
        await health("noYouTubeTab")
        return { kind: "no-youtube-tab" }
      }
    }
    const rows = outcome?.kind === "result" && outcome.result.ok ? outcome.result.data.filter(row => row.id !== "WL") : null
    const listed = new Set(rows?.filter(row => row.contains !== null).map(row => row.id))
    const { need } = youtube
    // With no list from either site the picker has nothing to show, and the tab's own read already reported why.
    if (rows || need) {
      const complete = rows && (need ? need.every(id => listed.has(id)) : rows.every(row => row.contains !== null))
      await health(complete ? "complete" : "incomplete", !complete && (need ? !need.some(id => listed.has(id)) : !listed.size))
    }
    return rows ? { kind: "read", rows } : { kind: "unreadable" }
  }
  const unbind = rpc.handle({
    authenticate: authenticateTab(native),
    handlers: {
      async "tab.add"({ acct, request }, context): Promise<TabAddReport> {
        if (request.site !== context.site || !(await pinned(context, acct))) return { kind: "no-tab" }
        const report = await addIn({ tabId: context.origin.tabId, incognito: context.origin.incognito, site: context.site }, acct, request)
        if (request.via === "auto-add" && report.kind === "report" && Object.values(report.outcomes).some(outcome => outcome.kind === "added")) {
          deps.ticked?.(context.origin.tabId)
        }
        return report
      },
      async "tab.remove"({ acct, request }, context) {
        if (request.site !== context.site || !(await pinned(context, acct))) return { kind: "no-tab" }
        const loaded = await view.load(context.origin.incognito, acct, context.site)
        if (!loaded) return { kind: "stopped", removed: false, playlist: request.playlist, video: request.video, undo: null }
        const { memory: _memory, ...report } = await flow.remove(request, context.origin, loaded)
        return report.kind === "removed" ? { ...report, titles: titlesOf(loaded, acct, [report.playlist]) } : report
      },
      async "tab.undo"({ acct, request }, context): Promise<TabUndoReport> {
        if (!(await pinned(context, acct))) return { kind: "no-tab" }
        const report = await flow.undo(request, context.origin)
        switch (report.kind) {
          case "undone":
            return { kind: "undone" }
          case "failed":
            return { kind: "failed", completed: report.completed, of: report.of, failure: report.failure, toast: report.toast }
          case "stopped":
            return { kind: "stopped", completed: report.completed, of: report.of }
          default:
            return { kind: report.kind }
        }
      },
      "tab.release"({ handle }) {
        flow.release(handle)
        return null
      },
      "tab.settings"(target, context) {
        const hash = "section" in target ? target.section : target.playlist ? `feature-${target.feature}&playlist=${target.playlist}` : `feature-${target.feature}`
        deps.openSettings?.(hash, context.origin.tabId)
        return null
      },
      async "tab.skip"({ acct, request }, context) {
        if (acct === null || !(await pinned(context, acct))) return { kind: "refused" }
        const report = await flow.skip(request.skip ? { kind: "skip", acct, video: request.video, playlists: "all" } : { kind: "unskip", acct, video: request.video }, context.origin)
        return { kind: report.kind === "remembered" ? "done" : "refused" }
      },
      async "tab.pause"({ acct, request }, context) {
        if (context.origin.incognito || !(await pinned(context, acct))) return { kind: "refused" }
        return { kind: (await flow.pause(request.paused)).kind === "remembered" ? "done" : "refused" }
      },
      async "tab.filterChannel"({ acct, request }, context) {
        if (acct === null || context.origin.incognito || !(await pinned(context, acct))) return { kind: "refused" }
        const { clearListed, expectedGeneration, ...rest } = request
        const change = clearListed ? { ...rest, acct, clearListedChannels: "confirmed" as const, expectedGeneration } : { ...rest, acct, clearListedChannels: "not-confirmed" as const }
        try {
          const answer = await owner.changeFilterChannel({ kind: "ui", windowId: context.windowId, incognito: false }, change)
          return { kind: answer.kind === "result" && "ok" in answer.result ? "done" : "refused" }
        } catch {
          return { kind: "refused" }
        }
      },
      async "tab.need"(request, context) {
        try {
          await registrar.ensure(context.origin.tabId, "features" in request ? { features: { site: context.site, documentId: request.documentId, until: request.until } } : request)
          return { kind: "ok" }
        } catch {
          return { kind: "failed" }
        }
      },
      async "tab.playlists"({ acct, request }, context): Promise<TabPlaylists> {
        if (acct === null || !(await pinned(context, acct))) return { kind: "noTab" }
        // A cached read never reaches YouTube; the picker asks for a refresh itself when the list is stale (YT-PK-02).
        if (!request.refresh) {
          const read = await owner.readPlaylistCache({ acct, private: context.origin.incognito }).catch(() => null)
          if (read?.kind !== "cache") return { kind: "failed" }
          return { kind: "cached", listing: read.cache === null || read.cache.listAt === null ? null : { rows: cacheRows(read.cache, context.site), at: read.cache.listAt } }
        }
        const open = await playlists.list(acct, {
          site: context.site,
          req: requestOf(context),
          ...(context.site === "www" ? { originalTab: context.origin.tabId } : {}),
          refresh: true
        })
        if (open.kind !== "open") return { kind: "failed" }
        const fresh = await (open.refresh ?? Promise.resolve(null))
        if (fresh?.kind === "listed") return { kind: "listed", listing: { rows: fresh.listing.rows, at: fresh.listing.at } }
        return { kind: fresh?.outcome.kind === "no-tab" ? "noTab" : "failed" }
      },
      async "tab.membership"({ acct, request }, context): Promise<TabMembershipAnswer> {
        if (acct === null) return { kind: "unreadable" }
        const answer = await membership({ tabId: context.origin.tabId, incognito: context.origin.incognito, site: context.site }, acct, request.video, requestOf(context), request.youtube)
        if (answer.kind === "read") return answer
        return { kind: answer.kind === "no-youtube-tab" ? "noYouTubeTab" : "unreadable" }
      },
      async "tab.create"({ acct, request }, context): Promise<TabCreated> {
        if (acct === null || !(await pinned(context, acct))) return { kind: "failed", reason: "failed" }
        const answer = await playlists
          .create(acct, { site: context.site, req: requestOf(context), originalTab: context.origin.tabId })
          .submit({ title: request.title, privacy: request.privacy, ...(request.video === null ? {} : { videoId: request.video }) })
        if (answer.kind === "created") return { kind: "created", id: answer.id }
        const outcome = answer.kind === "not-created" ? answer.outcome : null
        return { kind: "failed", reason: outcome?.kind === "result" && !outcome.result.ok && outcome.result.http === 429 ? "rateLimited" : "failed" }
      },
      async "tab.channelLabel"({ acct, request }, context) {
        if (acct === null || !(await pinned(context, acct))) return null
        await owner.refreshChannelLabels({ acct, private: context.origin.incognito, channel: request.channel }).catch(() => {})
        return null
      },
      // A device choice belongs to this browser, not the tab's account, so no account pin is needed.
      async "tab.device"({ change }, context) {
        try {
          const answer = await owner.changeDeviceSetting({ kind: "ui", windowId: context.windowId, incognito: context.origin.incognito }, change)
          return answer.kind === "confirmed" ? { kind: "confirmed" } : answer
        } catch {
          return { kind: "refused", reason: "unavailable" }
        }
      },
      async "tab.destinations"({ acct }, context): Promise<TabDestinations> {
        const unavailable = { kind: "unreadable" } as const
        if (!acct || !(await pinned(context, acct))) return unavailable
        const read = await owner.readTabProjection({ private: context.origin.incognito, account: { kind: "signed-in", acct } }).catch(() => null)
        if (read?.kind !== "projection" || !(await pinned(context, acct))) return unavailable
        const { account, settings } = read.projection
        if (settings.kind !== "value" || account.kind !== "signed-in" || account.acct !== acct || account.setup.kind !== "value" || account.setup.view.acct !== acct) return unavailable
        const setup = account.setup.view.kind === "live" ? account.setup.view.setup : null
        const quickSave = (context.site === "music" ? setup?.musicSave : setup?.quickSave) ?? null
        const list = settings.settings.shortcuts.list
        const shortcuts = Object.fromEntries(list.map(entry => [entry.id, (setup?.targets[entry.id] ?? null) as PlaylistId | null]))
        const watchLater = list.filter(entry => entry.watchLaterOnEveryAccount).map(entry => entry.id)
        return { kind: "read", acct, live: setup !== null, quickSave: quickSave as PlaylistId | null, shortcuts, watchLater }
      },
      async "tab.destination"({ acct, request }, context) {
        if (acct === null || !(await pinned(context, acct))) return { kind: "refused", reason: "unavailable" }
        const change = { kind: "setup-destination", acct, ...request } as const
        try {
          const result = await owner.changeSetupDestination(
            { kind: "ui", windowId: context.windowId, incognito: context.origin.incognito },
            { acct, destination: request.destination, expected: request.expected, playlist: request.playlist }
          )
          if (!(await pinned(context, acct))) return { kind: "refused", reason: "unavailable" }
          if (result.kind === "unchanged") {
            const read = await owner.readTabProjection({ private: context.origin.incognito, account: { kind: "signed-in", acct } })
            if (read.kind !== "projection" || !(await pinned(context, acct))) return { kind: "refused", reason: "unavailable" }
            const { account, settings } = read.projection
            const target = request.destination
            if (settings.kind !== "value" || account.kind !== "signed-in" || account.acct !== acct || account.setup.kind !== "value") return { kind: "refused", reason: "unconfirmed" }
            if (target.kind === "shortcut" && !settings.settings.shortcuts.list.some(row => row.id === target.shortcut)) return { kind: "refused", reason: "stale" }
            return projectDestination(change, { kind: "committed", view: account.setup.view })
          }
          return projectDestination(change, result)
        } catch {
          return { kind: "refused", reason: "rejected" }
        }
      }
    }
  })
  return {
    flow,
    async addInTab(tab, request) {
      const [known] = await tabs.known({ kind: "tab", tabId: tab.tabId })
      if (!known || known.privateTab !== tab.incognito) return { kind: "no-tab" }
      return addIn(tab, known.acct, request)
    },
    async addFromPopup(tab, acct, request) {
      const [known] = await tabs.known({ kind: "tab", tabId: tab.tabId })
      if (!known) return { kind: "no-tab" }
      if (known.acct !== acct || known.privateTab !== tab.incognito) return { kind: "account-changed" }
      return addIn(tab, acct, request)
    },
    async removeFromPopup(tab, acct, request) {
      const [known] = await tabs.known({ kind: "tab", tabId: tab.tabId })
      if (!known) return { kind: "no-tab" }
      if (known.acct !== acct || known.privateTab !== tab.incognito) return { kind: "account-changed" }
      const loaded = await view.load(tab.incognito, acct, tab.site)
      if (!loaded) return { kind: "failed" }
      const report = await flow.remove(request, { kind: "tab", tabId: tab.tabId, incognito: tab.incognito }, loaded)
      return report.kind === "removed" ? { kind: "removed", undo: report.undo } : report.kind === "no-tab" ? { kind: "no-tab" } : { kind: "failed" }
    },
    membershipFromPopup: membership,
    async undoFromPopup(tab, acct, handle) {
      const [known] = await tabs.known({ kind: "tab", tabId: tab.tabId })
      if (!known) return { kind: "no-tab" }
      if (known.acct !== acct || known.privateTab !== tab.incognito) return { kind: "account-changed" }
      const report = await flow.undo(handle, { kind: "tab", tabId: tab.tabId, incognito: tab.incognito })
      switch (report.kind) {
        case "undone":
          return { kind: "undone" }
        case "failed":
          return { kind: "failed", completed: report.completed, of: report.of, failure: report.failure, toast: report.toast }
        case "stopped":
          return { kind: "stopped", completed: report.completed, of: report.of }
        default:
          return { kind: report.kind }
      }
    },
    async batch(request, origin) {
      const loaded = await view.load(origin.kind === "tab" || origin.kind === "ui" ? origin.incognito : false, request.acct ?? null, "www")
      if (!loaded) return { kind: "stopped", outcomes: [], pending: [...new Set(request.videos)], undo: null }
      return flow.batch(request, origin, loaded)
    },
    async settings(incognito) {
      const read = await owner.readTabProjection({ private: incognito, account: { kind: "unknown" } }).catch(() => null)
      return read?.kind === "projection" && read.projection.settings.kind === "value" ? decodeSettings(read.projection.settings.settings) : null
    },
    // A closed tab is not heard (ARC-MOD-39). Its handles stay unused until the worker stops, since the browser gives no later tab its id.
    pageStarted(tabId) {
      membershipRecorded.delete(tabId)
      flow.releaseTab(`tab:${tabId}`)
    },
    dispose() {
      unbind()
      rpc.dispose()
      void flow.quiesce()
    }
  }
}
