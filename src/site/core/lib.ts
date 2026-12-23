import { includesWwwJobs } from "../../shared/contracts/jobs"
import { queueGuards } from "../../shared/contracts/queue-routing"

// The kit and registered features link to the current document's core via `$core`.
export { pageGlobal, coreFor } from "../global"
export { siteFeedbackText } from "../../shared/copy"
export { errorPath, closePath, outlineErrorPath } from "./notice/skin"
export { Scope } from "./scope"
export { createNoticeLayer } from "./notice/host"
export { createRpc, createRpcCaller } from "../../shared/rpc/rpc"
export const queue = includesWwwJobs ? queueGuards : undefined
