export type Outcome = "green" | "red" | "inconclusive"
export type Site = "YouTube" | "YouTube Music"
/** One thing the watch looked at. A reader who has never seen this repository must understand `what`, `breaks` and `detail`. */
export type Check = {
  readonly id: string
  readonly site: Site
  readonly what: string
  /** The features a miss breaks, in the words Perchling's settings use. Empty when only the watch itself is affected. */
  readonly breaks: readonly string[]
  readonly outcome: Outcome
  readonly detail: string
}
export type WatchReport = {
  readonly watch: "static" | "browser"
  readonly at: string
  readonly outcome: Outcome
  readonly checks: readonly Check[]
  /** Facts that never fail the watch, such as the experiment flags. */
  readonly notes: readonly string[]
}

/** One miss makes a run red. Otherwise one blocked check, or no check at all, keeps it from being green. */
export function overall(checks: readonly Pick<Check, "outcome">[]): Outcome {
  if (checks.some(check => check.outcome === "red")) return "red"
  return checks.length === 0 || checks.some(check => check.outcome === "inconclusive") ? "inconclusive" : "green"
}

export const exitCodes: Record<Outcome, number> = { green: 0, red: 1, inconclusive: 2 }

export type Answer = { readonly url: string; readonly status: number; readonly text: string }

/** Why an answer says nothing about YouTube's code: a bot check, a consent page or an outage. Undefined for a real answer. */
export function wall({ url, status, text }: Answer): string | undefined {
  const { hostname, pathname } = new URL(url)
  if (hostname.startsWith("consent.")) return "YouTube showed its cookie consent page"
  if (pathname.startsWith("/sorry") || status === 429 || /Our systems have detected unusual traffic|id="captcha-form"/.test(text)) return "YouTube showed a bot check"
  if (status === 403 || status >= 500) return `YouTube refused or failed the request with HTTP ${status}`
  return undefined
}

/** YouTube serves the watch page behind a bot check as usual, and refuses only the video. */
export function playerWall(status: unknown, reason: unknown): string | undefined {
  return status === "LOGIN_REQUIRED" ? `YouTube refused to play a public video without an account${typeof reason === "string" && reason ? `: "${reason}"` : ""}` : undefined
}

export function report(watch: WatchReport["watch"], checks: readonly Check[], notes: readonly string[]): WatchReport {
  return { watch, at: new Date().toISOString(), outcome: overall(checks), checks, notes }
}

export function count(checks: readonly Pick<Check, "outcome">[], outcome: Outcome): number {
  return checks.filter(check => check.outcome === outcome).length
}

export function text({ watch, outcome, checks, notes }: WatchReport): string {
  const lines = checks
    .filter(check => check.outcome !== "green")
    .map(check => `${check.outcome.toUpperCase()} ${check.site}: ${check.what}. ${check.detail}. Breaks: ${check.breaks.join(", ") || "maybe only this watch"}. [${check.id}]`)
  const counts = `${count(checks, "green")} green, ${count(checks, "red")} red, ${count(checks, "inconclusive")} inconclusive`
  return [...lines, ...notes.map(note => `Note: ${note}`), `The ${watch} watch is ${outcome}: ${counts}.`].join("\n")
}

/** Prints the report, writes it to the `--json` path, and sets the exit code. */
export async function finish(result: WatchReport, json: string | undefined): Promise<void> {
  console.log(text(result))
  if (json) await Bun.write(json, `${JSON.stringify(result, null, 2)}\n`)
  process.exitCode = exitCodes[result.outcome]
}
