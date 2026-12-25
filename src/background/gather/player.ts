import { MONITOR_NO_EFFECTS } from "../monitor/thresholds"
import type { TabContext } from "../tabs/ports"

type History = { confirmed: number; misses: Map<number, number> }
const windowKey = ({ tab }: TabContext) => `${tab.incognito}:window:${tab.windowId}`
const key = (context: TabContext) => (context.info.acct === null ? windowKey(context) : `${context.tab.incognito}:account:${context.info.acct}`)

export function createPlayerHistory() {
  const histories = new Map<string, History>()
  return {
    seen(context: TabContext) {
      if (context.info.acct !== null) histories.delete(windowKey(context))
    },
    record(context: TabContext, order: number, confirmed: boolean) {
      const id = key(context)
      const history = histories.get(id) ?? { confirmed: 0, misses: new Map<number, number>() }
      if (order <= history.confirmed) return
      if (confirmed) {
        history.confirmed = order
        for (const [tabId, attempt] of history.misses) if (attempt < order) history.misses.delete(tabId)
      } else {
        history.misses.set(context.tab.tabId, order)
        if (history.misses.size > MONITOR_NO_EFFECTS) {
          const oldest = Math.min(...history.misses.values())
          for (const [tabId, attempt] of history.misses) if (attempt === oldest) history.misses.delete(tabId)
        }
      }
      histories.set(id, history)
    },
    status(context: TabContext): "usable" | "no-effect" {
      return (histories.get(key(context))?.misses.size ?? 0) >= MONITOR_NO_EFFECTS ? "no-effect" : "usable"
    }
  }
}
