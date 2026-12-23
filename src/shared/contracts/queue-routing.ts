import { isAccountKey, isVideoId, type AccountKey, type VideoId } from "../model/validation"
import type { RpcContract } from "../rpc/rpc"
import { objectShape } from "./object-shape"
import { isQueueOperation, isQueueReceipt, isRisk, type QueueEdit, type QueueReceipt, type QueueRisk } from "./playing-queue"

export type PlayerChoice = { title: string; playing: boolean; windowId: number; tab: number }
export type QueueResult =
  | { kind: "accounts"; accounts: (AccountKey | null)[] }
  | { kind: "choose"; choices: PlayerChoice[]; silent: boolean }
  | { kind: "confirm"; risk: QueueRisk }
  | { kind: "added"; undo: boolean }
  | { kind: "uncertain"; present: boolean }
  | { kind: "none" | "silent" | "changed" | "refused" | "removed" | "undo-failed" }
export type QueueAction = "start" | "scan" | "again" | "check" | "undo" | "cancel" | number
export type QueueRequest = { token: string; videoId: VideoId; action: QueueAction }
export type QueueProbe = { grant?: string; ref?: string; document: string; acct: AccountKey | null; view: Extract<QueueReceipt, { kind: "view" }> }
export type QueueReply = Exclude<QueueReceipt, { kind: "view" }> | { kind: "changed" | "refused" | "uncertain" }
export type QueueActivity = { document: string; grant: string; kind: "view" | "position" | "edit" | "exit" }
export type QueueRequests = { "tab.queueActivity": { payload: QueueActivity; result: boolean }; "tab.playingQueue": { payload: QueueRequest; result: QueueResult } }
export type QueueTargets = {
  "bg.queueProbe": { payload: { source: string | null; checkpoint?: true }; result: QueueProbe | null }
  "bg.queueEdit": { payload: { document: string; edit: QueueEdit; retry: boolean }; result: QueueReply }
}

const token = (v: unknown) => typeof v === "string" && v.length > 0 && v.length <= 64
const index = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0
const bool = (v: unknown) => typeof v === "boolean"
const oneOf =
  (...values: string[]) =>
  (v: unknown) =>
    typeof v === "string" && values.includes(v)
export const queueGuards = { objectShape, isAccountKey, isVideoId, isRisk, isQueueOperation, isQueueReceipt }
export function queueRequestContract({ objectShape, isAccountKey, isVideoId, isRisk }: Pick<typeof queueGuards, "objectShape" | "isAccountKey" | "isVideoId" | "isRisk">): RpcContract<QueueRequests> {
  return {
    "tab.queueActivity": {
      payload: (v): v is QueueActivity => objectShape(v, { document: token, grant: token, kind: oneOf("view", "edit", "position", "exit") }),
      result: (v): v is boolean => typeof v === "boolean",
      timeoutMs: 6000
    },
    "tab.playingQueue": {
      payload: (v): v is QueueRequest => objectShape(v, { token, videoId: isVideoId, action: a => index(a) || oneOf("start", "scan", "again", "check", "undo", "cancel")(a) }),
      result: (v): v is QueueResult =>
        objectShape(v, { kind: oneOf("none", "silent", "changed", "refused", "removed", "undo-failed") }) ||
        objectShape(v, { kind: oneOf("accounts"), accounts: a => Array.isArray(a) && a.every(x => x === null || isAccountKey(x)) }) ||
        objectShape(v, {
          kind: oneOf("choose"),
          silent: bool,
          choices: c => Array.isArray(c) && c.every(x => objectShape(x, { title: t => typeof t === "string" && t.length <= 256, playing: bool, windowId: index, tab: index }))
        }) ||
        objectShape(v, { kind: oneOf("confirm"), risk: isRisk }) ||
        objectShape(v, { kind: oneOf("added"), undo: bool }) ||
        objectShape(v, { kind: oneOf("uncertain"), present: bool }),
      timeoutMs: 30_000
    }
  }
}
export function queueTargetContract({ objectShape, isAccountKey, isQueueOperation, isQueueReceipt }: typeof queueGuards): RpcContract<QueueTargets> {
  return {
    "bg.queueProbe": {
      payload: (v): v is QueueTargets["bg.queueProbe"]["payload"] => objectShape(v, { source: s => s === null || token(s) }, { checkpoint: v => v === true }),
      result: (v): v is QueueProbe | null =>
        v === null ||
        objectShape(
          v,
          {
            document: token,
            acct: a => a === null || isAccountKey(a),
            view: q => isQueueReceipt(q) && q.kind === "view"
          },
          { ref: token, grant: token }
        ),
      timeoutMs: 3_000
    },
    "bg.queueEdit": {
      payload: (v): v is QueueTargets["bg.queueEdit"]["payload"] => objectShape(v, { document: token, retry: bool, edit: e => isQueueOperation(e) && e.kind !== "inspect" }),
      result: (v): v is QueueReply => (isQueueReceipt(v) && v.kind !== "view") || objectShape(v, { kind: oneOf("changed", "refused", "uncertain") }),
      timeoutMs: 12_000
    }
  }
}
export const queueRequests = /* @__PURE__ */ queueRequestContract({ objectShape, isAccountKey, isVideoId, isRisk })
export const queueTargets = /* @__PURE__ */ queueTargetContract(queueGuards)

export type QueuePopup = { token: string; result: QueueResult }
export type QueuePopupRequest = { windowId?: number; answer?: { token: string; action: Exclude<QueueAction, "start"> } }
export type QueuePopupMessages = { "ui.playingQueue": { payload: QueuePopupRequest; result: QueuePopup | null } }
export const queuePopup: RpcContract<QueuePopupMessages> = {
  "ui.playingQueue": {
    payload: (v): v is QueuePopupRequest =>
      objectShape(v, {}, { windowId: index, answer: a => objectShape(a, { token, action: x => index(x) || oneOf("scan", "again", "check", "undo", "cancel")(x) }) }),
    result: (v): v is QueuePopup | null => v === null || objectShape(v, { token, result: queueRequests["tab.playingQueue"].result }),
    timeoutMs: 30_000
  }
}
