import { isVideoId } from "../../shared/model/validation"
import type { LiveSite } from "../live-reads"
import { callable, invoke, modernRenderers, targetRenderers } from "../live-reads"
import { readWatches } from "../read-port"
import { field } from "../read-parsers"

/** YouTube's own reads: the Shorts player, and the modern lockups beside the legacy renderers' data. */
export const wwwLiveReads: LiveSite = ({ window: win, document: doc, player }) => {
  /**
   * A channel card in search results draws its shelf's lockups itself, so they hold no data. The card's data holds
   * theirs, and each lockup carries its item's tracking params.
   */
  function shelved(lockup: Element): unknown {
    const tracking = field(lockup, "veContainer", "trackingParams")
    const props = field(lockup.closest("yt-official-card-view-model"), "rawProps")
    const contents = callable(props, "data") ? field(invoke(props, "data"), "contents") : undefined
    if (typeof tracking !== "string" || !Array.isArray(contents)) return undefined
    for (const content of contents) {
      const items: unknown = field(content, "horizontalShelfViewModel", "items")
      if (!Array.isArray(items)) continue
      for (const item of items) {
        const data = field(item, "lockupViewModel")
        if (field(data, "rendererContext", "loggingContext", "loggingDirectives", "trackingParams") === tracking) return data
      }
    }
    return undefined
  }
  function lockup(renderer: Element): unknown {
    if (!renderer.isConnected || renderer.ownerDocument !== doc || renderer.closest("ytd-ad-slot-renderer, ytd-in-feed-ad-layout-renderer")) return undefined
    const key = renderer.matches("yt-lockup-view-model") ? "lockupViewModel" : "shortsLockupViewModel"
    const props = field(renderer, "rawProps")
    const own = callable(props, "data") ? invoke(props, "data") : field(renderer, "data")
    // A data property YouTube never set reads as a symbol.
    const data = own === undefined || typeof own === "symbol" ? shelved(renderer) : own
    const wrapped = field(data, key)
    const direct = field(renderer, key)
    const other = key === "lockupViewModel" ? "shortsLockupViewModel" : "lockupViewModel"
    if (field(data, other) !== undefined || field(renderer, other) !== undefined) return undefined
    if (
      wrapped !== undefined &&
      ["contentId", "videoId", "contentType", "onTap", "title", "metadata", "overlayMetadata", "rendererContext", "navigationEndpoint"].some(name => field(data, name) !== undefined)
    )
      return undefined
    const candidate = wrapped ?? data
    if (candidate !== undefined && direct !== undefined && candidate !== direct) return undefined
    const raw = candidate ?? direct
    if (key === "lockupViewModel" ? field(raw, "metadata", "lockupMetadataViewModel") === undefined : field(raw, "overlayMetadata") === undefined || field(raw, "onTap") === undefined) return undefined
    return raw
  }
  return {
    players: ["movie_player", "shorts-player"],
    opened() {
      if (doc.readyState !== "complete") return undefined
      const { pathname, search } = win.location
      const shorts = pathname.startsWith("/shorts/")
      const videoId = shorts ? pathname.split("/")[2] : pathname === "/watch" ? new URLSearchParams(search).get("v") : undefined
      // Without its player's data the page isn't ready, and reading it would report a missing player.
      if (!isVideoId(videoId) || !invoke(doc.getElementById(shorts ? "shorts-player" : "movie_player"), "getPlayerResponse")) return undefined
      return shorts ? { pageType: "WEB_PAGE_TYPE_SHORTS", endpoint: { reelWatchEndpoint: { videoId } } } : { pageType: "WEB_PAGE_TYPE_WATCH", endpoint: { watchEndpoint: { videoId } } }
    },
    read(what, target) {
      switch (what) {
        case "shortsPlayer":
          return player("shorts-player")
        case "targetData": {
          const renderer = target?.closest(targetRenderers)
          if (!renderer) return undefined
          return renderer.matches(modernRenderers) ? lockup(renderer) : field(renderer, "data")
        }
        case "targetContext":
        case "mediaMetadata":
        case "musicQueue":
        case "musicState":
        case "castPlayer":
          return undefined
      }
    },
    has(id) {
      return (
        id === readWatches.targetData &&
        [...doc.querySelectorAll(targetRenderers)].some(
          renderer =>
            "data" in renderer || (renderer.matches(modernRenderers) && ("lockupViewModel" in renderer || "shortsLockupViewModel" in renderer || callable(field(renderer, "rawProps"), "data")))
        )
      )
    }
  }
}
