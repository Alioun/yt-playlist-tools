import { openFirstRun, openNoteTab, releaseBrowserMenu, type NativeBrowser } from "./adapters/browser"
import { openUpgradeNote } from "./compose/note-opener"
import { timerDeadline } from "./adapters/runtime"
import { createRuntimeGate } from "./adapters/runtime-gate"
import { bindLastView, createBrowserTabs } from "./adapters/tabs"
import { createLastViews } from "./tab-view/last-view"
import { snapshotStorage } from "./adapters/storage-snapshot"
import { createClearAllTeardown, type BackgroundLifecycle } from "./adapters/store-lifecycle"
import { composeRegistrar, registrarOwner } from "./compose/registrar"
import { composeHeldRoutes, composeServices, type Services } from "./compose/services"
import { composeStore } from "./compose/store"
import type { Platform } from "../shared/platform"
import type { QueueMount } from "./queue-restore/compose"
import type { SiteDiagnostics } from "./monitor/ports"
import { createAccessNotice } from "./tabs/access"
import { tearDownOpenTabs } from "./tabs/teardown"

/**
 * The composition root (06 §6.4.3, ARC-MOD-39). Every listener the background needs is added in this first
 * turn: the gated message listener, `runtime.onInstalled`, and the Registrar's permission and start-up
 * listeners. Everything that needs the store waits for its readiness, and the gate holds messages until then.
 */
export type Background = { readonly queues?: ReturnType<QueueMount>; readonly lifecycle: BackgroundLifecycle; readonly ready: Promise<void>; dispose(): Promise<void> }

