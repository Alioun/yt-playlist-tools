import { composePlayingQueue, notifyQueueLink } from "./playing-queue"
import { createAccounts } from "../accounts/accounts"
import { createClaiming, readOwnedPlaylists } from "../accounts/claiming"
import { seeOpenTabs } from "../accounts/open-tabs"
import { composeAccountLabel } from "./account-label"
import { composeActions, type Actions, type ActingTab, type MusicChecks } from "./actions"
import { composeAnyTab } from "./any-tab"
import { composePlayingNow, createPlayingSave, createPlayingUndo, createPopupItem } from "./playing-now"
import { composeThisTab } from "./this-tab"
import { tabAskContract, type TabAskMessages } from "../../shared/contracts/tab-actions"
import { createRpcCaller } from "../../shared/rpc/rpc"
import { createSiteI18n } from "../../shared/i18n"
import type { NativeBrowser } from "../adapters/browser"
import type { StorageChanges } from "../adapters/storage-snapshot"
import { pageViewKeeps } from "../../shared/model/page-view"
import { runtimeTransport, tabTarget, timerDeadline, type RuntimePort } from "../adapters/runtime"
import { createBrowserTabs } from "../adapters/tabs"
import { createPlaylists } from "../playlists/playlists"
import type { Registrar } from "../registrar/ports"
import { createUiRouter, type UiRouterPorts } from "../router/ui-playlists"
import { createAutoAddTabRouter } from "../router/tab-auto-add"
import type { RecoveryObservation } from "../../shared/contracts/ui-pages"
import { popupRecovery } from "./popup-recovery"
import { createPageStatus } from "./page-status"
import { createToolbarBadge, type ToolbarBadge } from "./badge"
import { composeMonitor } from "./monitor"
import { composeGather } from "./gather"
import { createDiagnostics } from "./diagnostics"
import { createTabHealthRouter } from "../router/tab-health"
import type { SiteDiagnostics } from "../monitor/ports"
import type { TabContext, TabLookup } from "../tabs/ports"
import type { BackgroundWriter } from "../store/owner-start"
import type { BackgroundLifecycle } from "../adapters/store-lifecycle"
import { createTabViewProducer, enabledTabFeatures, tabViewFacts } from "../tab-view/producer"
import type { LastViews, ScopeSource } from "../tab-view/last-view"
import { pageStatuses } from "../monitor/derive"
import { decodeSettings } from "../../shared/model/decodeSettings"
import { createViewPublication } from "../tab-view/publication"
import { siteBundles } from "../../shared/features/registration"
import { createTabs } from "../tabs/tabs"
import type { BuildId, RouteId } from "../../shared/contracts"
import type { AccountKey } from "../../shared/model"

async function readAccess(native: NativeBrowser) {
  const has = (origins: string[]) => native.permissions.contains({ origins })
  return { www: await has([siteBundles.www.match]), music: await has([siteBundles.music.match]), browserMenu: await native.permissions.contains({ permissions: ["contextMenus"] }) }
}
function firstRunPorts(native: NativeBrowser, owner: BackgroundWriter): UiRouterPorts["firstRun"] {
  return {
    readAccess: () => readAccess(native),
    startSync: () => owner.startSync(),
    lookup: {
      sync: {
        get: () => native.storage.sync.get(null),
        subscribe(changed) {
          const listener = () => changed()
          native.storage.sync.onChanged.addListener(listener)
          return () => native.storage.sync.onChanged.removeListener(listener)
        }
      },
      clock: { now: () => performance.now(), after: timerDeadline },
      isCurrent: () => true
    }
  }
}

async function activate(lifecycle: BackgroundLifecycle): Promise<"on" | "held"> {
  return (await lifecycle.activate()).kind === "active" ? "on" : "held"
}

/**
 * Records what a YouTube Music picker's check marks say about `membership` in that tab. YouTube Music's own answer
 * carries none, so they come from an open YouTube tab. With none open the picker says so and nothing is recorded,
 * because that is an expected limit and not breakage (YM-PICK-6).
 */
