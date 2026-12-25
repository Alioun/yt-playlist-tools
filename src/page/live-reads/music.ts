import type { LiveSite } from "../live-reads"
import { callable, invoke, modernRenderers, targetRenderers } from "../live-reads"
import { readWatches } from "../read-port"
import { field } from "../read-parsers"

/** YouTube Music's own reads: a row's automix context, the media session, the app's queue and the bound app state. */
export const musicLiveReads: LiveSite = ({ window: win, document: doc, bindings }) => {
  const queue = () => field(doc.querySelector("ytmusic-app"), "queue")
  return {
    players: ["movie_player"],
    read(what, target) {
      switch (what) {
        case "shortsPlayer":
          return undefined
        case "targetData": {
          const renderer = target?.closest(targetRenderers)
          return renderer && !renderer.matches(modernRenderers) ? field(renderer, "data") : undefined
        }
        case "targetContext":
          return target?.closest(targetRenderers) ? { inAutomix: target.closest("#automix-contents") !== null } : undefined
        case "mediaMetadata":
          return field(win, "navigator", "mediaSession", "metadata")
        case "musicQueue":
          return invoke(queue(), "getItems")
        case "musicState":
          return bindings.musicState?.read()
        case "castPlayer":
          return bindings.castPlayer?.read()
      }
    },
    has(id) {
      if (id === readWatches.targetData) return [...doc.querySelectorAll(targetRenderers)].some(renderer => "data" in renderer)
      if (id === readWatches.targetContext) return doc.querySelector(targetRenderers) !== null
      if (id === readWatches.mediaMetadata) return field(win, "navigator", "mediaSession") !== undefined
      if (id === readWatches.musicQueue) return callable(queue(), "getItems")
      if (id === readWatches.musicState) return bindings.musicState !== undefined
      if (id === readWatches.castPlayer) return bindings.castPlayer !== undefined
      if (id === readWatches.queueChanges) return bindings.queueChanges !== undefined
      return false
    }
  }
}
