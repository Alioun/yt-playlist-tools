import type { WatchId } from "../shared/contracts"
import type { PageEvent, PageRead, PageReadPort } from "./read-port"
import { readWatches } from "./read-port"
import { field } from "./read-parsers"

export type RawReadBinding = { read(): unknown }
export type RawChangeBinding = { onChange(changed: () => void): () => void }
export type LiveReadBindings = {
  navigation?: RawReadBinding
  musicState?: RawReadBinding
  castPlayer?: RawReadBinding
  queueChanges?: RawChangeBinding
}
export interface LiveReadPort extends PageReadPort {
  readonly disposed: boolean
  dispose(): void
}
/** What the shared port lends one site's own reads. */
export type LivePage = {
  readonly window: Window
  readonly document: Document
  readonly bindings: LiveReadBindings
  /** The player root with this id, read as every player read is. */
  player(id: string): unknown
}
/** The reads a site answers itself. Every page answers navigation, location and the watch player the same way. */
export type SiteRead = Exclude<PageRead, "navigation" | "location" | "watchPlayer">
/** One site's own reads: the player roots its streams follow, and the reads and watches only that site has. */
export type SiteReads = {
  readonly players: readonly string[]
  read(what: SiteRead, target: Element | undefined): unknown
  /** The video page a loaded tab shows, for a page half that came too late for its navigation event. */
  opened?(): unknown
  has(id: WatchId): boolean
}
export type LiveSite = (page: LivePage) => SiteReads

/** Returns true when the event brought someone a reading. */
type Sink = (detail: unknown) => unknown
type Root = {
  node: Element
  video: HTMLVideoElement | null
  ad: boolean
  media: boolean
  stops: (() => void)[]
}
/** After an event these ticks pass a second of media apart, so a low goal is met at once and YouTube Music's late song details show soon. */
const closeTicksAfterEvent = 3
/**
 * A playing video ticks four times a second. After the close ticks, one passes per hundredth of the video, a second to five seconds apart, or every five seconds for a song.
 * Near the end they come closer again, and every tick of the last second passes, so a short video that loops is counted whole.
 */
function tickDistance(closeTicks: number, at: number, duration: number, song: boolean): number {
  const left = duration - at
  if (left < 1) return 0
  if (closeTicks > 0 || left < 10) return 1
  return song ? 5 : Math.min(5, Math.max(1, duration / 100 || 1))
}
const mediaEvents = ["play", "pause", "seeking", "seeked", "ratechange", "durationchange", "loadedmetadata", "emptied"]
export const targetRenderers = [
  "ytmusic-responsive-list-item-renderer",
  "ytmusic-two-row-item-renderer",
  "ytmusic-player-queue-item",
  "ytmusic-responsive-header-renderer",
  "ytd-video-renderer",
  "ytd-rich-grid-media",
  "ytd-grid-video-renderer",
  "ytd-compact-video-renderer",
  "ytd-playlist-panel-video-renderer",
  "ytd-playlist-video-renderer",
  "yt-lockup-view-model",
  "ytm-shorts-lockup-view-model"
].join(",")
export const modernRenderers = "yt-lockup-view-model, ytm-shorts-lockup-view-model"

export function invoke(receiver: unknown, name: string): unknown {
  const method = field(receiver, name)
  return typeof method === "function" ? Reflect.apply(method, receiver, []) : undefined
}
export function callable(receiver: unknown, name: string): boolean {
  return typeof field(receiver, name) === "function"
}

