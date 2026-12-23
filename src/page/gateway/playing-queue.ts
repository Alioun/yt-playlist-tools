import type { QueueView } from "../../shared/contracts/playing-queue"
import type { PageReads } from "../read-gateway"
import { field, parsePlayer } from "../read-parsers"
import { readQueueCopy } from "../parsers/queue-copy"
import { parseQueuePanel } from "../parsers/www-queue"

function readLocalPlayer(reads: PageReads) {
  const { nav, raw, player } = reads.current("playingQueue")
  if (player !== "watch" || nav?.navigation.kind !== "watch" || field(raw, "presentingPlayerType") !== 1) return null
  const current = parsePlayer({ raw, player, navigation: nav, miniplayerConfirmed: false, at: 0 })
  if (!current || current.ad || current.seeking || current.isUpcoming || !reads.agrees(nav, current.videoId)) return null
  if (field(raw, "localPlayback") !== true || field(raw, "playerState") !== (current.playing ? 1 : 2)) return null
  return { current, raw }
}

/** A temporary list in a hidden panel can belong to a previous player. Require agreement with the playing row. */
export function playingQueueView(reads: PageReads, candidates: unknown, reread?: () => unknown): QueueView | null {
  const snapshot = readLocalPlayer(reads)
  if (!snapshot || !Array.isArray(candidates)) return null
  const { current, raw } = snapshot
  const panels = candidates.filter(data => field(data, "playlistId") !== undefined)
  const panel = parseQueuePanel(panels)
  if (!panel || panel.current === undefined || panels.some(data => field(data, "playlistId") !== panel.listId)) return null
  for (const other of panels.slice(1)) {
    if (other === panels[0]) continue
    const copy = parseQueuePanel([other])
    if (
      !copy ||
      copy.current !== panel.current ||
      copy.entries.length !== panel.entries.length ||
      copy.entries.some((entry, index) => entry.videoId !== panel.entries[index]?.videoId || entry.setVideoId !== panel.entries[index]?.setVideoId)
    )
      return null
  }
  const location = reads.page.read("location")
  const list = new URLSearchParams(String(field(location, "search"))).get("list")
  if (list !== null && list !== panel.listId) return null
  const data = panels[0]
  const contents = field(data, "contents")
  const at = field(data, "currentIndex")
  if (!Array.isArray(contents) || typeof at !== "number" || field(contents[at], "playlistPanelVideoRenderer", "videoId") !== current.videoId) return null
  if (contents.some((item, index) => index !== at && field(item, "playlistPanelVideoRenderer", "selected") === true)) return null
  const total = field(data, "totalVideos")
  const complete = total === panel.entries.length && contents.every(item => field(item, "playlistPanelVideoRenderer") !== undefined) && !field(data, "continuations") && !field(data, "isInfinite")
  const checkpoint =
    reread && complete
      ? readQueueCopy(
          {
            panel: () => {
              const rows = reread()
              return JSON.stringify(parseQueuePanel(rows)) === JSON.stringify(panel) ? rows : undefined
            },
            player: () => {
              const next = readLocalPlayer(reads)?.current
              if (!next || next.videoId !== current.videoId || next.playing !== current.playing) return
              return { videoId: next.videoId, seconds: next.pos }
            }
          },
          panel.listId
        )
      : undefined
  const title = field(raw, "response", "videoDetails", "title")
  return {
    listId: panel.listId,
    entries: panel.entries,
    current: panel.current,
    complete,
    videoId: current.videoId,
    playing: current.playing,
    ...(reread ? { checkpoint: checkpoint ?? null } : {}),
    title: !reread && typeof title === "string" ? title.slice(0, 256) : ""
  }
}

/** The signed-out identifier stays on the page. Only its digest crosses the page boundary. */
export function queueIdentity(reads: PageReads) {
  let visitor: string | undefined
  function valid() {
    const signedIn = reads.page.config("LOGGED_IN")
    const id = reads.page.config("DATASYNC_ID")
    return reads.account?.signedIn ? signedIn === true && id === reads.account.datasyncId : reads.account?.signedIn === false && signedIn === false && visitor !== undefined && visitor === id
  }
  return {
    valid,
    async session() {
      if (!reads.account || reads.account.signedIn) return null
      const id = reads.page.config("DATASYNC_ID")
      if (typeof id !== "string" || !/^V[^|]+\|\|$/.test(id)) return null
      visitor ??= id
      const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(id))
      return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("")
    }
  }
}
