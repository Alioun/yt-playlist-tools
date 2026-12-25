import type { PageMessages, RecoveryObservation, RecoveryResult, RecoveryStep } from "../../shared/contracts/ui-pages"
import type { UiRequester } from "../adapters/ui-requester"
import { RegistrarError, type Registrar } from "../registrar/ports"
import type { TabLookup } from "../tabs/ports"

export function popupRecovery(ports: {
  registrar: Pick<Registrar, "recover">
  consented(): boolean
  tab(id: number): Promise<TabLookup>
  reload(id: number): Promise<void>
  record?(observation: RecoveryObservation): void
}) {
  const reloads = new Map<string, { tabId: number; site: string }>()
  return async (ui: UiRequester, request: PageMessages["ui.recover"]["payload"]): Promise<RecoveryResult> => {
    const { activeTabId: tabId, windowId, incognito } = ui.requester
    const ready = { kind: "ready" } as const
    if (tabId === null || !ports.consented() || ui.ui.page !== "popup") return ready
    const approved = reloads.get(ui.principal)
    reloads.delete(ui.principal)
    const lookup = await ports.tab(tabId)
    if (
      lookup.kind !== "tab" ||
      lookup.tab.tabId !== tabId ||
      !lookup.tab.site ||
      !lookup.tab.active ||
      lookup.tab.windowId !== windowId ||
      lookup.tab.incognito !== incognito ||
      lookup.tab.frozen ||
      lookup.tab.discarded
    )
      return ready
    const { site } = lookup.tab
    if ("tabId" in request && (tabId !== request.tabId || site !== request.site)) return ready
    if (!ports.consented() || request.until <= Date.now()) return { kind: "unavailable", reason: "operation" }
    if (request.action === "reload") {
      if (approved?.tabId !== tabId || approved.site !== site) return { kind: "unavailable", reason: "operation" }
      await ports.reload(tabId)
      return ready
    }
    const record = (outcome: RecoveryObservation["outcome"]) => {
      if (!incognito && ports.consented()) ports.record?.({ site, outcome })
    }
    let step: RecoveryStep = "unknown"
    try {
      if (
        await ports.registrar.recover(tabId, site, Math.min(request.until, Date.now() + 2000), current => {
          step = current
        })
      ) {
        record("ready")
        return ready
      }
      step = "connection"
    } catch (error) {
      if (error instanceof RegistrarError) {
        const fact = error.fact
        if (fact.kind === "refused" && ["consent", "schema", "access", "disposed", "tab-unavailable", "document-changed"].includes(fact.reason)) return ready
        if (fact.kind === "registration" || (fact.kind === "port" && fact.operation === "list")) step = "registration"
        if (fact.kind === "injection" || fact.kind === "probe-unavailable" || (fact.kind === "refused" && fact.reason === "prerequisite-missing")) step = "files"
      }
    }
    if (!ports.consented()) return ready
    if (request.action === "retry" && (step === "connection" || step === "files")) {
      if (reloads.size >= 32) reloads.delete(reloads.keys().next().value!)
      reloads.set(ui.principal, { tabId, site })
    }
    record(step)
    return { kind: "unverified", site, tabId, step }
  }
}
