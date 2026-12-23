import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { musicRoutes } from "../src/page/routes/music"
import { wwwRoutes } from "../src/page/routes/www"
import { exactKeys, isJsonObject, parseJsonText } from "../src/shared/contracts/json"
import { isJobId } from "../src/shared/contracts/vocabulary"

const sites = { www: wwwRoutes, music: musicRoutes }
const fullChecks = ["quietness", "scratch-playlist", "cleanup", "duplicate", "made-for-kids", "deleted-playlist", "watch-player", "miniplayer", "shorts-player"]

export function requiredChecks(affected: readonly string[]): string[] {
  const keys = affected.length ? [] : [...fullChecks]
  for (const [site, jobs] of Object.entries(sites)) {
    for (const [job, routes] of Object.entries(jobs)) {
      if (affected.length && !affected.includes(job)) continue
      for (const route of routes) keys.push(`${site}.${job}.${route.id}`)
    }
  }
  return keys
}

export function validateRecord(value: unknown, version: string, kind: string, now: number): string | null {
  if (!isJsonObject(value) || !exactKeys(value, ["version", "commit", "scope", "affected", "chrome", "firefox"])) return null
  const { commit, scope, affected } = value
  if (value.version !== version || typeof commit !== "string" || !/^[0-9a-f]{40}$/.test(commit)) return null
  if (!Array.isArray(affected) || !affected.every(isJobId) || new Set(affected).size !== affected.length) return null
  if (scope === "hotfix" ? kind !== "patch" || !affected.length : scope !== "full" || affected.length !== 0) return null
  const keys = requiredChecks(affected)
  if (!keys.length) return null
  for (const run of [value.chrome, value.firefox]) {
    if (!isJsonObject(run) || !exactKeys(run, ["version", "date", "checks"])) return null
    if (typeof run.version !== "string" || !/^\d+(?:\.\d+){0,3}$/.test(run.version) || typeof run.date !== "string") return null
    const time = Date.parse(run.date)
    if (!Number.isFinite(time) || new Date(time).toISOString() !== run.date || time > now || now - time > 7 * 86400000) return null
    const results = run.checks
    if (!isJsonObject(results) || !exactKeys(results, keys) || !keys.every(key => results[key] === "pass")) return null
  }
  return commit
}

export function matchesCandidate(commit: string, version: string): boolean {
  const git = (...args: string[]) => spawnSync("git", args, { stdio: "ignore" }).status === 0
  return git("merge-base", "--is-ancestor", commit, "HEAD") && git("diff", "--quiet", commit, "HEAD", "--", ":/", `:(top,exclude)store/live-checks/${version}.json`)
}

function checkRelease(version: string, kind: string): boolean {
  if (!/^\d+\.\d+\.\d+$/.test(version) || !["major", "minor", "patch"].includes(kind)) return false
  const path = `store/live-checks/${version}.json`
  const parsed = parseJsonText(readFileSync(path, "utf8"))
  const commit = parsed.ok && validateRecord(parsed.value, version, kind, Date.now())
  return !!commit && matchesCandidate(commit, version)
}

if (import.meta.main) {
  const [version = "", kind = ""] = process.argv.slice(2)
  let passed = false
  try {
    passed = checkRelease(version, kind)
  } catch {
    passed = false
  }
  if (!passed) {
    console.error("Missing or invalid signed-in check record. Verify the candidate commit, both browsers, route coverage and dates.")
    process.exitCode = 1
  }
}
