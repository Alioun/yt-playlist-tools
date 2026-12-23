import type { BuildId } from "../../shared/contracts"
import { queueReplies, type QueueTargets } from "../../shared/contracts/queue-routing"
import { createRpcCaller } from "../../shared/rpc/rpc"
import type { NativeBrowser } from "./browser"
import { tabTarget, timerDeadline } from "./runtime"
import type { SenderOriginPorts } from "./sender-origin"

type QueueBrowser = Pick<NativeBrowser, "tabs"> & Pick<SenderOriginPorts, "windows">

export async function queueTab(native: QueueBrowser, id: number) {
  const tab = await native.tabs.get(id)
  const window = await native.windows.get(tab.windowId)
  return tab.id === id && window.id === tab.windowId && window.incognito === tab.incognito ? tab : null
}

export function queueCaller(native: QueueBrowser, id: number, build: BuildId) {
  return createRpcCaller<QueueTargets>(tabTarget(native.tabs, id), { build, contract: queueReplies, deadline: timerDeadline })
}

/** Compare tabs in memory. Only an opted-in local queue save may retain a container reference. */
export function queueContainer(tab: object) {
  const id = "cookieStoreId" in tab ? tab.cookieStoreId : undefined
  return typeof id === "string" && id ? id : undefined
}