export function boot(browser: NativeBrowser, platform: Platform, sites?: SiteDiagnostics, mountQueues?: QueueMount): Background {
  const { native, changed: storageChanged } = snapshotStorage(browser)
  // Added before every other listener and kept while consent is held, so whoever reads after a change reads it anew.
  native.storage.onChanged.addListener(storageChanged)
  const gate = createRuntimeGate(native.runtime)
  // A page's hello waits behind the gate while the store's IndexedDB opens, which took 0.8 to 4.4 s after a wake in
  // Firefox. Its last view answers from session storage in the meantime, so the page's features start at once.
  const lastViews = createLastViews(native.storage.session)
  const badged = new Set<number>()
  const unbindLastView = bindLastView(
    {
      ...native,
      runtime: { sendMessage: message => native.runtime.sendMessage(message), onMessage: native.runtime.onMessage, id: native.runtime.id, getURL: path => native.runtime.getURL(path as never) }
    },
    { build: platform.build, deadline: timerDeadline, area: native.storage.session }
  )
  native.runtime.onInstalled.addListener(details => {
    if (details.reason === "install") void openFirstRun(native)
    if (details.reason === "update") void current.registrar.reconcile().catch(() => {})
  })
  // Keys from any tab and the browser's menu wake the worker, so their listeners join this first turn and wait for the services (YT-ANY, YT-BM).
  native.commands?.onCommand.addListener(name => {
    void ready.then(() => services?.anyTab.command(name))
  })
  const menuClicksHeard = native.contextMenus !== undefined
  native.contextMenus?.onClicked.addListener((info, tab) => {
    void ready.then(() => services?.anyTab.clicked(info, tab))
  })
  // Removed site access ends the features in open tabs, and returned access brings them back without a reload (FT-51).
  const tellAccess = createAccessNotice(native, platform.build)
  const accessChanged = () => {
    void tellAccess()
    void ready.then(() => services?.accessChanged())
  }
  native.permissions.onAdded.addListener(accessChanged)
  native.permissions.onRemoved.addListener(accessChanged)
  // The upgrade note reopens only at a browser start, which this first-turn listener is the one witness of (REL-CON-25).
  let browserStart = false,
    noteChecked = false,
    noteCheck: Promise<"opened" | "reopened" | "none"> = Promise.resolve("none")
  const checkNote = () => {
    const state = lifecycle.state()
    if (state.kind !== "active" || (noteChecked && !browserStart)) return
    const atBrowserStart = browserStart
    browserStart = false
    noteChecked = true
    // Checks run one after another, and a background that has opened the note doesn't open it again.
    noteCheck = noteCheck
      .then(shown =>
        shown !== "none"
          ? shown
          : openUpgradeNote({ device: async () => (await native.storage.local.get("device")).device, mark: flag => state.owner.markUpgradeNote(flag), open: () => openNoteTab(native) }, atBrowserStart)
      )
      .catch(() => "none")
  }
  // A browser start is also when automatic gathering looks for unvisited tabs, and the minute trigger 2 ignores begins (ARC-MOD-39).
  native.runtime.onStartup.addListener(() => {
    browserStart = true
    noteChecked = false
    checkNote()
    void ready.then(() => services?.gather.woke("startup"))
    if (queues) void ready.then(() => queues.ready).then(() => queues.startup())
  })
  let services: Services | undefined
  // While consent is held only the UI routes run, on the held owner, and every feature service stays stopped (R167).
  let held: { dispose(): void } | undefined
  const teardown = () =>
    createClearAllTeardown({
      registrar: current.registrar,
      extLinks: [],
      scripting: current.scripting,
      tabs: { dispose: () => services?.tabs.dispose() },
      async drainInvokedWork() {
        if (queues) {
          queues.stop()
          await queues.drain()
        }
        await services?.actions.flow.quiesce()
        return "drained"
      },
      async tearDownAllOpenTabs() {
        const runtime = { ...gate.runtime, id: native.runtime.id, getURL: (path: string) => native.runtime.getURL(path as never) }
        const tabs = createBrowserTabs({ ...native, runtime }, { build: platform.build, deadline: timerDeadline })
        try {
          return await tearDownOpenTabs(tabs.port)
        } finally {
          tabs.dispose()
        }
      },
      releaseBrowserMenu: () => releaseBrowserMenu(native)
    })
  const lifecycle = composeStore(native, platform, async acct => queues?.removeAccount(acct), teardown)
  const owner = registrarOwner(lifecycle, mountQueues ? async (): Promise<boolean> => !!(await queues?.preferences()) : undefined)
  let current = composeRegistrar(native, platform.build, owner.port)
  const consented = () => {
    const snapshot = owner.port.current()
    return snapshot.kind === "ok" && snapshot.consent && snapshot.schemaOk
  }
  const queues: ReturnType<QueueMount> | undefined = mountQueues?.(native, platform, () => lifecycle.state().kind === "active" && consented())
  let stopOwner = () => {}
  // Clear all, withdrawal and activation replace the owner, so once one settles the routes move to the owner that follows it.
  const routed: BackgroundLifecycle = {
    ...lifecycle,
    async clearAll(origin, options) {
      const result = await lifecycle.clearAll(origin, options)
      rebind()
      return result
    },
    async withdrawConsent(origin, expected) {
      const result = await lifecycle.withdrawConsent(origin, expected)
      if (queues && result.kind === "withdrawn") await queues.drain()
      rebind()
      return result
    },
    async activate() {
      const result = await lifecycle.activate()
      await owner.refresh()
      rebind()
      return result
    }
  }
  function rebind() {
    const next = lifecycle.state().kind
    if ((next === "active" || next === "held") && services === undefined && held === undefined) restart()
  }

  function start() {
    const state = lifecycle.state()
    if (state.kind === "held") {
      held = composeHeldRoutes({ native, runtime: gate.runtime, build: platform.build, owner: state.owner, lifecycle: routed })
      return
    }
    if (state.kind !== "active") return
    stopOwner()
    const refresh = () => {
      void owner.refresh()
    }
    const stops = [
      state.owner.subscribeView(event => {
        // Sync and imports can also publish removals outside the local removal record.
        if (event.kind === "account-removed")
          void queues
            ?.removeAccount(event.acct, "notification")
            .then(() => services?.refreshQueueGrants())
            .catch(() => queues.stop())
        refresh()
      }),
      state.owner.subscribe(refresh)
    ]
    stopOwner = () => {
      for (const stop of stops.splice(0)) stop()
    }
    services = composeServices({
      native,
      runtime: gate.runtime,
      build: platform.build,
      browser: platform.browser,
      owner: state.owner,
      registrar: current.registrar,
      consented,
      menuClicksHeard,
      queues,
      refreshQueues: owner.refresh,
      lastViews,
      badged,
      sites,
      lifecycle: routed
    })
  }
  function restart() {
    current.registrar.dispose()
    current = composeRegistrar(native, platform.build, owner.port)
    void current.registrar.reconcile().catch(() => {})
    start()
    if (lifecycle.state().kind === "active") void lifecycle.owner()?.startSync()
  }
  // Every lifecycle event means the owner the routes and services use is gone.
  lifecycle.subscribe(event => {
    if (event.kind === "consent-withdrawn") void queues?.disable().catch(() => queues.stop())
    void lastViews.forget()
    stopOwner()
    services?.dispose()
    services = undefined
    held?.dispose()
    held = undefined
  })
  gate.onAnswered(() => {
    void owner.refresh()
  })
  // The lifecycle is active before its owner has read the store, and until then consent reads as missing, so the event that woke the worker waits for the owner.
  const ready = owner.port
    .ready()
    .then(start, () => {})
    .finally(() => {
      gate.open()
      checkNote()
    })
  return {
    ...(queues ? { queues } : {}),
    lifecycle,
    ready,
    async dispose() {
      if (queues) await queues.dispose()
      unbindLastView()
      stopOwner()
      services?.dispose()
      held?.dispose()
      current.registrar.dispose()
      await lifecycle.dispose()
      native.storage.onChanged.removeListener(storageChanged)
    }
  }
}
