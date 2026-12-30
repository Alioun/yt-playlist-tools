import type { CheckSite, RecordHalf } from "./record"
import { checkMusic, musicStart } from "./music"
import { finishCleanup, runSite } from "./run"
import type { Deps, Journal, Outcome } from "./run"
import { origins, withTab } from "./tab"
import type { TabBrowser } from "./tab"
import { checkWww, wwwStart } from "./www"

export type CheckBrowser = TabBrowser & {
  permissions: { request(wanted: { origins: string[] }): Promise<boolean> }
  runtime: { getManifest(): { version: string; description?: string } }
  extension: { inIncognitoContext: boolean }
}
export type Hooks = Pick<Deps, "confirm" | "report" | "stopped">
export type LiveCheck = {
  version: string
  /** Empty when the build came from uncommitted changes. */
  commit: string
  browser: RecordHalf["browser"]
  browserVersion: string | undefined
  incognito: boolean
  pending(site: CheckSite): Journal | null
  forget(site: CheckSite): void
  run(site: CheckSite, hooks: Hooks): Promise<Outcome>
  finish(site: CheckSite, hooks: Hooks): Promise<{ done: boolean; problem: string | null }>
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
const plans = { www: { start: wwwStart, plan: checkWww }, music: { start: musicStart, plan: checkMusic } }

export function createLiveCheck(browser: CheckBrowser, name: RecordHalf["browser"], win: Window): LiveCheck {
  const manifest = browser.runtime.getManifest()
  let slowed = false
  // Only Firefox has this event (Q-PERF-64).
  const warnings = (browser.runtime as { onPerformanceWarning?: { addListener(listener: () => void): void } }).onPerformanceWarning
  warnings?.addListener(() => (slowed = true))
  const key = (site: CheckSite) => `journal.${site}`
  const read = (site: CheckSite): Journal | null => JSON.parse(win.localStorage.getItem(key(site)) ?? "null")
  const forget = (site: CheckSite) => win.localStorage.removeItem(key(site))

  async function start<T>(site: CheckSite, hooks: Hooks, work: (deps: Deps) => Promise<T>): Promise<T> {
    // Firefox lets a person switch site access off. The request must come first, while the click still counts.
    if (!(await browser.permissions.request({ origins }))) throw new Error("The live check has no access to YouTube.")
    slowed = false
    return withTab(browser, sleep, tab =>
      work({
        ...hooks,
        site,
        tab,
        sleep,
        journal: { read: () => read(site), write: journal => (journal ? win.localStorage.setItem(key(site), JSON.stringify(journal)) : forget(site)) },
        slowed: () => slowed,
        async digest(account) {
          const bytes = await win.crypto.subtle.digest("SHA-256", new TextEncoder().encode(account))
          return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("")
        },
        // Unique, so a playlist whose creation went unanswered can be recognised by its title.
        title: () => `Perchling live check ${win.crypto.randomUUID().slice(0, 8)}, safe to delete`,
        now: () => Date.now()
      })
    )
  }
  return {
    version: manifest.version,
    commit: /\b[0-9a-f]{40}\b/.exec(manifest.description ?? "")?.[0] ?? "",
    browser: name,
    browserVersion: /(?:Firefox|Chrome)\/(\d+(?:\.\d+){0,3})/.exec(win.navigator.userAgent)?.[1],
    incognito: browser.extension.inIncognitoContext,
    pending: read,
    forget,
    run: (site, hooks) => start(site, hooks, deps => runSite(deps, plans[site].start, plans[site].plan)),
    finish: (site, hooks) => start(site, hooks, finishCleanup)
  }
}
