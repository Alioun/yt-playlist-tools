import { musicRoutes } from "../page/routes/music"
import { wwwRoutes } from "../page/routes/www"

export const tables = { www: wwwRoutes, music: musicRoutes }
export type CheckSite = keyof typeof tables
export const checkSites: readonly CheckSite[] = ["www", "music"]

/** Both sites run these, so one site's failure fails them. YouTube alone runs the other full checks. */
export const sharedChecks: readonly string[] = ["quietness", "scratch-playlist", "cleanup"]
const fullChecks = [...sharedChecks, "duplicate", "made-for-kids", "deleted-playlist", "watch-player", "miniplayer", "shorts-player"]

/** Every check a release record needs: the full set, or only the affected jobs' routes for a hotfix. */
export function requiredChecks(affected: readonly string[]): string[] {
  const keys = affected.length ? [] : [...fullChecks]
  for (const [site, jobs] of Object.entries(tables)) {
    for (const [job, routes] of Object.entries(jobs)) {
      if (affected.length && !affected.includes(job)) continue
      for (const route of routes) keys.push(`${site}.${job}.${route.id}`)
    }
  }
  return keys
}

export function checksOf(site: CheckSite): string[] {
  return requiredChecks([]).filter(key => sharedChecks.includes(key) || key.startsWith(`${site}.`) || (site === "www" && fullChecks.includes(key)))
}

export type Status = "pass" | "fail" | "not run"
export type Results = Readonly<Record<string, Status>>
/** One browser's part of a record. `scripts/merge-live-record.ts` joins Chrome's and Firefox's. */
export type RecordHalf = {
  version: string
  commit: string
  browser: "chrome" | "firefox"
  run: { version: string; date: string; checks: Record<string, "pass"> }
}

/** What both sites' results say about each required check. A check is a pass only when every site that owns it passed. */
export function combine(results: Readonly<Partial<Record<CheckSite, Results>>>): Record<string, Status> {
  return Object.fromEntries(
    requiredChecks([]).map(key => {
      const found = checkSites.filter(site => checksOf(site).includes(key)).map(site => results[site]?.[key] ?? "not run")
      return [key, found.includes("fail") ? "fail" : found.length && found.every(status => status === "pass") ? "pass" : "not run"]
    })
  )
}

/** The file to export, or the reason there is none. It holds no value read from a page. */
export function exportHalf(input: {
  version: string
  commit: string
  browser: "chrome" | "firefox"
  browserVersion: string | undefined
  finished: number
  results: Readonly<Partial<Record<CheckSite, Results>>>
}): RecordHalf | string {
  if (!/^[0-9a-f]{40}$/.test(input.commit)) return "This build has no commit. Commit every change, build again and repeat the run."
  if (!input.browserVersion) return "The browser's version couldn't be read."
  const statuses = Object.values(combine(input.results))
  const missing = statuses.filter(status => status !== "pass").length
  if (missing) return `${missing} of ${statuses.length} checks haven't passed.`
  const checks = Object.fromEntries(requiredChecks([]).map(key => [key, "pass" as const]))
  return { version: input.version, commit: input.commit, browser: input.browser, run: { version: input.browserVersion, date: new Date(input.finished).toISOString(), checks } }
}
