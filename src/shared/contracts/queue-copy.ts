import { isVideoId, type VideoId } from "../model/validation"
import { objectShape } from "./object-shape"

export type QueueCopy = {
  readonly order: readonly VideoId[]
  readonly current: { readonly index: number; readonly seconds: number } | { readonly outside: VideoId; readonly seconds: number } | null
}

const seconds = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0
export function isQueueCopy(value: unknown): value is QueueCopy {
  if (!objectShape(value, { order: v => Array.isArray(v) && v.length > 0 && v.every(isVideoId), current: () => true })) return false
  const { order, current } = value
  return (
    current === null ||
    objectShape(current, { outside: isVideoId, seconds }) ||
    objectShape(current, { index: v => typeof v === "number" && Number.isInteger(v) && v >= 0 && Array.isArray(order) && v < order.length, seconds })
  )
}

export function sameCopy(left: QueueCopy | null, right: QueueCopy | null, allowZero = false): boolean {
  if (!left || !right) return left === right
  const a = left.current,
    b = right.current
  return (
    left.order.length === right.order.length &&
    left.order.every((v, i) => v === right.order[i]) &&
    (a === null || b === null
      ? a === b
      : (a.seconds === b.seconds || (allowZero && a.seconds === 0)) && ("index" in a ? "index" in b && a.index === b.index : "outside" in b && a.outside === b.outside))
  )
}

export type QueueChange = { kind: "view" | "edit" | "position"; copy: QueueCopy | null }