export function createMusicMembershipHealth(deps: {
  readonly tab: (tabId: number) => Promise<TabLookup>
  readonly monitor: Pick<ReturnType<typeof composeMonitor>, "succeeded" | "signal">
  readonly build: BuildId
  /** YouTube Music's shipped `membership` route, which a signal has to name. */
  readonly route: RouteId | undefined
}) {
  return async (
    tab: ActingTab,
    acct: AccountKey,
    { checks, at, newest, pickerBlocked }: { readonly checks: MusicChecks; readonly pickerBlocked?: true; readonly at: number; newest(): boolean }
  ): Promise<void> => {
    if (checks === "noYouTubeTab") return
    const lookup = await deps.tab(tab.tabId)
    if (lookup.kind !== "tab" || lookup.tab.site !== "music" || lookup.tab.incognito !== tab.incognito) return
    const context: TabContext = { tab: { ...lookup.tab, site: "music" }, info: { site: "music", build: deps.build, signedIn: true, acct } }
    // A read asked later can record while this one waits. The Monitor asks `newest` as it writes, so that result stands, whatever the clock says.
    if (checks === "complete") await deps.monitor.succeeded(context, "membership", at, newest)
    else if (deps.route !== undefined) {
      await deps.monitor.signal(
        context,
        {
          site: "music",
          feature: null,
          job: "membership",
          route: deps.route,
          kind: "unrecognised",
          watchId: null,
          shape: { kind: "null" },
          clientVersion: null,
          pageType: "other",
          count: 1,
          firstSeen: at,
          lastSeen: at
        },
        { kind: "checks", ...(pickerBlocked ? { pickerBlocked } : {}) },
        newest
      )
    }
  }
}

export type Services = {
  refreshQueueGrants(): void
  readonly tabs: ReturnType<typeof createTabs>
  readonly actions: Actions
  readonly anyTab: ReturnType<typeof composeAnyTab>
  readonly badge: ToolbarBadge
  readonly gather: ReturnType<typeof composeGather>
  /** The browser granted or removed a permission: the menu and the badge follow. */
  accessChanged(): void
  dispose(): void
}

// One action changes storage several times in a row, and each repaint reads every tab's statuses.
const REPAINT_MS = 250
const after = (milliseconds: number, run: () => void) => {
  const timer = setTimeout(run, milliseconds)
  return () => clearTimeout(timer)
}
/** Whether the badge shows anything these changed names hold. Watch progress and the kept tab views change most often, and it shows neither. */
function badgeReads(area: string, names: readonly string[]): boolean {
  if (area === "local") return names.some(pageViewKeeps)
  return area === "session" && names.some(name => name === "tabs" || name === "paused" || name === "breakage")
}

