import { createHash } from "node:crypto"
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { parseArgs } from "node:util"
import { version } from "../package.json"
import { exactKeys, isJsonObject, parseJsonText } from "../src/shared/contracts/json"
import { matchesCandidate } from "./check-live-record"

const forced = [
  "healthy-return",
  "routine-wake",
  "registration",
  "refresh",
  "stale-marker",
  "page-link",
  "settings",
  "ping-without-settings",
  "feature-start",
  "replaced-controls",
  "overlap",
  "popup",
  "silent-tab",
  "silent-background",
  "restart",
  "late-reply",
  "update",
  "discarded",
  "cached-page",
  "disabled",
  "revoked",
  "account-change",
  "private",
  "no-replay"
]

type Timing = {
  ready: boolean | null
  buttonMs: number | null
  keyMs: number | null
  clicks: number | null
  keys: number | null
  rescue: boolean | null
}
type Observation = { id: string; result: "not run" | "pass" | "fail" | "inconclusive"; unsafe: boolean | null; timing: Timing | null }

export function schedule() {
  const cases: Observation[] = []
  function add(id: string, timed: boolean) {
    cases.push({ id, result: "not run", unsafe: null, timing: timed ? { ready: null, buttonMs: null, keyMs: null, clicks: null, keys: null, rescue: null } : null })
  }
  for (const browser of ["firefox", "chromium"])
    for (const site of ["www", "music"]) {
      const prefix = `${browser}.${site}`
      for (const position of ["foreground", "background"]) {
        for (const [event, count] of [
          ["lock", 5],
          ["sleep", 2]
        ] as const) {
          for (let i = 1; i <= count; i++) add(`${prefix}.${event}.${position}.${i}`, true)
        }
      }
      for (const fault of forced) add(`${prefix}.forced.${fault}`, fault === "popup")
    }
  return { commit: "", windows: "", builds: { firefox: { version: "", sha256: "" }, chromium: { version: "", sha256: "" } }, cases }
}

function invalid(): never {
  throw Error("Invalid recovery record. Use the template and keep personal information out.")
}
function resultOf(value: unknown, timed: boolean) {
  if (!isJsonObject(value) || !exactKeys(value, ["id", "result", "unsafe", "timing"])) return invalid()
  const { result, unsafe, timing } = value
  if (typeof result !== "string" || !["not run", "pass", "fail", "inconclusive"].includes(result) || (unsafe !== null && typeof unsafe !== "boolean")) return invalid()
  let failed = result === "fail" || unsafe === true
  let complete = result === "pass" && unsafe === false
  if (timed) {
    if (!isJsonObject(timing) || !exactKeys(timing, ["ready", "buttonMs", "keyMs", "clicks", "keys", "rescue"])) return invalid()
    const { ready, rescue } = timing
    if ([ready, rescue].some(x => x !== null && typeof x !== "boolean")) return invalid()
    failed ||= rescue === true
    complete &&= ready === true && rescue === false
    for (const key of ["buttonMs", "keyMs", "clicks", "keys"]) {
      const n = timing[key]
      if (n === null) {
        complete = false
        continue
      }
      const count = key === "clicks" || key === "keys"
      if (typeof n !== "number" || n < 0 || (count && !Number.isInteger(n))) return invalid()
      failed ||= count ? n !== 1 : ready === true && n > 5000
    }
  } else if (timing !== null) return invalid()
  return failed ? "fail" : complete ? "pass" : "hold"
}

export function evaluate(value: unknown, expectedBuild?: ReturnType<typeof schedule>) {
  const version = (v: unknown) => typeof v === "string" && /^\d+(?:\.\d+){0,3}$/.test(v)
  if (
    !isJsonObject(value) ||
    !exactKeys(value, ["commit", "windows", "builds", "cases"]) ||
    !isJsonObject(value.builds) ||
    !exactKeys(value.builds, ["firefox", "chromium"]) ||
    !Array.isArray(value.cases)
  )
    return invalid()
  if (typeof value.commit !== "string" || !/^[a-f0-9]{40}$/.test(value.commit) || !version(value.windows)) return invalid()
  if (expectedBuild && value.commit !== expectedBuild.commit) return invalid()
  for (const browser of ["firefox", "chromium"] as const) {
    const build = value.builds[browser]
    if (!isJsonObject(build) || !exactKeys(build, ["version", "sha256"]) || !version(build.version) || typeof build.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(build.sha256)) return invalid()
    if (expectedBuild && build.sha256 !== expectedBuild.builds[browser].sha256) return invalid()
  }
  const expected = new Map(schedule().cases.map(row => [row.id, row.timing !== null]))
  const pending = new Set(expected.keys())
  const failures = new Set<string>()
  for (const row of value.cases) {
    if (!isJsonObject(row) || typeof row.id !== "string" || !expected.has(row.id)) return invalid()
    const result = resultOf(row, expected.get(row.id)!)
    if (result === "fail") failures.add(row.id)
    if (result === "pass") pending.delete(row.id)
  }
  if (failures.size) return { status: "fail", failures: [...failures] }
  return { status: pending.size ? "hold" : "pass", pending: [...pending] }
}

function candidate(directory: string) {
  const files = readdirSync(directory)
  const sums = readFileSync(join(directory, "SHA256SUMS"), "utf8").split(/\r?\n/)
  function checked(name: string) {
    const data = readFileSync(join(directory, name))
    const hash = createHash("sha256").update(data).digest("hex")
    if (!sums.includes(hash + "  " + name)) return invalid()
    return { data, hash }
  }
  function archive(browser: string) {
    const names = files.filter(name => name.endsWith(`-${browser}.zip`))
    if (names.length !== 1) return invalid()
    return checked(names[0]!).hash
  }
  const [commit, release, extra] = checked("candidate.txt").data.toString("utf8").trim().split(" ")
  if (!commit || !/^[a-f0-9]{40}$/.test(commit) || release !== version || extra !== undefined || !matchesCandidate(commit, version)) return invalid()
  const record = schedule()
  record.commit = commit
  record.builds.firefox.sha256 = archive("firefox")
  record.builds.chromium.sha256 = archive("chrome")
  return record
}

if (import.meta.main) {
  try {
    const { values } = parseArgs({ options: { template: { type: "boolean" }, candidate: { type: "string" } } })
    const expected = values.candidate === undefined ? undefined : candidate(values.candidate)
    if (values.template) console.log(JSON.stringify(expected ?? schedule(), null, 2))
    else {
      const parsed = parseJsonText(readFileSync(0, "utf8"))
      const result = evaluate(parsed.ok ? parsed.value : null, expected)
      console.log(JSON.stringify(result))
      if (result.status !== "pass") process.exitCode = 1
    }
  } catch {
    console.error("Check the recovery record, candidate commit and package hashes. Use --template and keep personal information out.")
    process.exitCode = 1
  }
}
