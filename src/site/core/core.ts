import type { createQueueClient, QueueClient } from "./playing-queue"
import type { BuildId, DiagnosticVocabulary, JobOf, Site } from "../../shared/contracts"
import { isMembershipRow } from "../../shared/contracts/jobs"
import { confirmsGatherJob } from "./gather-confirmation"
import { isTabView, warrantsNotice, type DueNotice, type PageFeatureId, type TabView } from "../../shared/contracts/tab-view"
import { noticeText, siteFeedbackText } from "../../shared/copy"
import type { I18n } from "../../shared/i18n"
import type { PageChannel } from "../../shared/rpc/page-channel"
import type { Deadline } from "../../shared/rpc/rpc"
import { pageGlobal } from "../global"
import { tabAskContract, type TabAskMessages } from "../../shared/contracts/tab-actions"
import { createRpc } from "../../shared/rpc/rpc"
import { createTabActions, type TabActions } from "./actions"
import type { TabAsks } from "./asks"
import { createExtLink, type ExtLink, type ExtLinkRuntime } from "./extlink"
import { createFeatureHost, type FeatureDefinition, type SiteFeatureId } from "./feature-host"
import type { MusicItems, MusicItemsOptions } from "./items-music"
import type { WwwItems, WwwItemsOptions } from "./items-www"
import { Keys, type KeyBlockers } from "./keys"
import * as lib from "./lib"
import { createNoticeOwner, type NoticePresenter } from "./notice"
import { plainNoticePresenter } from "./notice/plain"
import { createPageLink, type PageLink } from "./page-link"
import { createSiteHealth, type SiteHealth } from "./health"
import { returnChecks } from "./recovery"
import { Pointer } from "./pointer"
import { Scope, type ScopeMountPort } from "./scope"
import { createThisVideoChannel, type ThisVideoChannel } from "./this-video"

export type SiteItems = { readonly www: WwwItems; readonly music: MusicItems }
type ItemsOptions = WwwItemsOptions & MusicItemsOptions

/** What every feature on a site is handed beside its scope and view (06 §6.4.2). */
export type CoreServices<S extends Site> = {
  readonly document: Document
  readonly page: PageLink
  readonly items: SiteItems[S]
  readonly keys: Keys
  readonly i18n: I18n
  /** User actions through the background: adds, removals, Undo, the playlist list and the popovers (06 §6.8.2). */
  readonly actions: TabActions
  /** A feature that isn't working calls this when it would act; the Monitor decides whether this tab shows its notice (YT-BRK-02). */
  readonly notices: { wouldAct(feature: SiteFeatureId<S>): void }
  /** Breakage a feature sees itself, for the Monitor (HEALTH-01). */
  readonly health: SiteHealth
  /** Auto-add's view of the playing video, which the watch-page button and the popup show (YT-AA-38). */
  readonly thisVideo: ThisVideoChannel
}
export type SiteCore<S extends Site> = CoreServices<S> & {
  readonly site: S
  readonly build: BuildId
  readonly root: Scope
  readonly playingQueue: QueueClient | undefined
  attachQueue(create: typeof createQueueClient): void
  readonly pointer: Pointer
  readonly link: ExtLink<TabView>
  readonly disposed: boolean
  recover(until?: number): Promise<boolean>
  /** The `$core` library the kit links to, so one copy of its modules runs per page (ARC-MOD-11). */
  readonly lib: typeof lib
  define(definition: FeatureDefinition<S, CoreServices<S>>): void
  /** The kit lends Svelte mounting to feature scopes and takes over the not-working notice (ARC-MOD-32). */
  attachKit(kit: { readonly mount: ScopeMountPort; readonly notices: NoticePresenter; readonly asks?: TabAsks }): void
  dispose(): void
}
export type AnySiteCore = SiteCore<"www"> | SiteCore<"music">
export type SiteCoreOptions<S extends Site, Sender> = {
  readonly site: S
  readonly build: BuildId
  readonly document: Document
  readonly channel: PageChannel
  readonly runtime: ExtLinkRuntime<Sender>
  readonly i18n: I18n
  /** The page half's vocabulary, which PageLink checks probes and signals against. */
  readonly vocabulary: DiagnosticVocabulary
  /** Each site's core bundles only its own item recognition. */
  readonly items: (options: ItemsOptions) => SiteItems[S]
  readonly deadline?: Deadline
  readonly recovery?: boolean
  readonly privateTab?: boolean
}

