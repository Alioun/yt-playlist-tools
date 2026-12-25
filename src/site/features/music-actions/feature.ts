import type { ItemInfo, Job, JobInvocation, JobOf, JobResult, Stream, StreamData } from "../../../shared/contracts"
import type { I18n } from "../../../shared/i18n"
import { display } from "$kit"
import type { Key, PlaylistId } from "../../../shared/model"
import type { TabActions } from "../../core/actions"
import type { FeatureContext, FeatureDefinition, SiteView } from "../../core/feature-host"
import type { MusicItems, MusicItemTarget } from "../../core/items-music"
import type { Dispose } from "../../core/scope"
import type { SiteHealth } from "../../core/health"
import { likeStatusOf, quickActions, statusOf, withdrawn, type QuickAction } from "../../music/actions"
import type { MusicQuick, QuickAnswer, QuickTarget } from "../../kit/music/quick"
import { createHost, tooltip, type Drawn, type Host, type HostKind } from "./host"
import type { IconName } from "./icons"
import { offeredButtons, type ButtonAction } from "./offer"

export type MusicActionServices = {
  readonly document: Document
  readonly items: Pick<MusicItems, "track" | "readPointed" | "episodeTarget">
  readonly page: {
    run<J extends Job>(invocation: JobInvocation<J>, context?: { target?: Element }): Promise<JobResult<J>>
    watch<S extends Stream>(stream: S, onData: (data: StreamData<S>, stop: () => void) => void): () => void
  }
  readonly quick: Pick<MusicQuick, "act" | "casting" | "playing" | "openPicker" | "watch" | "unreadable">
  readonly actions: Pick<TabActions, "playlists">
  readonly i18n: I18n
  readonly notices: { wouldAct(feature: "music-actions"): void }
  /** Hover intent on a Save preloads `popovers.js` (YM-SAVE-16). */
  readonly preload: () => void
  /** Reports missing player-bar controls and conflicting item links. */
  readonly health?: Pick<SiteHealth, "playerBarMissing" | "itemUnrecognised"> & Partial<Pick<SiteHealth, "recheck" | "anchorPresent">>
  readonly os: "macos" | "windows" | "linux"
}
type State = "idle" | "busy" | "done" | "failed"
/** What a host shows: one item, the buttons it gets, and whether the queue buttons are dimmed for casting. */
type Shown = { readonly element: Element; readonly family: MusicItemTarget["family"] | "bar"; episode?: MusicItemTarget; item: ItemInfo; actions: readonly ButtonAction[]; casting: boolean }

export const settleMs = 1_500
const leaveMs = 120
const narrowTitle = 48
const icons: Readonly<Record<ButtonAction, IconName>> = {
  next: "queue_play_next", queue: "add_to_queue", save: "playlist_add", like: "thumb_up", remove: "remove_circle",
  library: "library_add", mix: "mix", album: "album", artist: "artist"
}
// After a nav the page draws its header and player bar a moment later; these bounded looks find them (ADR-0012).
const settleChecks = [0, 500, 1_500, 3_500]
const titles = ".title, yt-formatted-string.title, #song-title, .song-title"

function settingsOf(view: SiteView<"music"> | null) {
  const feature = view?.features.find(entry => entry.id === "music-actions")
  return feature?.id === "music-actions" ? feature.options : undefined
}
function keyOf(view: SiteView<"music"> | null, action: QuickAction): Key | null {
  const feature = view?.features.find(entry => entry.id === "music-keys")
  return feature?.id === "music-keys" ? feature.options.keys[action] as Key | null : null
}
function menuOf(element: Element): Element | null {
  return [...element.children].find(child => child.localName === "ytmusic-menu-renderer") ?? null
}
function destination(item: ItemInfo, position: "next" | "end") {
  const command = item.endpoints[position]?.queueAddEndpoint
  if (!command || typeof command !== "object" || Array.isArray(command)) return
  const target = command.queueTarget
  if (!target || typeof target !== "object" || Array.isArray(target)) return
  return target.playlistId ?? target.videoId
}
function sameTarget(before: ItemInfo, after: ItemInfo) {
  if (before.kind !== after.kind || before.videoId !== after.videoId || before.queueItemId !== after.queueItemId) return false
  if (before.videoId !== undefined) return true
  // The library toggle changes after a successful click. The queue destinations stay the same.
  const next = destination(before, "next"), end = destination(before, "end")
  if (next || end) return next === destination(after, "next") && end === destination(after, "end")
  return JSON.stringify(before.endpoints) === JSON.stringify(after.endpoints)
}

