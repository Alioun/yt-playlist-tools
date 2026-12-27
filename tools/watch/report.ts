import { join } from "node:path"
import { parseArgs } from "node:util"
import { count, overall, type Check, type Outcome, type WatchReport } from "./outcome"

/**
 * Keeps one public issue in step with the watches. It opens the issue when a check fails or when three days in a row
 * give no clear result, rewrites it while checks keep failing, and closes it once both watches are green.
 */
export const label = "youtube-change"
/** Tells the watch's issue apart from the ones people file, which carry the same label. */
export const marker = "<!-- daily-youtube-watch -->"
/** This many days in a row without a clear result open the issue. */
export const patience = 3

/** What one day found. A watch that left no report, because its build or its browser failed, says nothing about YouTube. */
export type Day = { readonly static: WatchReport | undefined; readonly browser: WatchReport | undefined }
export type Action = "open" | "update" | "close" | "none"

export function dayOutcome(day: Day): Outcome {
  return overall([day.static, day.browser].map(watch => ({ outcome: watch?.outcome ?? "inconclusive" })))
}
/** Days in a row without a clear result, today included. */
export function unclearDays(today: Outcome, before: number): number {
  return today === "inconclusive" ? before + 1 : 0
}
export function decide(today: Outcome, unclear: number, open: boolean): Action {
  if (today === "green") return open ? "close" : "none"
  if (today === "red") return open ? "update" : "open"
  // An unclear day neither confirms nor clears an open issue, so its text stays.
  return !open && unclear >= patience ? "open" : "none"
}

type OpenIssue = { readonly number: number; readonly body: string | null; readonly user: { readonly login: string } | null }
export function ownIssue(issues: readonly OpenIssue[]): number | undefined {
  return issues.find(issue => issue.user?.login === "github-actions[bot]" && issue.body?.includes(marker))?.number
}

const shown = 25
// Details quote YouTube and the browser, so they go in code spans, where GitHub links and notifies nobody.
const quote = (detail: string) => `\`${detail.replaceAll(/[`\r\n]+/g, " ").trim()}\``
const list = (checks: readonly Check[]) => [
  ...checks
    .slice(0, shown)
    .map(
      ({ site, what, detail, breaks }) =>
        `- **${site}:** ${what}. The check says: ${quote(detail)}. ${breaks.length ? `Affects: ${breaks.join(", ")}.` : "The check may be at fault here, and every feature may still work."}`
    ),
  ...(checks.length > shown ? [`- ${checks.length - shown} more are in the full results.`] : [])
]

export function issue(day: Day, unclear: number, run: string): { title: string; body: string } {
  const checks = [day.static, day.browser].flatMap(watch => watch?.checks ?? [])
  const failed = checks.filter(check => check.outcome === "red")
  const blocked = checks.filter(check => check.outcome === "inconclusive")
  const missing = (["static", "browser"] as const).filter(watch => !day[watch]).map(watch => (watch === "static" ? "The check of YouTube's files" : "The check in a real browser"))
  const intro =
    "Every day, an automatic check visits YouTube and YouTube Music without an account and tries the parts of both sites that Perchling depends on. This issue comes from that check. It updates itself, and it closes once every check passes."
  const end = [
    `${count(checks, "green")} of ${checks.length} checks passed. [Full results](${run})`,
    "If a feature stopped working for you, please [open a report of your own](../../issues/new/choose), because this issue only shows what the automatic check can see."
  ]
  if (failed.length) {
    const features = [...new Set(failed.flatMap(check => check.breaks))]
    return {
      title: "YouTube may have changed something Perchling depends on",
      body: [
        marker,
        intro,
        `The latest check found ${failed.length === 1 ? "a problem" : `${failed.length} problems`}.${features.length ? " These features may not work fully right now:" : ""}`,
        ...(features.length ? [features.map(name => `- ${name}`).join("\n")] : []),
        "## What failed",
        list(failed).join("\n"),
        ...(blocked.length || missing.length ? ["## What could not be checked", [...missing.map(name => `- ${name} did not finish.`), ...list(blocked)].join("\n")] : []),
        ...end
      ].join("\n\n")
    }
  }
  return {
    title: `The daily YouTube check has had no clear result for ${unclear} days`,
    body: [
      marker,
      intro,
      `For ${unclear} days in a row, YouTube did not let the check look, or the check did not finish. That says nothing about whether Perchling works. It means that nobody would notice a change at YouTube until this is fixed.`,
      "## What could not be checked",
      [...missing.map(name => `- ${name} did not finish.`), ...list(blocked)].join("\n"),
      ...end
    ].join("\n\n")
  }
}

async function read<T>(path: string): Promise<T | undefined> {
  const file = Bun.file(path)
  return (await file.exists()) ? ((await file.json()) as T) : undefined
}

if (import.meta.main) {
  // `results` holds today's static.json and browser.json, `previous` the day.json of the last scheduled run.
  const { values } = parseArgs({
    options: { results: { type: "string" }, previous: { type: "string" }, out: { type: "string" }, run: { type: "string" }, event: { type: "string" } }
  })
  const { results, previous, out, run, event } = values
  if (!results || !previous || !out || !run || !event) throw Error("Name --results, --previous, --out, --run and --event")
  const { GH_REPO: repository } = process.env
  if (!repository) throw Error("Set GH_REPO to the repository that holds the issue")
  const gh = async (args: readonly string[], input?: string) => {
    const child = Bun.spawn(["gh", ...args], { stdin: input === undefined ? "ignore" : new Blob([input]), stdout: "pipe", stderr: "inherit" })
    const output = await new Response(child.stdout).text()
    if ((await child.exited) !== 0) throw Error(`gh ${args.slice(0, 2).join(" ")} failed`)
    return output
  }

  const day: Day = { static: await read(join(results, "static.json")), browser: await read(join(results, "browser.json")) }
  const today = dayOutcome(day)
  // Only scheduled runs count as days, so running the watch by hand three times opens nothing.
  const before = (await read<{ unclear: number }>(join(previous, "day.json")))?.unclear ?? 0
  const unclear = event === "schedule" ? unclearDays(today, before) : 0
  await Bun.write(join(out, "day.json"), JSON.stringify({ outcome: today, unclear }))

  const query = new URLSearchParams({ state: "open", labels: label, creator: "github-actions[bot]", per_page: "100" })
  const number = ownIssue(JSON.parse(await gh(["api", `repos/${repository}/issues?${query}`])))
  const action = decide(today, unclear, number !== undefined)
  const { title, body } = issue(day, unclear, run)
  if (action === "open") await gh(["issue", "create", "--title", title, "--label", label, "--body-file", "-"], body)
  if (action === "update") await gh(["issue", "edit", String(number), "--title", title, "--body-file", "-"], body)
  if (action === "close") await gh(["issue", "close", String(number), "--comment", `Every check passes again, so this issue is closed. [Full results](${run})`])
  console.log(`Today is ${today}, ${unclear} unclear days in a row. Issue: ${action}${number === undefined ? "" : ` (#${number})`}.`)
}
