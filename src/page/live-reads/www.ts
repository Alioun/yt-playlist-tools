import { isVideoId } from "../../shared/model/validation"
import type { LiveSite } from "../live-reads"
import { callable, invoke, modernRenderers, targetRenderers } from "../live-reads"
import { readWatches } from "../read-port"
import { field } from "../read-parsers"

/** What YouTube's modern elements were drawn from. */
const drawnFrom = (element: Element): unknown => {
  const props = field(element, "rawProps")
  return callable(props, "data") ? invoke(props, "data") : undefined
}

/** YouTube's own reads: the Shorts player, and the modern lockups beside the legacy renderers' data. */
export const wwwLiveReads: LiveSite = ({ window: win, document: doc, player }) => {
  function lockup(renderer: Element): unknown {
    if (!renderer.isConnected || renderer.ownerDocument !== doc || renderer.closest("ytd-ad-slot-renderer, ytd-in-feed-ad-layout-renderer")) return undefined
    const key = renderer.matches("yt-lockup-view-model") ? "lockupViewModel" : "shortsLockupViewModel"
    let data = drawnFrom(renderer) ?? field(renderer, "data")
    // Many lockups are drawn by an element around them: a grid's item, a playlist page's list, a search card's button
    // group and a channel card's shelf. Their own data is missing, or a symbol where YouTube never set it. The element
    // around them holds it, and each lockup carries its item's tracking params.
    const tracking = field(renderer, "veContainer", "trackingParams")
    for (let holder = renderer.parentElement; typeof data !== "object" && holder; holder = holder.parentElement) {
      const around = drawnFrom(holder)
      const parts = [field(around, "contents")].flat().flatMap(part => field(part, "itemSectionRenderer", "contents") ?? field(part, "horizontalShelfViewModel", "items"))
      data = [field(around, "content"), field(around, "videoLockup"), ...parts]
        .map(item => field(item, "lockupViewModel"))
        .find(item => tracking && field(item, "rendererContext", "loggingContext", "loggingDirectives", "trackingParams") === tracking)
    }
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
