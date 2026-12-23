import type { QueueEnding, QueueView, Standalone } from "../../shared/contracts/playing-queue"
import type { PageReads } from "../read-gateway"
import { field, parsePlayer } from "../read-parsers"
import { countsDisplayRow, readQueueCopy } from "../parsers/queue-copy"
import { parseQueuePanel } from "../parsers/www-queue"

function readLocalPlayer(reads: PageReads, ended = false) {
  const { nav, raw, player } = reads.current("playingQueue")
  if (player !== "watch" || nav?.navigation.kind !== "watch" || field(raw, "presentingPlayerType") !== 1) return null
  const current = parsePlayer({ raw, player, navigation: nav, miniplayerConfirmed: false, at: 0 })
  if (!current || current.ad || current.seeking || current.isUpcoming || !reads.agrees(nav, current.videoId)) return null
  if (ended) {
    if (current.playing || current.isLive || field(raw, "localEnded") !== true || field(raw, "playerState") !== 0) return null
  } else if (field(raw, "localPlayback") !== true || field(raw, "playerState") !== (current.playing ? 1 : 2)) return null
  return { current, raw }
}

export function standaloneWatch(reads: PageReads, candidates: unknown, player: string | undefined): Standalone | undefined {
  // The last read is the playlist manager. Only null means no playlist. The unused panels hold empty objects.
  if (!player || reads.account?.signedIn !== false || !Array.isArray(candidates) || candidates.at(-1) !== null) return
  if (candidates.some(data => data != null && (typeof data !== "object" || Array.isArray(data) || Object.keys(data).length !== 0))) return
  const location = reads.page.read("location")
  const params = new URLSearchParams(String(field(location, "search")))
  if (field(location, "pathname") !== "/watch" || params.has("list") || params.has("index") || params.getAll("v").length !== 1) return
  const snapshot = readLocalPlayer(reads)
  if (!snapshot) return
  const { current, raw } = snapshot
  if (!current.playing || current.content !== "video" || current.isLive || current.isLiveContent || current.isPostLiveDvr || !current.len || current.pos <= 0 || current.pos >= current.len) return
  const title = field(raw, "response", "videoDetails", "title")
  return { player, listId: null, playing: true, videoId: current.videoId, title: typeof title === "string" ? title.slice(0, 256) : "" }
}

/** A temporary list in a hidden panel can belong to a previous player. Require agreement with the playing row. */
export function playingQueueView(reads: PageReads, candidates: unknown, reread?: () => unknown, ended = false): QueueView | null {
  const snapshot = readLocalPlayer(reads, ended)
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
  const display = panel.current === null && countsDisplayRow(data, panel.entries.length)
  if (contents.some((item, index) => index !== at && !(display && index === 1) && field(item, "playlistPanelVideoRenderer", "selected") === true)) return null
  const total = field(data, "totalVideos")
  const complete =
    (display || total === panel.entries.length) && contents.every(item => field(item, "playlistPanelVideoRenderer") !== undefined) && !field(data, "continuations") && !field(data, "isInfinite")
  const checkpoint =
    reread && complete
      ? readQueueCopy(
          {
            panel: () => {
              const rows = reread()
              return JSON.stringify(parseQueuePanel(rows)) === JSON.stringify(panel) ? rows : undefined
            },
            player: () => {
              const next = readLocalPlayer(reads, ended)?.current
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

function emptyQueue(candidates: unknown) {
  if (!Array.isArray(candidates)) return
  const panels = candidates.filter(data => field(data, "playlistId") !== undefined)
  const panel = parseQueuePanel(panels)
  if (!panel || panel.entries.length || panel.listId.length <= 4) return
  for (const data of panels) {
    const rows = field(data, "contents")
    if (field(data, "playlistId") !== panel.listId || !Array.isArray(rows) || rows.length || field(data, "totalVideos") !== 0 || field(data, "continuations") || field(data, "isInfinite")) return
  }
  return panel.listId
}

export function queueEnding(reads: PageReads, candidates: unknown, reread: () => unknown): QueueEnding | undefined {
  const cleared = emptyQueue(candidates)
  if (cleared) {
    const list = new URLSearchParams(String(field(reads.page.read("location"), "search"))).get("list")
    if ((list === null || list === cleared) && emptyQueue(reread()) === cleared) return { kind: "cleared", listId: cleared }
    return
  }
  const queue = playingQueueView(reads, candidates, reread, true)
  const current = queue?.checkpoint?.current
  if (!queue || !current || !("index" in current) || current.index !== queue.entries.length - 1) return
  if (!Array.isArray(candidates) || candidates.some(p => field(p, "isLooping") || field(p, "isShuffled"))) return
  return { kind: "finished", listId: queue.listId }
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
