import { isBuildId } from "../../shared/contracts/vocabulary"
import { siteBundles } from "../../shared/features/registration"
import { pageJobsPresenceEvent, pagePresenceEvent } from "../../shared/rpc/page-channel"
import type { ProbePort } from "../registrar/ports"

type Injection<Args extends unknown[], Result> = {
  readonly target: { readonly tabId: number; readonly frameIds: number[] } | { readonly tabId: number; readonly documentIds: string[] }
  readonly world: "ISOLATED" | "MAIN"
  readonly func: (...args: Args) => Result
  readonly args?: Args
}
export type ProbeBrowser = {
  readonly scripting: {
    executeScript<Args extends unknown[], Result>(injection: Injection<Args, Result>): Promise<readonly { readonly frameId: number; readonly documentId?: string; readonly result?: unknown }[]>
  }
}

// Our isolated world records bundle names as keys; only the builds need parsing.
function isolatedInventory(): { documentId: string; loaded: [string, unknown][] } {
  const scope = globalThis as { __pp?: { loaded?: unknown; documentId?: string; recovery?: boolean; core?: { disposed?: boolean } } }
  scope.__pp ??= {}
  scope.__pp.documentId ??= crypto.randomUUID()
  const state = scope.__pp
  if (state.loaded !== undefined && !(state.loaded instanceof Map)) throw Error("Invalid inventory")
  if (state.loaded === undefined || state.core?.disposed === true) state.recovery = true
  return { documentId: scope.__pp.documentId, loaded: state.core?.disposed === true || !state.loaded ? [] : [...state.loaded] }
}
function recoverCore(build: string, site: string, until: number, expected: string | null): Promise<boolean> | false {
  const { core, documentId } =
    (globalThis as unknown as { __pp?: { documentId?: string; core?: { build: string; site: string; disposed: boolean; recover?(until: number): Promise<boolean> } } }).__pp ?? {}
  if (expected !== null && documentId !== expected) return false
  if (Date.now() >= until || !core || core.disposed || core.site !== site || core.build !== build || document.hidden) return false
  return core.recover?.(until) ?? false
}
function mainWorldPresent(events: string[], build: string): boolean[] {
  return events.map(event => !document.dispatchEvent(new CustomEvent(event, { detail: build, cancelable: true })))
}

// Pages record each file by its bundle name ("core-www"); the Registrar registers and injects them by file ("core-www.js").
const fileOf = (name: string) => `${name}.js`

/**
 * Reads which of our files run in a tab's top document, at which build (06 ARC-MAN-13). The isolated world
 * answers from `__pp.loaded`; the page half answers the cancelable presence event for its build, and the jobs
 * presence event once it has taken that build's jobs file (G42).
 */
export function nativeRegistrarProbe(browser: ProbeBrowser): ProbePort {
  return {
    async recover({ tabId, build, site, documentId, nativeDocument, until }) {
      const [answer] = await browser.scripting.executeScript({
        target: nativeDocument ? { tabId, documentIds: [documentId] } : { tabId, frameIds: [0] },
        world: "ISOLATED",
        func: recoverCore,
        args: [build, site, until, nativeDocument ? null : documentId]
      })
      return answer?.frameId === 0 && answer.result === true && (answer.documentId === undefined || answer.documentId === documentId)
    },
    async inspect({ tabId, site, build }) {
      try {
        const [isolated] = await browser.scripting.executeScript({ target: { tabId, frameIds: [0] }, world: "ISOLATED", func: isolatedInventory })
        const [main] = await browser.scripting.executeScript({ target: { tabId, frameIds: [0] }, world: "MAIN", func: mainWorldPresent, args: [[pagePresenceEvent, pageJobsPresenceEvent], build] })
        const inventory: unknown = isolated?.result
        if (
          isolated?.frameId !== 0 ||
          main?.frameId !== 0 ||
          (isolated.documentId !== main.documentId && main.documentId !== undefined) ||
          inventory === null ||
          typeof inventory !== "object" ||
          !Array.isArray(main.result) ||
          main.result.length !== 2 ||
          !main.result.every(value => typeof value === "boolean")
        )
          return { kind: "unavailable", reason: "not-observed" }
        const { documentId, loaded } = inventory as ReturnType<typeof isolatedInventory>
        if (!documentId || !Array.isArray(loaded) || !loaded.every(entry => Array.isArray(entry) && typeof entry[0] === "string" && isBuildId(entry[1])))
          return { kind: "unavailable", reason: "not-observed" }
        const nativeDocument = "documentId" in isolated && typeof isolated.documentId === "string" ? isolated.documentId : documentId
        const files = loaded.flatMap(([file, fileBuild]) => (isBuildId(fileBuild) ? [{ file: fileOf(file), build: fileBuild }] : []))
        const [page, jobs] = Array.isArray(main.result) ? main.result : []
        if (page === true) files.push({ file: fileOf(siteBundles[site].page), build })
        if (jobs === true) files.push({ file: fileOf(siteBundles[site].jobs), build })
        return { kind: "observed", documentId: nativeDocument, ...(isolated.documentId ? { nativeDocument: true, isolatedDocumentId: documentId } : {}), loaded: files }
      } catch {
        return { kind: "unavailable", reason: "inaccessible" }
      }
    }
  }
}