/** Everything that needs a live store owner: Tabs and the tab view, Playlists, Accounts and the UI routes. */
export function composeServices(deps: {
  readonly native: NativeBrowser
  readonly runtime: RuntimePort
  readonly build: BuildId
  readonly browser: "chrome" | "firefox"
  readonly owner: BackgroundWriter
  readonly lifecycle: BackgroundLifecycle
  readonly registrar: Registrar
  readonly consented: () => boolean
  readonly menuClicksHeard: boolean
  readonly queues?: ReturnType<import("../queue-restore/compose").QueueMount>
  readonly refreshQueues?: () => Promise<void>
  readonly lastViews: LastViews
  /** The tabs with a toolbar badge of their own, which outlives these services. */
  readonly badged: Set<number>
  /** Each site's shipped routes and diagnostics vocabulary, from the page halves (HEALTH-01). */
  readonly sites?: SiteDiagnostics
}): Services {
  const { native, build, owner, registrar } = deps
  const runtime = { ...deps.runtime, id: native.runtime.id, getURL: (path: string) => native.runtime.getURL(path as never) }
  const browserTabs = createBrowserTabs({ ...native, runtime }, { build, deadline: timerDeadline })
  const clock = { now: () => performance.now(), wallNow: () => Date.now(), after: timerDeadline }
  const tabs = createTabs({
    session: { read: () => owner.readSession(), change: change => owner.changeSession(change) },
    native: browserTabs.port,
    registrar: {
      async ensure(tabId) {
        try {
          await registrar.ensure(tabId, { core: true })
          return { kind: "ready" }
        } catch {
          return { kind: "unavailable" }
        }
      }
    },
    accounts: {
      async lastAccount(scope) {
        const read = await owner.readLastAccount(scope)
        return read.kind === "account" ? read.acct : null
      },
      async hasSetup(acct) {
        const read = await owner.readSetup(acct)
        return read.kind === "value" && read.view.kind === "live"
      }
    },
    clock,
    enabled: deps.consented
  })
  const monitor = composeMonitor({
    owner: { readSession: () => owner.readSession(), changeSession: change => owner.changeSession(change), subscribeView: fn => owner.subscribeView(fn) },
    // Session memory keeps the Monitor's times past a worker restart and accepts only whole wall-clock milliseconds.
    clock: { now: () => Date.now(), after: timerDeadline },
    sites: deps.sites,
    async musicSave(context) {
      if (!context.info.signedIn) return false
      const read = await owner.readSetup(context.info.acct)
      return read.kind === "value" && read.view.kind === "live" && read.view.setup.musicSave !== null
    },
    player: context => gather.player(context)
  })
  const badge = createToolbarBadge({
    action: {
      setBadgeText: details => native.action.setBadgeText(details as never),
      setBadgeBackgroundColor: details => native.action.setBadgeBackgroundColor(details),
      setTitle: details => native.action.setTitle(details as never)
    },
    own: deps.badged,
    local: { get: () => native.storage.local.get(null) },
    owner,
    statuses: monitor.statusProducer,
    access: site => native.permissions.contains({ origins: [siteBundles[site].match] }),
    tab: tabId => browserTabs.port.get(tabId),
    build,
    i18n: { getMessage: (name, substitutions) => native.i18n.getMessage(name as never, substitutions) },
    clock: { after }
  })
  const playlists = createPlaylists({ owner, tabs, now: () => Date.now() })
  const actions = composeActions({
    native: { ...native, runtime },
    build,
    owner,
    tabs,
    playlists,
    registrar,
    writable: deps.consented,
    musicMembershipHealth: createMusicMembershipHealth({ tab: tabId => browserTabs.port.get(tabId), monitor, build, route: deps.sites?.music.routes.membership?.[0] }),
    ticked: tabId => badge.tick(tabId),
    openSettings(hash, tabId) {
      void native.tabs
        .get(tabId)
        .then(tab => native.tabs.create({ url: runtime.getURL(`/options.html#${hash}`), openerTabId: tabId, ...(tab.index === undefined ? {} : { index: tab.index + 1 }) }))
        .catch(() => {})
    },
    async requester(origin) {
      const [active] = await native.tabs.query({ active: true, windowId: origin.windowId }).catch(() => [])
      return { windowId: origin.windowId, incognito: origin.incognito, activeTabId: typeof active?.id === "number" ? active.id : null }
    }
  })
  const siteI18n = createSiteI18n({ getMessage: (name, substitutions) => native.i18n.getMessage(name as never, substitutions) })
  const playingQueue = composePlayingQueue({ ...native, runtime }, deps.browser, build, actions, deps.queues?.activity)
  const anyTab = composeAnyTab({
    async queueLink(source, video) {
      const result = await playingQueue.link(source, video).catch(() => null)
      if (!result) return
      const message = siteI18n.message(result.kind === "added" ? "queueButton_added" : "playingQueue_open")
      if (!(await notifyQueueLink(native, source, message))) badge.flash(source.tabId, result.kind === "added", message)
    },
    native,
    build,
    actions,
    tabs,
    registrar,
    consented: deps.consented,
    menuClicksHeard: deps.menuClicksHeard,
    i18n: siteI18n,
    flash: (tabId, ok, title) => badge.flash(tabId, ok, title)
  })
  const reconcileMenu = () => {
    void anyTab.reconcileMenu()
  }
  const stopMenuSettings = owner.subscribe(reconcileMenu)
  reconcileMenu()
  const claiming = createClaiming({
    owner,
    native: browserTabs.port,
    local: { get: keys => native.storage.local.get([...keys]) },
    session: { get: key => native.storage.session.get(key), set: items => native.storage.session.set(items) },
    ownership: readOwnedPlaylists(browserTabs.port),
    newSession: () => crypto.randomUUID()
  })
  const accounts = createAccounts({ owner, tabs, claim: claiming, now: () => Date.now() })
  const tabClaims = new AbortController()
  const claimOpenTabs = () =>
    seeOpenTabs(
      {
        native: browserTabs.port,
        async ensureCore(tabId) {
          try {
            await registrar.ensure(tabId, { core: true })
            return true
          } catch {
            return false
          }
        },
        seen: context => accounts.onSeen(context)
      },
      tabClaims.signal
    )
  const gather = composeGather({
    native: { ...native, runtime },
    senders: { ...native, runtime },
    browser: deps.browser,
    build,
    owner,
    tabs,
    nativeTabs: browserTabs.port,
    addFlow: { batch: actions.batch, undo: actions.flow.undo, settle: actions.flow.settle },
    settings: incognito => actions.settings(incognito),
    registrar,
    monitor,
    i18n: siteI18n,
    flash: (tabId, ok, title) => badge.flash(tabId, ok, title)
  })
  const produced = createTabViewProducer({ owner, addFlow: actions.flow, statuses: monitor.statusProducer, notices: monitor.noticeProducer, build })
  const remembered = deps.lastViews.remember(produced)
  const producer: typeof remembered = {
    ...remembered,
    async produce(context) {
      const answer = await remembered.produce(context)
      if (answer.kind !== "view" || !deps.queues) return answer
      const { view } = answer
      if (view.site !== "www" || view.private || view.paused) return answer
      const preferences = await deps.queues.preferences(view.signedIn && view.setup.kind === "none" ? view.acct : undefined).catch(() => null)
      if (!preferences || (!view.signedIn && !preferences.signedOut)) return answer
      return { ...answer, view: { ...view, queueGrant: preferences.grant } }
    }
  }
  // A scope's kept view needs no open tab. Breakage is recorded per tab, so a tab ID no row names gives a new page's
  // statuses, and the view carries no due notice.
  const scopeTab = Number.MAX_SAFE_INTEGER
  const scoped = createTabViewProducer({
    owner,
    addFlow: actions.flow,
    build,
    statuses: {
      async read(context, enabled) {
        const read = await monitor.statuses(context, enabled)
        return read.kind === "statuses" ? { ...read, statuses: pageStatuses(read.statuses, enabled) } : read
      }
    },
    notices: {
      async read(context) {
        return { kind: "notices", facts: tabViewFacts(context), notices: [], current: () => true }
      }
    }
  })
  const scopes: ScopeSource = {
    async accounts() {
      const read = await owner.readLastAccount({ kind: "normal-window", windowId: scopeTab, incognito: false })
      return read.kind === "account" ? [read.acct] : []
    },
    async produce({ site, account }) {
      const tab = { tabId: scopeTab, windowId: scopeTab, incognito: false, site, lastAccessed: 0, active: true, discarded: false, frozen: false }
      const result = await scoped.produce({ tab, info: { ...account, site, build } })
      return result.kind === "view" ? result.view : null
    }
  }
  // Every change a view could show blanks the kept views at once and produces them again once changes settle.
  let cancelFill = () => {}
  const fill = () => {
    cancelFill()
    cancelFill = timerDeadline(250, () => void deps.lastViews.fill(scopes))
  }
  const viewChanged = () => {
    void deps.lastViews.stale()
    fill()
  }
  const stopKeeping = [owner.subscribeView(viewChanged), monitor.subscribeView(viewChanged), () => cancelFill()]
  fill()
  // Keep the new page boundary even when the previous page's last reports are still in flight.
  const unbindHello = browserTabs.bindHello(tabs, producer, (context, hello) => {
    actions.pageStarted(context.tab.tabId)
    void monitor.reloadPassed(context, Date.now()).catch(() => {})
    badge.loaded(context.tab.tabId)
    void accounts.onSeen(context).catch(() => {})
    gather.hello(context, hello)
    if (context.tab.site === "www" && !context.tab.incognito && !context.tab.frozen && !context.tab.discarded) void deps.queues?.nativeReady()
  })
  const publication = createViewPublication({ owner, tabs, producer, privateSkips: actions.flow, clock, monitor })
  const healthRoutes = createTabHealthRouter({
    transport: runtimeTransport(deps.runtime),
    senders: { ...native, runtime },
    build,
    deadline: timerDeadline,
    monitor,
    async enabled(context) {
      const read = await owner.read("settings")
      return read.kind === "value" ? enabledTabFeatures(decodeSettings(read.settings), context.tab.site) : undefined
    },
    async context(sender, acct) {
      const [known] = await tabs.known({ kind: "tab", tabId: sender.origin.tabId })
      if (!known || known.acct !== acct || known.privateTab !== sender.origin.incognito) return null
      const lookup = await browserTabs.port.get(sender.origin.tabId)
      if (lookup.kind !== "tab" || lookup.tab.site !== sender.site) return null
      return { tab: { ...lookup.tab, site: sender.site }, info: acct === null ? { site: sender.site, build, signedIn: false, acct: null } : { site: sender.site, build, signedIn: true, acct } }
    }
  })
  async function ask<K extends keyof TabAskMessages>(tabId: number, kind: K, payload: TabAskMessages[K]["payload"]) {
    const caller = createRpcCaller<TabAskMessages>(tabTarget(native.tabs, tabId), { build, deadline: timerDeadline, contract: tabAskContract })
    try {
      return await caller.call(kind, payload)
    } finally {
      caller.dispose()
    }
  }
  const recovery: RecoveryObservation[] = []
  const diagnostics = createDiagnostics({
    tabs,
    tab: tabId => browserTabs.port.get(tabId),
    async deliver(tabId) {
      const answer = await ask(tabId, "bg.health", {})
      return answer.kind === "answered" ? answer.result : null
    },
    monitor,
    build,
    consented: deps.consented,
    now: () => Date.now()
  })
  const autoAddRoutes = createAutoAddTabRouter({
    transport: runtimeTransport(deps.runtime),
    senders: { ...native, runtime },
    build,
    deadline: timerDeadline,
    tabs,
    owner,
    untick: tabId => badge.untick(tabId),
    now: () => Date.now()
  })
  const router = createUiRouter({
    lifecycle: deps.lifecycle,
    sharedSettings: owner,
    owner,
    native: { runtime, windows: native.windows, tabs: native.tabs },
    services: { kind: "ready", tabs, playlists },
    firstRun: firstRunPorts(native, owner),
    transport: runtimeTransport(deps.runtime),
    rpc: { build, deadline: timerDeadline },
    accountLabel: composeAccountLabel({ tabs, tab: tabId => browserTabs.port.get(tabId), accounts, build, now: () => Date.now() }),
    playingNow: composePlayingNow({ native, tabs, registrar, actions, consented: deps.consented }),
    add: createPlayingSave({ actions, i18n: siteI18n, consented: deps.consented }),
    addUndo: createPlayingUndo({ actions, i18n: siteI18n, consented: deps.consented }),
    item: createPopupItem({ actions, consented: deps.consented }),
    thisVideo: composeThisTab({
      native,
      tabs,
      registrar,
      flow: actions.flow,
      consented: deps.consented,
      ask
    }),
    gather: gather.routes,
    queuePopup: playingQueue.popup,
    async queueRecovery(req, payload, settings) {
      const result = await deps.queues?.ui?.(req, payload, settings).catch(() => null)
      if (result && settings && payload.action !== "read") {
        await deps.refreshQueues?.()
        publication.refresh()
      }
      return result ?? null
    },
    woke: () => gather.woke("ui"),
    pages: {
      owner,
      session: { get: async key => (await native.storage.session.get(key))[key] },
      recover: popupRecovery({
        registrar,
        consented: deps.consented,
        tab: tabId => browserTabs.port.get(tabId),
        reload: tabId => native.tabs.reload(tabId),
        record(observation) {
          recovery.push(observation)
          if (recovery.length > 8) recovery.shift()
        }
      }),
      status: createPageStatus({
        owner,
        statuses: monitor.statusProducer,
        tab: tabId => browserTabs.port.get(tabId),
        build,
        monitor: (context, enabled) => monitor.statuses(context, enabled),
        privateTabs: () => tabs.privateTabs(),
        left: tabId => {
          void tabs.left(tabId).catch(() => {})
        },
        syncOn: async () => {
          const { device } = await native.storage.local.get("device")
          return device !== null && typeof device === "object" && (device as { syncOn?: unknown }).syncOn === true
        }
      }),
      async diagnostics(ui, check) {
        const result = await diagnostics.read(check)
        return result.kind === "diagnostics" && !ui.requester.incognito && recovery.length ? { ...result, recovery: [...recovery] } : result
      },
      withdraw: (origin, expected) => deps.lifecycle.withdrawConsent(origin, expected),
      activate: () => activate(deps.lifecycle),
      readAccess: () => readAccess(native),
      claimOpenTabs,
      version: () => native.runtime.getManifest().version,
      now: () => Date.now()
    }
  })
  let cancelRepaint: (() => void) | undefined
  const repaint = () => {
    cancelRepaint ??= after(REPAINT_MS, () => {
      cancelRepaint = undefined
      void badge.refresh()
    })
  }
  const changed = (changes: StorageChanges, area: string) => {
    if (badgeReads(area, Object.keys(changes))) repaint()
  }
  const stopRepaint = monitor.subscribeView(repaint)
  native.storage.onChanged.addListener(changed)
  repaint()
  return {
    refreshQueueGrants: publication.refresh,
    tabs,
    actions,
    anyTab,
    badge,
    gather,
    accessChanged() {
      reconcileMenu()
      repaint()
    },
    dispose() {
      for (const stop of [
        stopRepaint,
        () => native.storage.onChanged.removeListener(changed),
        () => cancelRepaint?.(),
        () => badge.dispose(),
        () => router.retire(),
        () => autoAddRoutes.dispose(),
        () => healthRoutes.dispose(),
        () => accounts.dispose(),
        () => tabClaims.abort(),
        () => claiming.dispose(),
        playingQueue.dispose,
        () => gather.dispose(),
        stopMenuSettings,
        () => anyTab.dispose(),
        () => actions.dispose(),
        () => playlists.dispose(),
        () => publication.dispose(),
        () => monitor.dispose(),
        unbindHello,
        ...stopKeeping,
        () => scoped.dispose(),
        () => produced.dispose(),
        () => tabs.dispose(),
        () => browserTabs.dispose()
      ]) {
        try {
          stop()
        } catch {}
      }
    }
  }
}