export function createLiveReadPort(options: { site: LiveSite; window: Window; document: Document; bindings?: LiveReadBindings; browser?: "chrome" | "firefox" }): LiveReadPort {
  const { window: win, document: doc } = options
  const bindings = options.bindings ?? {}
  const sinks: Record<PageEvent, Set<Sink>> = {
    navigation: new Set(),
    playerIdentity: new Set(),
    player: new Set(),
    music: new Set(),
    queue: new Set()
  }
  const roots = new Map<string, Root>()
  const navigationStops: (() => void)[] = []
  const identityStops: (() => void)[] = []
  let queueStop: (() => void) | undefined
  let rawNavigation: unknown
  let disposed = false
  /** The player whose ticks are held back, from the media time of the last one passed on, `tick`, up to `held`. */
  let ticking: Root | undefined,
    tick = 0,
    held = 0,
    closeTicks = closeTicksAfterEvent
  const siteReads = options.site({ window: win, document: doc, bindings, player })

  function emit(event: PageEvent, detail?: unknown): boolean {
    let read = false
    for (const sink of [...sinks[event]]) {
      if (!sinks[event].has(sink) || disposed) continue
      try {
        if (sink(detail) === true) read = true
      } catch {}
    }
    return read
  }
  /** Reports the seconds that played in ticks held back. The next tick passes. */
  function settle(): void {
    const played = held - tick
    ticking = undefined
    held = tick
    closeTicks = closeTicksAfterEvent
    if (played > 0) emit("player", played)
  }
  /** Every event but a tick can move the player on, so what played before it goes first. */
  function report(event: PageEvent, detail?: unknown): void {
    settle()
    emit(event, detail)
  }
  function listen(node: EventTarget, event: string, changed: EventListener, capture = false): () => void {
    let active = true
    const listener: EventListener = value => {
      if (active && !disposed) changed(value)
    }
    node.addEventListener(event, listener, capture)
    return () => {
      if (active) {
        active = false
        node.removeEventListener(event, listener, capture)
      }
    }
  }
  function clear(stops: (() => void)[]): void {
    for (const stop of stops.splice(0)) {
      try {
        stop()
      } catch {}
    }
  }
  function needsIdentity(): boolean {
    return sinks.playerIdentity.size + sinks.player.size + sinks.music.size > 0
  }
  function needsMedia(): boolean {
    return sinks.player.size + sinks.music.size > 0
  }
  function stopRoots(): void {
    for (const root of roots.values()) clear(root.stops)
    roots.clear()
  }
  function reconcileRoots(): void {
    if (disposed || !needsIdentity()) {
      stopRoots()
      return
    }
    for (const id of siteReads.players) {
      const node = doc.getElementById(id)
      const video = node?.querySelector("video") ?? null
      const old = roots.get(id)
      if (old?.node === node && old?.video === video && old?.media === needsMedia()) continue
      if (old) {
        clear(old.stops)
        roots.delete(id)
      }
      if (!node) continue
      const root: Root = { node, video, ad: old?.node === node && old.video === video && old.ad, media: needsMedia(), stops: [] }
      roots.set(id, root)
      const current = () => !disposed && roots.get(id) === root && doc.getElementById(id) === node
      const happened = () => {
        report("player")
        emit("music")
      }
      const changed = () => {
        if (!current()) return
        reconcileRoots()
        report("playerIdentity", { id })
      }
      root.stops.push(listen(node, "onVideoDataChange", changed))
      // Nobody may follow the player when an ad starts or ends, and whoever does next still has to know.
      for (const event of ["onAdStart", "onAdEnd"])
        root.stops.push(
          listen(node, event, () => {
            if (current()) {
              root.ad = event === "onAdStart"
              happened()
            }
          })
        )
      if (needsMedia()) {
        if (video) {
          const playing = () => current() && node.querySelector("video") === video
          for (const event of mediaEvents) {
            root.stops.push(
              listen(video, event, () => {
                if (playing()) happened()
              })
            )
          }
          root.stops.push(
            listen(video, "timeupdate", () => {
              const song = sinks.player.size === 0
              if (song && sinks.music.size === 0) return
              // The player has moved on already, and the event that says so comes next.
              if (video.seeking || video.paused || !playing()) return
              const at = video.currentTime
              if (ticking === root && at >= tick && at < tick + tickDistance(closeTicks, at, video.duration, song)) {
                held = at
                return
              }
              if (ticking !== root || at < tick) settle()
              // Nobody could read the player, so the next tick tries again.
              if (!emit("player") && !song) return
              emit("music")
              ticking = root
              tick = held = at
              if (closeTicks > 0) closeTicks--
            })
          )
        }
      }
    }
  }
  function scopedPlayerUpdate(event: Event): void {
    const target = event.target
    if (target === null || !("nodeType" in target) || !isElement(target)) return
    const known = target.closest("#movie_player, #shorts-player, ytd-player[context='WEB_PLAYER_CONTEXT_CONFIG_ID_KEVLAR_WATCH']")
    if (!known) return
    reconcileRoots()
    report("playerIdentity", { id: known.id === "movie_player" || known.id === "shorts-player" ? known.id : known.querySelector("#movie_player")?.id })
  }
  function updateEvents(): void {
    settle()
    const needsNavigation = sinks.navigation.size > 0 || needsIdentity()
    if (needsNavigation && navigationStops.length === 0) {
      navigationStops.push(
        listen(doc, "yt-navigate-finish", event => {
          rawNavigation = "detail" in event ? event.detail : undefined
          reconcileRoots()
          report("navigation", rawNavigation)
        }),
        // A page half that came after the event but before the page finished loading reports the video once it has.
        listen(win, "load", () => {
          if (!rawNavigation && siteReads.opened?.()) report("navigation")
        }),
        // Auto-add saves on these events too, and a capturing listener runs first, whichever half listened first.
        listen(win, "beforeunload", settle, true),
        listen(win, "pagehide", settle, true)
      )
    } else if (!needsNavigation) {
      clear(navigationStops)
      rawNavigation = undefined
    }
    if (needsIdentity() && identityStops.length === 0) identityStops.push(listen(doc, "yt-player-updated", scopedPlayerUpdate))
    else if (!needsIdentity()) clear(identityStops)
    reconcileRoots()
    if (sinks.queue.size > 0 && !queueStop) {
      if (!bindings.queueChanges) throw new Error("Missing queue change binding")
      let active = true
      const release = bindings.queueChanges.onChange(() => {
        if (active && !disposed) emit("queue")
      })
      const stop = () => {
        if (active) {
          active = false
          release()
        }
      }
      if (disposed || sinks.queue.size === 0) stop()
      else queueStop = stop
    } else if (sinks.queue.size === 0 && queueStop) {
      const stop = queueStop
      queueStop = undefined
      stop()
    }
  }
  function player(id: string): unknown {
    reconcileRoots()
    const root = doc.getElementById(id)
    if (!root) return undefined
    const video = root.querySelector("video")
    const local = () => {
      if (!video || root.classList.contains("remote-connected") || root.classList.contains("ytp-cast-connected")) return false
      // Firefox has no Remote Playback API. Require a local stream and YouTube's presenting player check.
      if (options.browser === "firefox" && !Reflect.has(video, "remote")) return video.readyState >= 2 && video.currentSrc.startsWith("blob:https://www.youtube.com/")
      return video.remote?.state === "disconnected"
    }
    return {
      adShowing: root.classList.contains("ad-showing"),
      adActive: roots.get(id)?.node === root && roots.get(id)?.ad === true,
      get playerState() {
        return invoke(root, "getPlayerState")
      },
      get localPlayback() {
        return !!video && !video.ended && local()
      },
      get localEnded() {
        return !!video && video.ended && !video.loop && local()
      },
      // YouTube moves its one player here while a page other than the video's is open.
      miniplayer: root.closest("ytd-miniplayer") !== null,
      get presentingPlayerType() {
        return invoke(root, "getPresentingPlayerType")
      },
      get videoData() {
        return invoke(root, "getVideoData")
      },
      get response() {
        return invoke(root, "getPlayerResponse")
      },
      get currentTime() {
        return invoke(root, "getCurrentTime")
      },
      get duration() {
        return invoke(root, "getDuration")
      },
      get video() {
        return video
          ? {
              currentTime: field(video, "currentTime"),
              duration: field(video, "duration"),
              playbackRate: field(video, "playbackRate"),
              paused: field(video, "paused"),
              seeking: field(video, "seeking")
            }
          : undefined
      }
    }
  }
  function present(id: WatchId): boolean {
    if (disposed) return false
    if (id === readWatches.identity) return callable(field(win, "ytcfg"), "get")
    if (id === readWatches.navigation) return bindings.navigation !== undefined || rawNavigation !== undefined
    if (id === readWatches.location) return true
    if (id === readWatches.watchPlayer || id === readWatches.shortsPlayer) {
      const node = doc.getElementById(id === readWatches.watchPlayer ? "movie_player" : "shorts-player")
      return node !== null && callable(node, "getVideoData") && callable(node, "getPlayerResponse")
    }
    return siteReads.has(id)
  }
  return {
    get disposed() {
      return disposed
    },
    config(key) {
      if (disposed) return undefined
      const ytcfg = field(win, "ytcfg"),
        get = field(ytcfg, "get")
      return typeof get === "function" ? Reflect.apply(get, ytcfg, [key]) : undefined
    },
    read(what, target) {
      if (disposed) return undefined
      switch (what) {
        case "navigation":
          return bindings.navigation ? bindings.navigation.read() : (rawNavigation ?? siteReads.opened?.())
        case "location":
          return { pathname: win.location.pathname, search: win.location.search }
        case "watchPlayer":
          return player("movie_player")
        default:
          return siteReads.read(what, target)
      }
    },
    on(event, changed) {
      if (disposed) return () => {}
      const sink: Sink = detail => changed(detail)
      sinks[event].add(sink)
      try {
        updateEvents()
      } catch (error) {
        sinks[event].delete(sink)
        updateEvents()
        throw error
      }
      let active = true
      return () => {
        if (!active) return
        active = false
        sinks[event].delete(sink)
        updateEvents()
      }
    },
    has: present,
    dispose() {
      if (disposed) return
      disposed = true
      for (const group of Object.values(sinks)) group.clear()
      clear(navigationStops)
      clear(identityStops)
      stopRoots()
      const stop = queueStop
      queueStop = undefined
      try {
        stop?.()
      } finally {
        rawNavigation = undefined
      }
    }
  }
}

function isElement(value: unknown): value is Element {
  return value !== null && typeof value === "object" && field(value, "nodeType") === 1 && typeof field(value, "closest") === "function"
}