const timerDeadline: Deadline = (ms, expire) => {
  const timer = setTimeout(expire, ms)
  return () => clearTimeout(timer)
}
const ignore = () => {}
/** Every element Perchling puts in a page. */
const ownElements = "pp-music-actions,pp-music-tip,pp-overlay,pp-picker,pp-toast-layer,pp-watch-button,pp-watch-menu"

function blockers(document: Document): KeyBlockers {
  return {
    menuOpen: () => document.querySelector("tp-yt-iron-dropdown:not([aria-hidden='true']) [role='menu'], ytmusic-menu-popup-renderer[role='menu']") !== null,
    dialogOpen: () => document.querySelector("dialog[open], tp-yt-paper-dialog[opened]") !== null,
    extensionPopoverOpen: () => pageGlobal().popovers?.isOpen() === true
  }
}

/** The site core (06 §6.4.2): PageLink, ExtLink, FeatureHost, Items, Pointer, Keys and the kit-free notice. */
export function startSiteCore<S extends Site, Sender>(options: SiteCoreOptions<S, Sender>): SiteCore<S> {
  const { site, build, document, i18n } = options
  const onError = ignore
  const root = new Scope({ document, onError })
  // An action reads the account PageLink trusts, made just below, only when it runs.
  const actions = createTabActions({ transport: options.runtime.transport, build, deadline: options.deadline ?? timerDeadline, account() {
    if (!link.confirmed) return undefined
    const trusted = page.state
    return trusted.kind !== "ready" ? undefined : trusted.snapshot.signedIn ? trusted.snapshot.acct : null
  } })
  const link_ = createPageLink({ site, build, vocabulary: options.vocabulary, loadJobs: actions.loadJobs }, options.channel)
  // In Chromium an older core has just retired itself. Firefox destroys it during an update, so its elements are still here.
  for (const element of document.querySelectorAll(ownElements)) element.remove()
  const health = createSiteHealth({ site, page: link_, send: reports => actions.health(reports), now: () => Date.now(),
    checkAccount: () => page.run({ job: { kind: "account" } }),
    async checkMembership(video) {
      if (document.hidden || !link.view?.signedIn) return
      const acct = link.view.acct
      const answer = await actions.membership(video)
      if (site !== "music" || root.disposed || link.view?.acct !== acct) return
      const need = answer.kind === "read" ? answer.rows.filter(row => row.contains === null).map(row => row.id) : null
      if (need === null || need.length) await actions.membership(video, { need })
    },
    online: () => typeof navigator === "undefined" || navigator.onLine !== false, later: (run, ms) => root.timeout(run, ms) })
  // Every job answered here, the background's included, can clear its earlier signals in this tab (HEALTH-12).
  const answering: PageLink = Object.create(link_, { run: { value: async (...args: Parameters<PageLink["run"]>) => {
    const at = Date.now()
    const answer = await link_.run(...args)
    const job = args[0].job
    if (answer.ok) {
      const partial = job.kind === "membership" && Array.isArray(answer.data) && answer.data.some(row => isMembershipRow(row) && row.contains === null)
      health.answered(job.kind, !partial && confirmsGatherJob(job, answer.data), at)
      if (args[1]?.target && (job.kind === "itemInfo" || job.kind === "videoInfo" || job.kind === "queueAdd" || job.kind === "openCardMenu")) health.itemRead()
    }
    return answer
  } } })
  // Features wait for settings the background confirmed. The background's own jobs don't, so claiming can run before it answers the hello (ACC-30).
  const page: PageLink = Object.create(answering, { run: { value: async (...args: Parameters<PageLink["run"]>) =>
    link.confirmed ? answering.run(...args) : { ok: false, reason: "unavailable" } } })
  const link = createExtLink<TabView, Sender>({
    build, site, page: answering, runtime: options.runtime, deadline: options.deadline ?? timerDeadline,
    recovery: options.recovery, privateTab: options.privateTab, hiddenAtStart: document.visibilityState === "hidden", isView: isTabView
  })
  const pointer = new Pointer({ document, onError })
  const report = { itemUnrecognised: ignore, pageSettled: health.settled }
  const items = options.items({ document, onError, pointer, page, report })
  const keys = new Keys({ document, blockers: blockers(document), onError, allow })
  function allow() {
    if (link.confirmed) return true
    if (!notices.read()) notices.update({ due: { kind: "not-working", features: [] }, generation: {}, text: i18n.message("site_waitForSettings"),
      detailsLabel: labels.details, dismissLabel: labels.dismiss, dismiss: ignore, presented: ignore, details: () => actions.settings({ section: "diagnostics" }) })
    return false
  }
  root.on(document, "click", event => {
    if (!link.confirmed && event.composedPath().some(node => node instanceof Element && node.matches("pp-music-actions, pp-watch-button, pp-overlay")) && !allow()) {
      event.preventDefault()
      event.stopImmediatePropagation()
    }
  }, true)
  const labels = siteFeedbackText(i18n)
  const notices = createNoticeOwner({ scope: root, onError,
    initial: plainNoticePresenter({ owner: root, document, site, onError, onCosmetic: ignore }) })
  let mount: ScopeMountPort | undefined
  const lentMount: ScopeMountPort = { mount(component, props, where) {
    if (!mount) throw new Error("Mounting needs the kit")
    return mount.mount(component, props, where)
  } }

  function noticeMessage(due: DueNotice) {
    const controls = link.view?.statuses.filter(status => due.features.includes(status.feature)).flatMap(status => status.actions)
    const unavailableActionNames = [...new Set(controls)].map(action => i18n.message(`musicButton_${action}`))
    return noticeText({ due, site, unavailableActionNames }, i18n)
  }
  function request(due: DueNotice, presented: () => void) {
    notices.update({ due, generation: {}, text: noticeMessage(due),
      detailsLabel: labels.details, dismissLabel: labels.dismiss, dismiss: ignore, presented,
      details: () => { actions.settings({ section: "diagnostics" }); notices.update(null) } })
  }
  const wanted = new Set<PageFeatureId>(), shown = new Set<PageFeatureId>()
  // The claim behind a notice that isn't on screen yet, and the notice it would replace.
  let unshown: { readonly token: string; readonly before: ReturnType<typeof notices.read> } | null = null
  // One claim or release is out at a time, so the Monitor hears this tab's asks in order, and a change while one is out is looked at once it is answered.
  let asking = false, again = false
  const cantShow = () => document.hidden || document.fullscreenElement !== null
  // The tab may be visible again by the time the Monitor has the release, so it looks once more.
  async function giveBack(token: string) { await actions.noticeReleased(token); again = true }
  // Only a tab whose feature would act claims the due notice, once a page. A hidden or fullscreen tab leaves it or gives its claim back, since the Monitor refuses a visible tab while a claim lasts.
  async function look() {
    if (unshown) {
      if (!cantShow()) return
      const { token, before } = unshown
      unshown = null
      notices.update(before && { ...before, presented: ignore })
      return giveBack(token)
    }
    if (cantShow() || !link.view?.notices.some(notice => notice.features.some(id => wanted.has(id) && !shown.has(id)))) return
    const claim = await actions.claimNotice()
    if (!claim || root.disposed) return
    if (cantShow() || !claim.due.features.every(id => link.view?.statuses.some(status => status.feature === id && warrantsNotice(status)))) return giveBack(claim.token)
    const before = notices.read()
    unshown = { token: claim.token, before }
    request({ kind: "not-working", features: [...new Set([...(before?.due.features ?? []), ...claim.due.features])] }, () => {
      unshown = null
      for (const id of claim.due.features) shown.add(id)
      actions.noticeShown(claim.token)
    })
  }
  async function deliver() {
    again = true
    if (asking) return
    asking = true
    try {
      while (again && !root.disposed) { again = false; await look() }
    } finally { asking = false }
  }
  const thisVideo = createThisVideoChannel()
  // The popup's This video names the channel, for its Allow and Deny, so the channel is read only when asked (YT-CF-15).
  async function query(ask: TabAskMessages["bg.query"]["payload"]): Promise<TabAskMessages["bg.query"]["result"]> {
    const view = thisVideo.read()
    if (!view || ask.channel === false) return view
    const answer = await page.run<JobOf<"channelOf">>({ job: { kind: "channelOf", videoId: view.video } })
    const found = answer.ok && answer.data.channelId !== null ? answer.data : null
    return { ...view, channel: found?.channelId ? { id: found.channelId, title: found.title ?? "", handle: found.handle ?? null } : null }
  }
  let queue: (() => QueueClient | undefined) | undefined
  const services: CoreServices<S> = {
    document, page, items, keys, i18n, actions, health, thisVideo,
    notices: { wouldAct(feature) {
      if (!wanted.has(feature)) { wanted.add(feature); actions.wouldAct(feature) }
      void deliver()
    } }
  }
  const host = createFeatureHost<S, CoreServices<S>>({
    site,
    createScope: () => new Scope({ document, onError, mount: lentMount }),
    createContext: () => services,
    onEmpty: ignore,
    onError: ignore
  })
  host.connect(link)
  const eligible = () => !root.disposed && !document.hidden && page.state.kind !== "accountChanged" && link.state.kind !== "disposed"
  let attempt = 0
  let injected = options.recovery
  function healthy() {
    return page.state.kind === "ready" && link.confirmed && !!link.view && !keys.missing(link.view) && host.ready()
  }
  function verifyFeatures() {
    const view = link.view
    if (!view || !link.confirmed) return false
    const ready = host.recover(keys.missing(view))
    return ready && !keys.missing(view)
  }
  const verifiedFiles = new Set<PageFeatureId>()
  async function restore(refresh = false) {
    const until = Date.now() + 2000
    const ticket = ++attempt
    const result = await page.reconnect()
    if (!result.ok || ticket !== attempt || !eligible()) return false
    // A settings request and an inventory check share the single wake allowed per attempt.
    if (link.confirmed && !refresh) {
      const missing = host.missingDefinitions().filter(id => !verifiedFiles.has(id))
      if (missing.length) {
        const documentId = pageGlobal().documentId ??= crypto.randomUUID()
        const loaded = await actions.loadFeatures(documentId, until)
        if (ticket !== attempt || !eligible() || !link.confirmed) return false
        if (loaded) for (const id of missing) verifiedFiles.add(id)
      }
    } else if (!await link.recover(refresh)) return false
    return ticket === attempt && eligible() && verifyFeatures()
  }
  const checks = returnChecks({
    deadline: options.deadline ?? timerDeadline,
    eligible,
    ready: healthy,
    attempt: restore,
    cancel() { attempt++; link.cancelRecovery() }
  })
  // A static YouTube page has no app and never tells its account, so only an app page counts as broken.
  let stops = 0
  function check(first: () => Promise<boolean>) {
    const round = stops
    void checks.start(true, first).then(ok => {
      if (!ok && round === stops && eligible() && page.state.kind !== "ready" && document.querySelector("ytd-app,ytmusic-app")) {
        // Every return during one run waits for the same result. The first one reports it.
        stops++
        link.reportBroken()
      }
    })
  }
  // Count ordinary startup as the first attempt. A missing reply gets just the delayed recheck.
  if (!options.recovery) check(async () => {
    const ticket = attempt
    await link.startup
    return ticket === attempt && eligible() && healthy()
  })
  root.onReturn(() => { check(restore) })
  const cancel = () => { stops++; checks.stop() }
  root.add(cancel)
  let location = document.URL
  root.on<EventTarget, string>(document, "yt-navigate-finish", () => {
    if (location === document.URL) return
    location = document.URL
    cancel()
    check(restore)
  })
  if (document.defaultView) root.on(document.defaultView, "pagehide", cancel)
  root.on(document, "visibilitychange", () => { if (document.hidden) cancel() })
  root.add(link.onView(() => {
    if (link.confirmed && notices.read()?.text === i18n.message("site_waitForSettings")) notices.update(null)
  }))
  // The background's asks of a tab it acted in arrive here; the kit answers them, so without it they fail (YT-ANY-06).
  let asks: TabAsks | undefined
  const askRpc = createRpc<TabAskMessages, Sender>(options.runtime.transport, { build, deadline: options.deadline ?? timerDeadline, contract: tabAskContract })
  const stopAsks = askRpc.handle({
    authenticate({ sender }) {
      const id = options.runtime.identity()
      return id !== undefined && options.runtime.senderId(sender) === id ? { kind: "accepted", context: null } : { kind: "rejected" }
    },
    handlers: {
      "bg.toast"(payload) { asks?.toast(payload); return null },
      "bg.gatherToast"(payload) { asks?.gatherToast(payload); return null },
      async "bg.picker"(payload) { return { kind: asks ? await asks.picker(payload) : "failed" } },
      async "bg.music"(payload) { return asks?.music ? asks.music(payload) : { kind: "failed", text: null } },
      "bg.query": query,
      "bg.health": health.deliver
    }
  })
  let disposed = false
  function dispose() {
    if (disposed) return
    disposed = true
    for (const stop of [() => host.dispose(), () => health.dispose(), () => items.dispose(), () => pointer.dispose(), () => keys.dispose(), stopAsks, () => askRpc.dispose(), () => actions.dispose(), () => link.dispose(), () => root.dispose()]) {
      try { stop() } catch {}
    }
  }
  root.add(link.onView(view => { if (view === null && link.state.kind === "disposed") dispose() }))
  root.add(link.onView(view => {
    health.observe(view?.statuses ?? [], view?.pendingJobs)
    const needed = (id: PageFeatureId) => view?.statuses.some(status => status.feature === id && warrantsNotice(status))
    for (const id of wanted) if (!needed(id)) wanted.delete(id)
    const current = notices.read()
    if (current && !current.due.features.every(needed)) {
      const remaining = current.due.features.filter(needed)
      const held = unshown
      unshown = null
      notices.update(null)
      if (held) void giveBack(held.token)
      else if (remaining.length) request({ kind: "not-working", features: remaining }, ignore)
    } else if (current && !unshown && current.text !== noticeMessage(current.due)) {
      request(current.due, ignore)
    }
    void deliver()
  }))
  void page.hello.then(answer => {
    if (!root.disposed && answer.ok) root.add(page.watch("nav", () => health.navigated()))
  })
  for (const event of ["visibilitychange", "fullscreenchange"] as const) root.on(document, event, () => void deliver())
  return {
    ...services, site, build, root, pointer, link,
    lib,
    get playingQueue() { return queue?.() },
    attachQueue(create) {
      if (!lib.queue || site !== "www" || disposed || queue) return
      let client: QueueClient | undefined
      // Preserve the document's unconfirmed edits when a setting switches off and back on.
      queue = () => {
        const view = link.view
        if (!view?.queueGrant && !view?.features.some(f => f.id === "queue-button")) return undefined
        return client ??= create(options.runtime, build, page, root, options.deadline ?? timerDeadline,
          () => !root.disposed && link.view?.features.some(f => f.id === "queue-button") === true && !link.view.statuses.some(s => s.feature === "queue-button" && s.state === "not-working"),
          { doc: document, link })
      }
      root.add(link.onView(queue))
    },
    get disposed() { return disposed },
    recover(until = Date.now() + 2000) {
      const first = injected
      injected = false
      return checks.start(false, async () => {
        if (!first) return restore(true)
        await link.startup
        return eligible() && verifyFeatures()
      }, Math.min(2000, until - Date.now()))
    },
    define: definition => host.define(definition),
    attachKit(kit) {
      mount = kit.mount
      asks = kit.asks
      notices.transfer(kit.notices)
    },
    dispose
  }
}
