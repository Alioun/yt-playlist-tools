import { isAccountKey, isVideoId, type AccountKey, type VideoId } from "../model/validation"
import type { RpcContract, RpcReplies } from "../rpc/rpc"
import { bool, natural as index, oneOf, objectShape } from "./object-shape"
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
export type QueueProbe = { grant?: string; document: string; acct: AccountKey | null; view: Extract<QueueReceipt, { kind: "view" }>; ticket?: string }
export type QueueReply = Exclude<QueueReceipt, { kind: "view" }> | { kind: "changed" | "refused" | "uncertain" }
export type QueueActivity = { document: string; grant: string; kind: "view" | "position" | "edit" | "exit" }
export type QueueRequests = { "tab.queueActivity": { payload: QueueActivity; result: boolean }; "tab.playingQueue": { payload: QueueRequest; result: QueueResult } }
export type QueueTargets = {
  "bg.queueProbe": { payload: { source: string | null; checkpoint?: true; prepare?: true }; result: QueueProbe | null }
  "bg.queueSeek": { payload: { ticket: string; seconds: number | null }; result: boolean }
  "bg.queueEdit": { payload: { document: string; edit: QueueEdit; retry: boolean }; result: QueueReply }
}

const token = (v: unknown) => typeof v === "string" && v.length > 0 && v.length <= 64
export const queueGuards = { objectShape, isAccountKey, isRisk, isQueueOperation, isQueueReceipt }
export function requestReplies({ objectShape, isAccountKey, isRisk }: Pick<typeof queueGuards, "objectShape" | "isAccountKey" | "isRisk">): RpcReplies<QueueRequests> {
  return {
    "tab.queueActivity": { result: bool, timeoutMs: 6000 },
    "tab.playingQueue": {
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
function targetReplies({ objectShape, isAccountKey, isQueueReceipt }: Pick<typeof queueGuards, "objectShape" | "isAccountKey" | "isQueueReceipt">): RpcReplies<QueueTargets> {
  return {
    "bg.queueProbe": {
      result: (v): v is QueueProbe | null =>
        v === null ||
        objectShape(
          v,
          {
            document: token,
            acct: a => a === null || isAccountKey(a),
            view: q => isQueueReceipt(q) && q.kind === "view"
          },
          { grant: token, ticket: token }
        ),
      timeoutMs: 3_000
    },
    "bg.queueSeek": {
      result: bool,
      timeoutMs: 6000
    },
    "bg.queueEdit": {
      result: (v): v is QueueReply => (isQueueReceipt(v) && v.kind !== "view") || objectShape(v, { kind: oneOf("changed", "refused", "uncertain") }),
      timeoutMs: 12_000
    }
  }
}
export function queueTargetContract(guards: typeof queueGuards): RpcContract<QueueTargets> {
  const { objectShape, isQueueOperation } = guards
  const replies = targetReplies(guards)
  return {
    "bg.queueProbe": {
      ...replies["bg.queueProbe"],
      payload: (v): v is QueueTargets["bg.queueProbe"]["payload"] => objectShape(v, { source: s => s === null || token(s) }, { checkpoint: v => v === true, prepare: v => v === true })
    },
    "bg.queueSeek": {
      ...replies["bg.queueSeek"],
      payload: (v): v is QueueTargets["bg.queueSeek"]["payload"] => objectShape(v, { ticket: token, seconds: s => s === null || (typeof s === "number" && Number.isFinite(s) && s > 0) })
    },
    "bg.queueEdit": {
      ...replies["bg.queueEdit"],
      payload: (v): v is QueueTargets["bg.queueEdit"]["payload"] => objectShape(v, { document: token, retry: bool, edit: e => isQueueOperation(e) && e.kind !== "inspect" })
    }
  }
}
export const queueReplies = /* @__PURE__ */ targetReplies({ objectShape, isAccountKey, isQueueReceipt })
function requestContract(): RpcContract<QueueRequests> {
  const replies = /* @__PURE__ */ requestReplies({ objectShape, isAccountKey, isRisk })
  return {
    "tab.queueActivity": {
      ...replies["tab.queueActivity"],
      payload: (v): v is QueueActivity => objectShape(v, { document: token, grant: token, kind: oneOf("view", "edit", "position", "exit") })
    },
    "tab.playingQueue": {
      ...replies["tab.playingQueue"],
      payload: (v): v is QueueRequest => objectShape(v, { token, videoId: isVideoId, action: a => index(a) || oneOf("start", "scan", "again", "check", "undo", "cancel")(a) })
    }
  }
}
export const queueRequests = /* @__PURE__ */ requestContract()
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
