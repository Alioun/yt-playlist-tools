import { isQueueCopy, type QueueCopy } from "./queue-copy"
import { isVideoId, type VideoId } from "../model/validation"
import { isQueueListId, isSetVideoId, type QueueListId, type SetVideoId } from "./identifiers"
import { objectShape } from "./object-shape"

export type QueueView = {
  listId: QueueListId
  playing: boolean
  title: string
  videoId: VideoId
  current: SetVideoId | null
  entries: { videoId: VideoId; setVideoId: SetVideoId }[]
  complete: boolean
  checkpoint?: QueueCopy | null
}
export type QueueRisk = "now" | "duplicate" | "partial"
export function queueRisk(queue: QueueView, video: VideoId): QueueRisk | null {
  if (queue.videoId === video) return "now"
  if (queue.entries.some(entry => entry.videoId === video)) return "duplicate"
  return queue.complete ? null : "partial"
}
export type Standalone = { player: string; videoId: VideoId; title: string; playing: true; listId: null }
export type QueueEdit =
  | { kind: "create"; player: string; current: VideoId; videoId: VideoId; allow: "now" | null }
  | { kind: "append"; listId: QueueListId; playing: boolean; videoId: VideoId; allow: QueueRisk | null }
  | { kind: "undo"; listId: QueueListId; videoId: VideoId; setVideoId: SetVideoId }
export type QueueOperation = { kind: "inspect"; checkpoint?: true } | QueueEdit
export type QueueEnding = { kind: "finished" | "cleared"; listId: QueueListId }
export type QueueReceipt =
  | { kind: "view"; queue: QueueView | null; session: string | null; ending?: QueueEnding; standalone?: Standalone }
  | { kind: "observed"; listId: QueueListId }
  | { kind: "added"; setVideoId: SetVideoId; undo: boolean }
  | { kind: "removed" }
  | { kind: "confirm"; risk: QueueRisk }

export const isRisk = (v: unknown): v is QueueRisk => v === "now" || v === "duplicate" || v === "partial"
const bool = (v: unknown) => typeof v === "boolean"
const listId = (v: unknown) => isQueueListId(v) && v.startsWith("TLPQ") && v.length > 4
const player = (v: unknown) => typeof v === "string" && v.length > 0 && v.length <= 64
export function isQueueOperation(v: unknown): v is QueueOperation {
  return (
    objectShape(v, { kind: k => k === "inspect" }, { checkpoint: v => v === true }) ||
    objectShape(v, { kind: k => k === "create", player, current: isVideoId, videoId: isVideoId, allow: r => r === null || r === "now" }) ||
    objectShape(v, { kind: k => k === "append", listId, videoId: isVideoId, playing: bool, allow: r => r === null || isRisk(r) }) ||
    objectShape(v, { kind: k => k === "undo", listId, videoId: isVideoId, setVideoId: isSetVideoId })
  )
}
function isQueueView(v: unknown): v is QueueView {
  if (
    !objectShape(
      v,
      {
        listId,
        videoId: isVideoId,
        playing: bool,
        complete: bool,
        title: t => typeof t === "string" && t.length <= 256,
        current: id => id === null || isSetVideoId(id),
        entries: items => Array.isArray(items) && items.length <= 1000 && items.every(e => objectShape(e, { videoId: isVideoId, setVideoId: isSetVideoId }))
      },
      { checkpoint: v => v === null || isQueueCopy(v) }
    )
  )
    return false
  const queue = v as QueueView
  const checkpoint = queue.checkpoint
  if (checkpoint) {
    const { order, current } = checkpoint
    if (!queue.complete || order.length !== queue.entries.length || order.some((id, i) => queue.entries[i]?.videoId !== id)) return false
    if (!current || ("index" in current ? queue.entries[current.index]?.setVideoId !== queue.current : queue.current !== null || current.outside !== queue.videoId)) return false
  }
  return (
    new Set(queue.entries.map(e => e.setVideoId)).size === queue.entries.length && (queue.current === null || queue.entries.some(e => e.setVideoId === queue.current && e.videoId === queue.videoId))
  )
}
export function isQueueReceipt(v: unknown): v is QueueReceipt {
  return (
    (objectShape(
      v,
      { kind: k => k === "view", queue: q => q === null || isQueueView(q), session: s => s === null || (typeof s === "string" && /^[a-f0-9]{64}$/.test(s)) },
      {
        ending: e => objectShape(e, { kind: k => k === "finished" || k === "cleared", listId }),
        standalone: s => objectShape(s, { player, videoId: isVideoId, title: t => typeof t === "string" && t.length <= 256, playing: p => p === true, listId: id => id === null })
      }
    ) &&
      (!v.ending || (v.queue === null && !v.standalone)) &&
      (!v.standalone || (v.queue === null && v.session !== null))) ||
    objectShape(v, { kind: k => k === "observed", listId }) ||
    objectShape(v, { kind: k => k === "added", setVideoId: isSetVideoId, undo: bool }) ||
    objectShape(v, { kind: k => k === "removed" }) ||
    objectShape(v, { kind: k => k === "confirm", risk: isRisk })
  )
}
