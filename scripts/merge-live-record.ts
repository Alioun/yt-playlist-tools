// Joins the two files the live-check page exports, one per browser, into the record a release needs.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { exactKeys, isJsonObject, parseJsonText } from "../src/shared/contracts/json"
import type { JsonObject } from "../src/shared/contracts/json"
import { validateRecord } from "./check-live-record"

/** The merged record, or why the halves don't make one. */
export function mergeHalves(values: readonly unknown[], now: number): (JsonObject & { version: string }) | string {
  const halves = values.filter((value): value is JsonObject => isJsonObject(value) && exactKeys(value, ["version", "commit", "browser", "run"]))
  const chrome = halves.find(half => half.browser === "chrome")
  const firefox = halves.find(half => half.browser === "firefox")
  if (values.length !== 2 || !chrome || !firefox) return "Expected one exported file from Chrome and one from Firefox."
  if (chrome.version !== firefox.version || chrome.commit !== firefox.commit) return "The files come from different versions or commits."
  const { version, commit } = chrome
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)) return "The version isn't a release version."
  const record = { version, commit: commit ?? null, scope: "full", affected: [], chrome: chrome.run ?? null, firefox: firefox.run ?? null }
  return validateRecord(record, version, "major", now) ? record : "The merged record isn't valid. Every check must have passed in both browsers within the last seven days."
}

if (import.meta.main) {
  const halves = process.argv.slice(2).map(path => {
    const parsed = parseJsonText(readFileSync(path, "utf8"))
    return parsed.ok ? parsed.value : null
  })
  const record = mergeHalves(halves, Date.now())
  if (typeof record === "string") {
    console.error(record)
    process.exit(1)
  }
  const path = `store/live-checks/${record.version}.json`
  mkdirSync("store/live-checks", { recursive: true })
  writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`)
  console.log(`Wrote ${path}. Commit it on its own.`)
}
