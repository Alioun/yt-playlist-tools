import { readFileSync } from "node:fs"
import { exactKeys, isJsonObject, parseJsonText } from "../src/shared/contracts/json"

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

export function evaluate(value: unknown) {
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
  for (const build of Object.values(value.builds)) {
    if (!isJsonObject(build) || !exactKeys(build, ["version", "sha256"]) || !version(build.version) || typeof build.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(build.sha256)) return invalid()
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

if (import.meta.main) {
  if (process.argv[2] === "--template") console.log(JSON.stringify(schedule(), null, 2))
  else
    try {
      const parsed = parseJsonText(readFileSync(0, "utf8"))
      const result = evaluate(parsed.ok ? parsed.value : null)
      console.log(JSON.stringify(result))
      if (result.status !== "pass") process.exitCode = 1
    } catch {
      console.error("Invalid recovery record. Use --template and keep personal information out.")
      process.exitCode = 1
    }
}
