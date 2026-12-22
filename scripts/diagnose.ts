import { readFileSync } from "node:fs"
import { isBreakageKind, isFeatureId, isFirstRunFeature, isJobId, type FeatureId, type JobId, type Site } from "../src/shared/contracts/vocabulary"
import { isCheckRead } from "../src/shared/contracts/ui-pages"
import { healthFor } from "../src/shared/features/registry"

const outcomes = {
  ok: "check ok",
  failed: "check failed",
  "ok other-tab": "check ok in another tab",
  "skipped item": "skipped (needs an item)",
  "skipped account": "skipped (needs a signed-in account)",
  "skipped tab": "skipped (needs an open tab)",
  "skipped manual": "skipped (outside routine checks)"
} as const

function siteEvidence() {
  return {
    status: new Map<FeatureId, string>(),
    checks: new Map<JobId, keyof typeof outcomes>(),
    signals: new Map<JobId | null, Map<string, number>>()
  }
}

function summarize(site: Site, { status, checks, signals }: ReturnType<typeof siteEvidence>) {
  if (!status.size && !checks.size && !signals.size) return []
  const lines = [site === "music" ? "YouTube Music" : "YouTube"]
  if (status.size) lines.push("  " + [...status].map(([feature, state]) => `${feature} ${state}`).join(", "))
  if (!checks.size) lines.push("  Check now: not run")
  for (const job of new Set([...checks.keys(), ...signals.keys()])) {
    const parts: string[] = []
    if (job) parts.push(`${job}: ${checks.has(job) ? outcomes[checks.get(job)!] : "not checked"}`)
    const counts = signals.get(job)
    if (counts) parts.push("session: " + [...counts].map(([signal, count]) => `${signal} ×${count}`).join(", "))
    if (job && (counts || checks.get(job) === "failed")) {
      const links: Record<"required" | "optional" | "action", FeatureId[]> = { required: [], optional: [], action: [] }
      for (const feature of status.keys()) {
        const health = healthFor(feature)[site]!
        if (health.required.includes(job)) links.required.push(feature)
        if (health.optional.includes(job)) links.optional.push(feature)
        if (Object.values(health.actions ?? {}).some(jobs => jobs.includes(job))) links.action.push(feature)
      }
      for (const [role, names] of Object.entries(links)) if (names.length) parts.push(`${role}: ${names.join(", ")}`)
    }
    lines.push("  " + parts.join(" | "))
  }
  return lines
}

export function diagnose(text: string): string | null {
  const lines = text
    .trim()
    .split(/\r?\n/)
    .map(line => line.trim())
  const status = lines.indexOf("Status:")
  const checks = lines.indexOf("Check now:")
  const signals = lines.indexOf("Breakage signals:")
  if (!lines[0]?.startsWith("Perchling ") || lines.filter(line => line.startsWith("Perchling ")).length !== 1) return null
  if (status < 1 || checks <= status + 1 || signals <= checks + 1 || signals === lines.length - 1) return null

  const sites = { www: siteEvidence(), music: siteEvidence() }
  const siteOf = (name: string) => (name === "YouTube Music" ? "music" : "www")
  const rows = (start: number, end: number, ...empty: string[]) => (end === start + 2 && empty.includes(lines[start + 1]!) ? [] : lines.slice(start + 1, end))

  for (const line of rows(status, checks, "no feature on", "no open tab reported")) {
    const match = /^(\S+) on (YouTube(?: Music)?): (Working|Not working|Partly working|working|not-working|partly-working|Can't run yet|No YouTube(?: Music)? tab open)(?: \(.+\))?$/.exec(line)
    if (!match || !isFirstRunFeature(match[1])) return null
    const site = siteOf(match[2]!)
    const features = sites[site].status
    if (!healthFor(match[1])[site] || features.has(match[1])) return null
    // Older builds printed the internal state names, such as "not-working".
    const state = match[3]!.replace("-", " ")
    features.set(match[1], state.charAt(0).toUpperCase() + state.slice(1))
  }

  for (const line of rows(checks, signals, "not run")) {
    const match = /^(YouTube(?: Music)?): (.+)$/.exec(line)
    if (!match) return null
    const jobs = sites[siteOf(match[1]!)].checks
    if (jobs.size) return null
    for (const result of match[2]!.split(", ")) {
      const [job, ...words] = result.split(" ")
      const state = words.join(" ")
      if (!isJobId(job) || jobs.has(job) || !Object.hasOwn(outcomes, state)) return null
      if (state !== "ok" && state !== "failed" && !isCheckRead(job)) return null
      jobs.set(job, state as keyof typeof outcomes)
    }
  }

  for (const line of rows(signals, lines.length, "none this session")) {
    const match = /^(YouTube(?: Music)?) (\S+)(?: feature=(\S+))?(?: job=(\S+))?(?: route=\S+)? page=\S+(?: client=\S+)? ×(\d+)( cleared)?(?: shape=.*)?$/.exec(line)
    if (!match) return null
    const [, name, kind, feature, job, rawCount, cleared] = match
    const count = Number(rawCount)
    if (!isBreakageKind(kind) || (feature !== undefined && !isFeatureId(feature)) || (job !== undefined && !isJobId(job)) || !Number.isSafeInteger(count) || count < 1) return null
    const journal = sites[siteOf(name!)].signals
    const counts = journal.get(job ?? null) ?? new Map<string, number>()
    const key = (feature ? `${kind} (${feature})` : kind) + (cleared ?? "")
    counts.set(key, (counts.get(key) ?? 0) + count)
    journal.set(job ?? null, counts)
  }

  return [...summarize("www", sites.www), ...summarize("music", sites.music)].join("\n") || "No features, checks or signals."
}

if (import.meta.main) {
  const summary = diagnose(readFileSync(0, "utf8"))
  if (summary === null) {
    console.error("Expected one English Perchling diagnostics report on stdin.")
    process.exitCode = 1
  } else console.log(summary)
}
