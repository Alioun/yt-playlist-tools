import { isQueueCopy, type QueueCopy } from "./queue-copy"
import { objectShape } from "./object-shape"
import type { RpcContract } from "../rpc/rpc"

export type RecoveryRequest = { windowId?: number } & (
  | { action: "read" }
  | { action: "save"; ref: string }
  | { action: "enable" | "signed-out"; value: boolean }
  | { action: "forget" | "check" | "check-older"; ref: string; revision: number }
)
export type RecoveryRow = { ref: string; revision: number; saved: number; copy: QueueCopy | null; stale: boolean }
export type RecoveryView = {
  enabled: boolean
  signedOut: boolean
  saveRef: string | null
  verified: boolean
  rows: RecoveryRow[]
  status: "ready" | "saved" | "partial" | "unsupported" | "restored" | "unavailable" | "waiting"
}
export type RecoveryMessages = { "ui.queueRecovery": { payload: RecoveryRequest; result: RecoveryView | null } }
const bool = (v: unknown) => typeof v === "boolean"
const index = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0
const ref = (v: unknown) => typeof v === "string" && v.length === 36
const row = (v: unknown) => objectShape(v, { ref, revision: index, saved: index, copy: value => value === null || isQueueCopy(value), stale: bool })
const windowId = { windowId: index }
export const recoveryContract: RpcContract<RecoveryMessages> = {
  "ui.queueRecovery": {
    payload: (v): v is RecoveryRequest =>
      objectShape(v, { action: a => a === "read" }, windowId) ||
      objectShape(v, { action: a => a === "save", ref }, windowId) ||
      objectShape(v, { action: a => a === "enable" || a === "signed-out", value: bool }, windowId) ||
      objectShape(v, { action: a => a === "forget" || a === "check" || a === "check-older", ref, revision: index }, windowId),
    result: (v): v is RecoveryView | null =>
      v === null ||
      objectShape(v, {
        enabled: bool,
        signedOut: bool,
        saveRef: v => v === null || ref(v),
        verified: bool,
        rows: r => Array.isArray(r) && r.every(row),
        status: s => typeof s === "string" && ["ready", "saved", "partial", "unsupported", "restored", "unavailable", "waiting"].includes(s)
      }),
    timeoutMs: 12000
  }
}