/**
 * Quick actions (03 §3, §4, §16): buttons on song rows, cards and queue items through one moving host, on album
 * and playlist headers, and the opt-in Save on the player bar. Each button's state follows the item, not the
 * element, because YouTube Music re-renders other songs into the same element (YM-QA-15).
 */
function start(context: FeatureContext<"music", MusicActionServices>): void {
  const { scope, view, document, items, page, quick, i18n, notices } = context
  items.track(scope)
  const tip = tooltip(document, scope)
  const states = new Map<string, Partial<Record<ButtonAction, State>>>()
  const serials = new WeakMap<Element, number>()
  let serial = 0, noticed = false
  let hoverRequest: { target: MusicItemTarget } | null = null
  let names: ReadonlyMap<PlaylistId, string> | null = null
  let hideTimer: Dispose = () => {}

  function stateKey(item: ItemInfo | null, element: Element, family: Shown["family"]): string {
    if (family === "bar") return `bar:${item?.videoId ?? ""}`
    if (item?.queueItemId !== undefined) return `queue:${String(item.queueItemId)}`
    let id = serials.get(element)
    if (id === undefined) { id = ++serial; serials.set(element, id) }
    return `item:${id}:${item?.title ?? ""}`
  }
  function stateOf(shown: Shown, action: ButtonAction): State {
    return states.get(stateKey(shown.item, shown.element, shown.family))?.[action] ?? "idle"
  }
  function setState(key: string, action: ButtonAction, state: State) {
    const entry = { ...states.get(key), [action]: state }
    if (state === "idle") delete entry[action]
    states.set(key, entry)
    redraw()
  }
  function quickSave(): PlaylistId | null {
    const current = view.read()
    const setup = current?.setup?.kind === "live" ? current.setup.setup : null
    return (setup?.musicSave ?? null) as PlaylistId | null
  }
  async function loadNames() {
    if (names !== null) return
    names = new Map()
    const answer = await context.actions.playlists(false)
    if ((answer.kind === "cached" || answer.kind === "listed") && answer.listing) names = new Map(answer.listing.rows.map(row => [row.id, row.title]))
    redraw()
  }

  /** The tooltip names the action and its live key; on a squeezed row it names the song too (YM-QA-12, YM-NARROW-2). */
  function labels(shown: Shown, action: QuickAction, base: string, tipBase = base): { label: string; tip: string } {
    const current = view.read()
    const key = keyOf(current, action)
    const title = shown.item.title
    const element = shown.element.querySelector(titles)
    const narrow = shown.family === "responsive-row" && element !== null && element.getBoundingClientRect().width > 0 && element.getBoundingClientRect().width < narrowTitle
    const named = title ? i18n.message("musicTip_named", { action: base, title }) : base
    const tipText = key
      ? narrow && title ? i18n.message("musicTip_namedKey", { action: tipBase, title, key: display(key, context.os) }) : i18n.message("musicTip_key", { action: tipBase, key: display(key, context.os) })
      : narrow && title ? i18n.message("musicTip_named", { action: tipBase, title }) : tipBase
    return { label: named, tip: tipText }
  }
  function drawn(shown: Shown): Drawn[] {
    const playlist = quickSave()
    const casting = i18n.message("musicHint_casting")
    return shown.actions.flatMap((action): Drawn[] => {
      const state = stateOf(shown, action)
      const dimmed = shown.casting && quickActions[action].queueEdit
      const stateIcon: IconName | null = state === "busy" ? "spinner" : state === "failed" ? "error" : state === "done" ? action === "save" ? "playlist_add_check" : "check" : null
      if (action === "save") {
        if (playlist === null) {
          const choose = i18n.message("musicAction_savePicker")
          return [{ id: "choose", icon: stateIcon ?? "playlist_add", label: labels(shown, "save", choose).label, tip: choose, disabled: state === "busy", pressed: null, split: null }]
        }
        const list = names?.get(playlist) ?? null
        const main = list ? i18n.message("quickSave_idle", { list }) : i18n.message("picker_saveMusicTitle")
        const current = view.read()
        if (current && statusOf(current, "music-actions")?.pickerBlocked) {
          return [{ id: "save", icon: stateIcon ?? "playlist_add", ...labels(shown, "save", main), disabled: state === "busy", pressed: null, split: null }]
        }
        return [
          { id: "save", icon: stateIcon ?? "playlist_add", ...labels(shown, "save", main), disabled: state === "busy", pressed: null, split: "main" },
          { id: "more", icon: "arrow_drop_down", ...labels(shown, "picker", i18n.message("musicAction_savePicker")), disabled: false, pressed: null, split: "more" }
        ]
      }
      const name = i18n.message(quickActions[action].name)
      const text = labels(shown, action, name, action === "mix" ? i18n.message("musicAction_mixTip") : name)
      // Cards without a native Like button expose only the next command. INDIFFERENT removes the current like.
      const liked = shown.item.likeState === null ? likeStatusOf(shown.item.endpoints.like) === "INDIFFERENT" : shown.item.likeState === "liked"
      const on = action === "like" ? liked : action === "library" ? shown.item.endpoints.library?.inLibrary === true : null
      const resting: IconName = action === "like" && on ? "thumb_up_filled" : action === "library" && on ? "library_add_check" : icons[action]
      return [{ id: action, icon: stateIcon ?? resting, label: text.label, tip: dimmed ? casting : text.tip, disabled: dimmed || state === "busy", pressed: on, split: null }]
    })
  }

  // The moving host for rows, cards and queue items (UI-YM-07).
  const hover = createHost(scope, document, "row", tip, (id, button) => { if (shownHover) void press(shownHover, hover, id, button) }, context.preload)
  let shownHover: Shown | null = null
  const headers = new Map<Element, { readonly host: Host; shown: Shown }>()
  type BarHost = { readonly host: Host; readonly anchor: Element; shown: Shown | null; readonly stop: Dispose }
  let bar: BarHost | null = null
  scope.add(() => { hover.dispose(); for (const entry of headers.values()) entry.host.dispose(); bar?.stop(); bar?.host.dispose(); watchedLike?.stop() })

  function redraw() {
    if (shownHover) hover.draw(drawn(shownHover))
    for (const entry of headers.values()) entry.host.draw(drawn(entry.shown))
    if (bar?.shown) bar.host.draw(drawn(bar.shown))
  }
  function subject(shown: Shown): QuickTarget {
    const move = shown.family === "queue-item" && !shown.item.selected && !shown.item.autoplay
    return { title: shown.item.title, videoId: shown.item.videoId ?? null, item: shown.item, element: shown.family === "bar" ? null : shown.element, move, episode: shown.episode }
  }
  function settle(key: string, action: ButtonAction, answer: QuickAnswer, shown: Shown) {
    // Moves, removes and toggles show no done check: the toast or the icon is the answer, and the element may hold another song by then (YM-MOVE-8).
    const check = answer.kind === "done" && (action === "save" || (action === "next" || action === "queue") && !subject(shown).move)
    const state: State = answer.kind === "failed" ? "failed" : check ? "done" : "idle"
    setState(key, action, state)
    if (state !== "idle") scope.timeout(() => { if (states.get(key)?.[action] === state) setState(key, action, "idle") }, settleMs)
  }
  async function press(shown: Shown, host: Host, id: string, button: HTMLElement) {
    const current = view.read(), settings = settingsOf(current)
    if (!settings || !current) return
    let target: QuickTarget = subject(shown)
    if (shown.family === "bar") {
      const playing = await quick.playing("save")
      if (playing.kind !== "target") return
      if (playing.target.videoId !== target.videoId) { quick.unreadable(); return }
      target = playing.target
    } else if (!shown.episode || (id !== "next" && id !== "queue")) {
      // The queue action verifies an episode and its command immediately before dispatch.
      const read = await page.run<JobOf<"itemInfo">>({ job: { kind: "itemInfo" } }, { target: shown.element })
      if (scope.disposed) return
      if (!read.ok || !shown.element.isConnected || !sameTarget(shown.item, read.data) || read.data.selected !== shown.item.selected) {
        discard(shown)
        quick.unreadable()
        return
      }
      if ((id === "library" && target.item?.endpoints.library?.inLibrary !== read.data.endpoints.library?.inLibrary) ||
          (id === "like" && (target.item?.likeState !== read.data.likeState || likeStatusOf(target.item?.endpoints.like) !== likeStatusOf(read.data.endpoints.like)))) {
        await reread(shown)
        return
      }
      target = subject({ ...shown, item: read.data })
    }
    if (scope.disposed) return
    const control = id === "more" || id === "choose" ? "save" : id as ButtonAction
    const active = () => {
      const latest = view.read(), options = settingsOf(latest)
      if (scope.disposed || !latest || latest.acct !== current.acct || !options) return
      const status = statusOf(latest, "music-actions")
      if ((id === "more" || id === "choose") && status?.pickerBlocked) return
      const available = shown.family === "bar"
        ? options.buttons.bar && latest.signedIn && !withdrawn(status, "bar")
        : offeredButtons(target.item ?? shown.item, shown.family, options.buttons, latest.signedIn, status).includes(control)
      return available ? options : undefined
    }
    const options = active()
    if (!options) { quick.unreadable(); return }
    const input = { opener: "music-actions" as const, feedback: options.feedback, by: "click" as const, button: host.anchor ?? button, current: () => !!active() }
    if (id === "more") { await quick.act("picker", target, input); return }
    if (id === "choose") { await quick.openPicker(target, input, "choose"); return }
    const action = id as ButtonAction
    const key = stateKey(target.item ?? shown.item, shown.element, shown.family)
    if (states.get(key)?.[action] === "busy") return
    setState(key, action, "busy")
    const answer = await quick.act(action, target, input)
    if (scope.disposed) return
    settle(key, action, answer, shown)
    void reread(shown)
  }
  function discard(shown: Shown) {
    if (shownHover === shown) hide(shown.element)
    const entry = headers.get(shown.element)
    if (entry?.shown === shown) { entry.host.dispose(); headers.delete(shown.element) }
  }
  /** After every action the host reads its item again, so a re-rendered element never keeps another song's state (YM-QA-15). */
  async function reread(shown: Shown) {
    if (shown.family === "bar") return
    const next = await offer(shown.element, shown.family)
    if (scope.disposed) return
    if (!next || !sameTarget(shown.item, next.item)) return discard(shown)
    Object.assign(shown, next)
    redraw()
  }

  /** The buttons this item gets here and now. A feature that isn't working draws nothing and raises its notice once (YM-FAIL-5). */
  async function offer(element: Element, family: MusicItemTarget["family"]): Promise<Shown | null> {
    const current = view.read(), settings = settingsOf(current)
    if (!current || !settings) return null
    const status = statusOf(current, "music-actions")
    if (status && (status.state === "not-working" || status.actions.length) && !noticed) { noticed = true; notices.wouldAct("music-actions") }
    context.health?.recheck?.()
    const read = await page.run<JobOf<"itemInfo">>({ job: { kind: "itemInfo" } }, { target: element })
    if (!read.ok || scope.disposed || view.read() !== current) return null
    let episode: MusicItemTarget | undefined
    if (read.data.kind === "episode" && (family === "responsive-row" || family === "header")) {
      episode = items.episodeTarget(element, read.data)
      if (!episode) { context.health?.itemUnrecognised("music-actions"); return null }
    }
    if (status?.pickerBlocked && read.data.videoId) context.health?.recheck?.(read.data.videoId)
    context.health?.anchorPresent?.(family === "header" ? "music-headers" : "music-items")
    const actions = offeredButtons(read.data, family, settings.buttons, current.signedIn, status)
    if (!actions.length) return null
    const casting = actions.some(action => quickActions[action].queueEdit) && await quick.casting()
    void loadNames()
    return { element, family, item: read.data, actions, casting, episode }
  }

  function hide(stale?: Element) {
    hideTimer(); hideTimer = () => {}
    if (!stale || hoverRequest?.target.element === stale) hoverRequest = null
    shownHover = null
    tip.hide()
    hover.detach()
  }
  function hideSoon() {
    if (!hoverRequest) return
    hoverRequest = null
    if (!shownHover) return
    hideTimer = scope.timeout(hide, leaveMs)
  }
  async function show(target: MusicItemTarget, refresh = false) {
    const current = hoverRequest?.target
    if (!refresh && current?.element === target.element && current.signature === target.signature) return
    const request = { target }
    hoverRequest = request
    hideTimer()
    const next = await offer(target.element, target.family)
    if (request !== hoverRequest || scope.disposed) return
    if (!next) { hide(); hoverRequest = request; return }
    if (next.episode ? next.episode.signature !== target.signature : target.identity.kind === "episode") {
      context.health?.itemUnrecognised("music-actions")
      hide()
      return
    }
    // Rows and queue items join their own flex row before YouTube Music's like and ⋮; cards sit on the thumbnail overlay (UI-YM-09 to UI-YM-13).
    const place = target.family === "two-row-card" ? target.element.querySelector("ytmusic-item-thumbnail-overlay-renderer") : menuOf(target.element)
    if (!place) { hide(); return }
    hover.kind = target.family === "two-row-card" ? "card" : "row"
    if (target.family === "two-row-card") {
      if (hover.host.parentElement !== place) { hover.detach(); place.append(hover.host) }
    } else if (hover.host.nextElementSibling !== place) { hover.detach(); place.before(hover.host) }
    shownHover = next
    hover.draw(drawn(next))
  }
  function pointed() {
    if (scope.disposed) return
    const found = items.readPointed()
    if (found.kind === "no-pointed-item" && found.reason === "player") syncBar()
    if (found.kind !== "pointed-item" || found.target.family === "header") { hideSoon(); return }
    void show(found.target)
  }

  let generation = 0
  const inspecting = new WeakMap<Element, number>()
  async function syncHeaders() {
    if (document.hidden) return
    const ticket = generation
    for (const [header, entry] of headers) {
      if (header.isConnected && entry.host.host.isConnected && entry.host.host.parentElement === header.querySelector("#action-buttons")) continue
      entry.host.dispose()
      headers.delete(header)
    }
    for (const header of document.querySelectorAll("ytmusic-responsive-header-renderer")) {
      if (headers.has(header) || inspecting.get(header) === ticket) continue
      inspecting.set(header, ticket)
      const next = await offer(header, "header").finally(() => {
        if (inspecting.get(header) === ticket) inspecting.delete(header)
      })
      const box = header.querySelector("#action-buttons")
      if (!next || !box || scope.disposed || document.hidden || ticket !== generation || !header.isConnected || headers.has(header)) continue
      const host = createHost(scope, document, "header", tip, (id, button) => { const entry = headers.get(header); if (entry) void press(entry.shown, host, id, button) }, context.preload)
      const menu = menuOf(box)
      if (menu) menu.before(host.host)
      else box.append(host.host)
      headers.set(header, { host, shown: next })
      host.draw(drawn(next))
    }
  }
  function dropHeaders() {
    generation++
    for (const entry of headers.values()) entry.host.dispose()
    headers.clear()
  }

  /** YouTube Music hides its like in a narrow window and while an ad plays; a hidden like is no anchor (YM-BAR-3). */
  function shownLike(element: Element | null): Element | null {
    if (!element || element.hasAttribute("hidden")) return null
    return document.defaultView?.getComputedStyle(element).display === "none" ? null : element
  }
  // The like YouTube Music may hide or show again, watched while the setting is on so the Save follows it.
  let watchedLike: { readonly element: Element; readonly stop: Dispose } | null = null
  function watchLike(element: Element | null) {
    if (watchedLike?.element === element) return
    watchedLike?.stop()
    watchedLike = element ? { element, stop: scope.observe(element, { attributes: true, attributeFilter: ["hidden", "style", "class"] }, () => syncBar()) } : null
  }
  /** The opt-in Save beside YouTube Music's like, in the classic bar or the Wiz miniplayer; no anchor, nothing drawn (YM-BAR-2, YM-BAR-3). */
  function syncBar() {
    const current = view.read(), settings = settingsOf(current)
    const status = current ? statusOf(current, "music-actions") : undefined
    const on = settings?.buttons.bar === true && current?.signedIn === true && !document.hidden
    if (on && status && (status.state === "not-working" || status.actions.length) && !noticed) { noticed = true; notices.wouldAct("music-actions") }
    const classicLike = on ? document.querySelector("ytmusic-player-bar #like-button-renderer") : null
    const wizBar = on && !classicLike ? document.querySelector("ytmusic-miniplayer yt-video-action-bar-view-model") : null
    watchLike(classicLike ?? wizBar)
    const classic = shownLike(classicLike)
    const found = classic ?? shownLike(wizBar)
    if (found) {
      context.health?.anchorPresent?.("music-player-bar")
      context.health?.recheck?.()
      if (status?.jobs.includes("nowPlaying") || status?.pickerBlocked) {
        void page.run<JobOf<"nowPlaying">>({ job: { kind: "nowPlaying" } }).then(answer => {
          if (!scope.disposed && answer.ok && answer.data && status.pickerBlocked) context.health?.recheck?.(answer.data.videoId)
        })
      }
    }
    const anchor = withdrawn(status, "bar") ? null : found
    if (bar && bar.anchor !== anchor) { bar.stop(); bar.host.dispose(); bar = null }
    if (!anchor) return
    if (!bar) {
      const kind: HostKind = classic ? "bar" : "wiz"
      const host = createHost(scope, document, kind, tip, (id, button) => { if (bar?.shown) void press(bar.shown, host, id, button) }, context.preload)
      // The song is followed from the app's own events, and only while the Save is drawn (YM-BAR-7, YM-BAR-9).
      const entry: BarHost = { host, anchor, shown: null, stop: page.watch("nowPlaying", song => {
        entry.shown = song ? { element: anchor, family: "bar", actions: ["save"], casting: false,
          item: { kind: "song", type: { kind: "unclassified" }, title: song.title, videoId: song.videoId, selected: true, autoplay: false, hasOwnLike: true, likeState: null, endpoints: {} } } : null
        if (entry.shown) { void loadNames(); host.draw(drawn(entry.shown)) } else host.draw([])
      }) }
      bar = entry
    }
    if (bar.host.host.nextElementSibling !== anchor) anchor.before(bar.host.host)
    redraw()
  }

  // YM-FAIL-8: once the page settled, a visible player bar playing a song with no like at all is breakage. A like
  // YouTube Music hides, in a narrow window or for an ad, is still there and isn't (YM-BAR-3). PROVISIONAL until a live check.
  async function checkBar() {
    const current = view.read(), settings = settingsOf(current)
    if (settings?.buttons.bar !== true || current?.signedIn !== true || document.hidden) return
    const playerBar = document.querySelector("ytmusic-player-bar")
    if (!shownLike(playerBar) || !playerBar || playerBar.querySelector("#like-button-renderer, ytmusic-like-button-renderer")) return
    const song = await page.run<JobOf<"nowPlaying">>({ job: { kind: "nowPlaying" } })
    if (!scope.disposed && song.ok && song.data !== null) context.health?.playerBarMissing()
  }
  let checks: Dispose[] = []
  function settleLooks() {
    for (const stop of checks) stop()
    checks = settleChecks.map(ms => scope.timeout(() => { void syncHeaders(); syncBar(); if (ms === settleChecks.at(-1)) void checkBar() }, ms))
  }
  scope.add(page.watch("nav", () => { hide(); dropHeaders(); states.clear(); settleLooks() }))
  scope.add(quick.watch(progress => {
    // A key on a shown item takes that item's button through the same states (YM-KEY-11).
    const action = progress.action === "picker" ? null : progress.action
    const shown = [shownHover, ...[...headers.values()].map(entry => entry.shown)].find(entry => entry?.element === progress.element) ?? null
    if (!shown || !action || !shown.actions.includes(action)) return
    const key = stateKey(shown.item, shown.element, shown.family)
    if (progress.state === "busy") setState(key, action, "busy")
    else { settle(key, action, { kind: progress.state, text: null }, shown); void reread(shown) }
  }))
  let applied: string | undefined
  view.subscribe(current => {
    const signature = JSON.stringify([current.features, statusOf(current, "music-actions"), current.signedIn, quickSave()])
    if (applied === signature) return
    applied = signature
    tip.hide()
    names = null
    if (!statusOf(current, "music-actions")?.actions.length) noticed = false
    if (hoverRequest) void show(hoverRequest.target, true)
    dropHeaders(); void syncHeaders(); syncBar()
  })
  scope.on(document, "pointerover", pointed, { capture: true, passive: true })
  scope.on(document, "focusin", pointed, true)
  scope.on(document, "pointerout", event => { if (event.relatedTarget === null) hideSoon() }, true)
  scope.onReturn(() => { void syncHeaders(); syncBar() })
  scope.on(document, "visibilitychange", () => { if (document.hidden) syncBar() })
  // A narrow window hides the like through YouTube Music's styles, which no attribute shows, so a resize looks again.
  let resized: Dispose = () => {}
  const win = document.defaultView
  if (win) {
    scope.on(win, "blur", () => { if (document.activeElement !== hover.host) hideSoon() })
    scope.on(win, "resize", () => { resized(); resized = scope.timeout(() => { if (watchedLike) syncBar() }, 150) }, { passive: true })
  }
  settleLooks()
}

export const musicActions: FeatureDefinition<"music", MusicActionServices> = { id: "music-actions", start }