/**
 * The UI routes while consent is held (R167, R181). Settings reads and continues paused work, the disclosure and Clear all
 * stay available, and every feature service stays stopped. The held owner refuses ordinary edits itself.
 */
export function composeHeldRoutes(deps: {
  readonly native: NativeBrowser
  readonly runtime: RuntimePort
  readonly build: BuildId
  readonly owner: BackgroundWriter
  readonly lifecycle: BackgroundLifecycle
}): { dispose(): void } {
  const { native, build, owner } = deps
  const runtime = { ...deps.runtime, id: native.runtime.id, getURL: (path: string) => native.runtime.getURL(path as never) }
  const router = createUiRouter({
    lifecycle: deps.lifecycle,
    owner,
    native: { runtime, windows: native.windows, tabs: native.tabs },
    services: { kind: "unavailable" },
    firstRun: firstRunPorts(native, owner),
    transport: runtimeTransport(deps.runtime),
    rpc: { build, deadline: timerDeadline },
    pages: {
      owner,
      session: { get: async key => (await native.storage.session.get(key))[key] },
      status: async () => undefined,
      withdraw: (origin, expected) => deps.lifecycle.withdrawConsent(origin, expected),
      activate: () => activate(deps.lifecycle),
      readAccess: () => readAccess(native),
      // Held routes run no Accounts or Tabs. The services that start after activation claim from each tab's hello.
      claimOpenTabs: async () => {},
      version: () => native.runtime.getManifest().version,
      now: () => Date.now()
    }
  })
  return { dispose: () => router.retire() }
}
