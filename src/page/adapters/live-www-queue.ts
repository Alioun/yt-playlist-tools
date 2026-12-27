import type { WwwQueuePort } from "../gateway/www-queue"
import { field } from "../read-parsers"
import { cardMenuButtons } from "../../shared/youtube/card-menu-buttons"
import type { WwwResolver } from "./www-resolver"

const youtube = "https://www.youtube.com"
// YouTube keeps a menu 8 px off its button and, for some menus, 24 px inside the window. At a pointer both hold the menu off the point.
const buttonGaps = ["addSpacing", "avoidOuterEdge"]

export function createLiveWwwQueue(options: { window: Window; document: Document; resolver: WwwResolver }): WwwQueuePort {
  const { window: win, document: doc, resolver } = options
  const watches = new WeakMap<HTMLVideoElement, { src: string; token: string }>()
  return {
    watchToken() {
      const manager = doc.querySelector("yt-playlist-manager")
      const players = doc.querySelectorAll<HTMLVideoElement>("#movie_player video")
      const media = players[0]
      if (typeof field(manager, "getPlaylistData") !== "function" || players.length !== 1 || !media?.currentSrc || media.readyState < 2) return
      if (media.closest("ytd-miniplayer, .ytp-player-minimized")) return
      const previous = watches.get(media)
      if (previous?.src === media.currentSrc) return previous.token
      const token = crypto.randomUUID()
      watches.set(media, { src: media.currentSrc, token })
      return token
    },
    has: () => win.location.origin === youtube && resolver.find() !== undefined,
    resolve(endpoint, context) {
      if (win.location.origin !== youtube) return { kind: "not-sent", cause: "missing" }
      return resolver.command(endpoint, context)
    },
    panel() {
      const manager = doc.querySelector("yt-playlist-manager")
      const read = field(manager, "getPlaylistData")
      return [
        // Off the watch page YouTube hides that page with the queue it last showed, which later edits don't reach.
        ...[...doc.querySelectorAll("ytd-playlist-panel-renderer")]
          .filter(panel => !panel.closest("[hidden]"))
          .flatMap(panel => [field(panel, "data"), field(panel, "polymerController", "data"), field(panel, "inst", "data")]),
        // Off the watch page only YouTube's playlist manager holds the queue.
        typeof read === "function" ? Reflect.apply(read, manager, []) : undefined
      ]
    },
    connected: target => target.isConnected && target.ownerDocument === doc,
    onAction(seen) {
      const listener = (event: Event) => {
        seen("detail" in event ? event.detail : undefined)
      }
      doc.addEventListener("yt-action", listener, true)
      return () => doc.removeEventListener("yt-action", listener, true)
    },
    onPlaybackChange(changed) {
      const events = ["loadstart", "emptied", "ended", "playing", "yt-navigate-start", "yt-player-updated", "pagehide"]
      for (const event of events) win.addEventListener(event, changed, true)
      return () => {
        for (const event of events) win.removeEventListener(event, changed, true)
      }
    },
    onPanel(changed) {
      // YouTube's playlist manager raises this after it stores new queue data, so the data is readable inside the listener.
      const listener = () => changed()
      doc.addEventListener("yt-playlist-data-updated", listener, true)
      return () => doc.removeEventListener("yt-playlist-data-updated", listener, true)
    },
    onMenu(target, at, opened) {
      // YouTube marks a dropdown opened before it places it, so moving its anchor here draws it once, at the pointer.
      const listener = (event: Event) => {
        const dropdown = event.target
        if (!(dropdown instanceof Element) || dropdown.localName !== "tp-yt-iron-dropdown" || field(event, "detail", "value") !== true) return
        const anchoredAt = field(dropdown, "positionTarget")
        if (!(anchoredAt instanceof Node) || !target.contains(anchoredAt)) return
        stop()
        const anchor = doc.createElement("div")
        anchor.style.cssText = `position:fixed;left:${at.x}px;top:${at.y}px;width:0;height:0;pointer-events:none`
        doc.body.append(anchor)
        Reflect.set(dropdown, "positionTarget", anchor)
        const gaps = buttonGaps.filter(gap => field(dropdown, gap) === true)
        for (const gap of gaps) Reflect.set(dropdown, gap, false)
        // YouTube places the menu before its rows settle. A menu that opened upward keeps its top, so its bottom edge would leave the pointer.
        const settled = new ResizeObserver(() => {
          const refit = field(dropdown, "refit")
          if (typeof refit === "function") Reflect.apply(refit, dropdown, [])
        })
        settled.observe(dropdown)
        const closed = (change: Event) => {
          if (change.target !== dropdown || field(change, "detail", "value") !== false) return
          dropdown.removeEventListener("opened-changed", closed)
          settled.disconnect()
          for (const gap of gaps) Reflect.set(dropdown, gap, true)
          if (field(dropdown, "positionTarget") === anchor) Reflect.set(dropdown, "positionTarget", anchoredAt)
          anchor.remove()
        }
        dropdown.addEventListener("opened-changed", closed)
        opened()
      }
      const stop = () => doc.removeEventListener("opened-changed", listener, true)
      doc.addEventListener("opened-changed", listener, true)
      return stop
    },
    openMenu(target) {
      for (const selector of cardMenuButtons) {
        const button = target.querySelector(selector)
        if (button instanceof HTMLElement && button.isConnected) {
          button.click()
          return "clicked"
        }
      }
      return "missing"
    }
  }
}
