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
}
export type QueueRisk = "now" | "duplicate" | "partial"
export function queueRisk(queue: QueueView, video: VideoId): QueueRisk | null {
  if (queue.videoId === video) return "now"
  if (queue.entries.some(entry => entry.videoId === video)) return "duplicate"
  return queue.complete ? null : "partial"
}
export type QueueEdit =
  | { kind: "append"; listId: QueueListId; playing: boolean; videoId: VideoId; allow: QueueRisk | null }
  | { kind: "undo"; listId: QueueListId; videoId: VideoId; setVideoId: SetVideoId }
export type QueueOperation = { kind: "inspect" } | QueueEdit
export type QueueReceipt =
  | { kind: "view"; queue: QueueView | null; session: string | null }
  | { kind: "added"; setVideoId: SetVideoId; undo: boolean }
  | { kind: "removed" }
  | { kind: "confirm"; risk: QueueRisk }

export const isRisk = (v: unknown): v is QueueRisk => v === "now" || v === "duplicate" || v === "partial"
const bool = (v: unknown) => typeof v === "boolean"
const listId = (v: unknown) => isQueueListId(v) && v.startsWith("TLPQ") && v.length > 4
export function isQueueOperation(v: unknown): v is QueueOperation {
  return (
    objectShape(v, { kind: k => k === "inspect" }) ||
    objectShape(v, { kind: k => k === "append", listId, videoId: isVideoId, playing: bool, allow: r => r === null || isRisk(r) }) ||
    objectShape(v, { kind: k => k === "undo", listId, videoId: isVideoId, setVideoId: isSetVideoId })
  )
}
function isQueueView(v: unknown): v is QueueView {
  if (
    !objectShape(v, {
      listId,
      videoId: isVideoId,
      playing: bool,
      complete: bool,
      title: t => typeof t === "string" && t.length <= 256,
      current: id => id === null || isSetVideoId(id),
      entries: items => Array.isArray(items) && items.length <= 1000 && items.every(e => objectShape(e, { videoId: isVideoId, setVideoId: isSetVideoId }))
    })
  )
    return false
  const queue = v as QueueView
  return (
    new Set(queue.entries.map(e => e.setVideoId)).size === queue.entries.length && (queue.current === null || queue.entries.some(e => e.setVideoId === queue.current && e.videoId === queue.videoId))
  )
}
export function isQueueReceipt(v: unknown): v is QueueReceipt {
  return (
    objectShape(v, { kind: k => k === "view", queue: q => q === null || isQueueView(q), session: s => s === null || (typeof s === "string" && /^[a-f0-9]{64}$/.test(s)) }) ||
    objectShape(v, { kind: k => k === "added", setVideoId: isSetVideoId, undo: bool }) ||
    objectShape(v, { kind: k => k === "removed" }) ||
    objectShape(v, { kind: k => k === "confirm", risk: isRisk })
  )
}
