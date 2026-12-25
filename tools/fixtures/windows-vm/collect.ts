// Merges the jobs' results into one record for scripts/check-recovery.ts. Usage: bun collect.ts <results> <candidate> <commit> > recovery.json
import { createHash } from "node:crypto"
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { evaluate, schedule } from "../../../scripts/check-recovery"

const [results, candidate, commit] = process.argv.slice(2) as [string, string, string]
const record = schedule()
record.commit = commit
for (const [browser, suffix] of [
  ["firefox", "-firefox.zip"],
  ["chromium", "-chrome.zip"]
] as const) {
  const names = readdirSync(candidate).filter(name => name.endsWith(suffix))
  if (names.length !== 1) throw Error("Expected one package ending in " + suffix)
  record.builds[browser].sha256 = createHash("sha256")
    .update(readFileSync(join(candidate, names[0]!)))
    .digest("hex")
}
const table = ["| Cycle | Result | Button ready | Key ready | Button ms | Key ms | Notes |", "|---|---|---:|---:|---:|---:|---|"]
for (const name of readdirSync(results).toSorted()) {
  const run = JSON.parse(readFileSync(join(results, name, "result.json"), "utf8"))
  if (run.windows) record.windows = run.windows.split(" ")[0]
  if (run.browser) record.builds[run.plan.browser === "chrome" ? "chromium" : "firefox"].version = run.browser
  if (run.error) table.push(`| ${name} | stopped | | | | | ${run.error.split("\n")[0]} |`)
  for (const row of run.cycles) {
    const slot = record.cases.find(entry => entry.id === row.id)
    if (!slot) throw Error("Unknown case " + row.id)
    if (!row.result) {
      slot.result = "inconclusive"
      continue
    }
    Object.assign(slot, { result: row.result, unsafe: row.unsafe, timing: row.timing })
    const m = row.measured
    table.push(`| ${row.id} | ${row.result} | ${m.buttonReadyMs} | ${m.keyReadyMs} | ${m.buttonMs} | ${m.keyMs} | ${[...row.notes, ...m.notes].join(", ")} |`)
  }
}
console.error(table.join("\n"))
console.error("\ncheck-recovery: " + JSON.stringify(evaluate(record).status))
console.log(JSON.stringify(record, null, 2))
