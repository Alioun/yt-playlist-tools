import { type QueueCopy, isQueueCopy } from "../../shared/contracts/queue-copy"
import { isVideoId } from "../../shared/model/validation"
import { field } from "../read-parsers"
import { parseQueuePanel } from "./www-queue"

export type QueueSource = {
  panel(): unknown
  /** null is an assembled, unplayed queue. An uncertain, seeking, casting or ad player returns undefined. */
  player(): { videoId: string; seconds: number } | null | undefined
}

function outsideVideo(row: unknown) {
  const display = field(row, "playlistPanelVideoRenderer")
  const id = field(display, "videoId")
  if (isVideoId(id) && field(display, "indexText") !== undefined && field(display, "playlistSetVideoId") === undefined && field(display, "navigationEndpoint") === undefined) return id
}

/** On a watch page YouTube can count the outside video and mark the first queued row selected. */
export function countsDisplayRow(data: unknown, entries: number) {
  const rows = field(data, "contents")
  if (!Array.isArray(rows) || rows.length !== entries + 1 || field(data, "currentIndex") !== 0 || field(data, "totalVideos") !== rows.length) return false
  return !!outsideVideo(rows[0]) && field(rows[0], "playlistPanelVideoRenderer", "selected") !== true && field(rows[1], "playlistPanelVideoRenderer", "selected") === true
}

function completePanel(candidates: unknown, listId: string) {
  if (!Array.isArray(candidates)) return
  let first
  for (const data of candidates) {
    if (field(data, "playlistId") === undefined) continue
    const panel = parseQueuePanel([data])
    const rows = field(data, "contents")
    if (
      !panel ||
      panel.listId !== listId ||
      !Array.isArray(rows) ||
      field(data, "continuations") ||
      field(data, "isInfinite") === true ||
      (field(data, "totalVideos") !== panel.entries.length && !countsDisplayRow(data, panel.entries.length)) ||
      !panel.entries.length
    )
      return
    const local = field(data, "localCurrentIndex")
    if (local !== undefined && local !== field(data, "currentIndex")) return
    const outside = outsideVideo(rows[0])
    if (rows.length !== panel.entries.length + (outside ? 1 : 0)) return
    const result = { entries: panel.entries, current: panel.current, outside }
    if (first && JSON.stringify(first) !== JSON.stringify(result)) return
    first = result
  }
  return first
}

export function readQueueCopy(source: QueueSource, listId: string): QueueCopy | undefined {
  const panel = completePanel(source.panel(), listId)
  if (!panel) return
  const player = source.player()
  if (player === undefined || JSON.stringify(panel) !== JSON.stringify(completePanel(source.panel(), listId))) return
  const order = panel.entries.map(entry => entry.videoId)
  if (player === null) return { order, current: null }
  const index = panel.entries.findIndex(entry => entry.setVideoId === panel.current)
  if ((panel.current === null ? panel.outside : order[index]) !== player.videoId) return
  const current = panel.current === null ? { outside: panel.outside, seconds: player.seconds } : { index, seconds: player.seconds }
  const copy = { order, current }
  return isQueueCopy(copy) ? copy : undefined
}
