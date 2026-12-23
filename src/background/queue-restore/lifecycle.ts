import { objectShape } from "../../shared/contracts/object-shape"
import type { NativeBrowser } from "../adapters/browser"
import { isTabId } from "../tabs/records"

export type QueueSource = { tab: number; window: number; document: string }
export function isQueueSource(value: unknown): value is QueueSource {
  return objectShape(value, { tab: isTabId, window: isTabId, document: d => typeof d === "string" && d.length > 0 && d.length <= 64 })
}

// A document can leave for a navigation, a tab close, or a browser shutdown.
// Only a missing tab in a surviving normal window proves an individual close.
export async function tabClosures(native: NativeBrowser, exit?: Pick<QueueSource, "tab" | "document">) {
  const tabs = await native.tabs.query({}).catch(() => undefined)
  const complete = tabs?.every(t => isTabId(t.id))
  const present = new Set(tabs?.map(t => t.id))
  const windows = new Set(tabs?.filter(t => t.incognito === false).map(t => t.windowId))
  return (source: QueueSource) => {
    if (exit && (exit.tab !== source.tab || exit.document !== source.document)) return
    if (present.has(source.tab)) return
    if (!complete) return exit ? "uncertain" : undefined
    return windows.has(source.window) ? "tab-closed" : "uncertain"
  }
}
