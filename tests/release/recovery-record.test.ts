import { expect, test } from "bun:test"
import { execFileSync, spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { version } from "../../package.json"
import { schedule, evaluate } from "../../scripts/check-recovery"

function complete() {
  const record = schedule()
  record.commit = "d".repeat(40)
  record.windows = "11.0"
  for (const [browser, build] of Object.entries(record.builds)) {
    build.version = "160"
    build.sha256 = (browser === "firefox" ? "a" : "b").repeat(64)
  }
  for (const entry of record.cases) {
    Object.assign(entry, { result: "pass", unsafe: false })
    if (entry.timing) Object.assign(entry.timing, { ready: true, buttonMs: 5000, keyMs: 3000, clicks: 1, keys: 1, rescue: false })
  }
  return record
}

test("each browser and site requires ten locks and four sleeps plus separate forced checks", () => {
  const record = complete()
  expect(evaluate(record)).toEqual({ status: "pass", pending: [] })
  for (const browser of ["firefox", "chromium"])
    for (const site of ["www", "music"]) {
      const ids = record.cases.map(entry => entry.id).filter(id => id.startsWith(browser + "." + site + "."))
      expect(ids.filter(id => id.includes(".lock."))).toHaveLength(10)
      expect(ids.filter(id => id.includes(".sleep."))).toHaveLength(4)
      expect(ids).toContain(browser + "." + site + ".forced.popup")
    }
  record.cases.pop()
  expect(evaluate(record).status).toBe("hold")
})

test("a known miss, unsafe action or forced failure blocks the build even after a later pass", () => {
  for (const change of [{ buttonMs: 5001 }, { keyMs: 5001 }, { clicks: 2 }, { keys: 0 }, { rescue: true }]) {
    const record = complete()
    const first = record.cases[0]!
    record.cases.push(structuredClone(first))
    Object.assign(first.timing!, change)
    first.result = "inconclusive"
    expect(evaluate(record).status).toBe("fail")
  }
  const record = complete()
  const forced = record.cases.at(-1)!
  forced.unsafe = true
  expect(evaluate(record).status).toBe("fail")
  forced.unsafe = false
  forced.result = "fail"
  expect(evaluate(record).status).toBe("fail")
})

test("only conclusive replacements count and unknown fields cannot carry page or account details", () => {
  const record = complete()
  const first = record.cases[0]!
  const repeat = structuredClone(first)
  first.timing!.keys = null
  expect(evaluate(record)).toEqual({ status: "hold", pending: [first.id] })
  record.cases.push(repeat)
  expect(evaluate(record).status).toBe("pass")
  expect(() => evaluate({ ...record, account: "private" })).toThrow()
  expect(() => evaluate({ ...record, cases: [{ ...repeat, url: "private" }] })).toThrow()
})

test("the Windows record belongs to the rehearsed commit and both tested store ZIPs", () => {
  const dir = mkdtempSync(join(tmpdir(), "recovery-"))
  try {
    const record = complete()
    const command = [resolve("scripts/check-recovery.ts"), "--candidate", dir]
    const cwd = join(dir, "store")
    mkdirSync(cwd)
    const check = () => spawnSync(process.execPath, command, { cwd, input: JSON.stringify(record), encoding: "utf8" })
    const git = (...args: string[]) =>
      execFileSync("git", ["-c", "user.name=Tester", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf8" }).trim()
    git("init", "-q")
    git("commit", "-qm", "candidate", "--allow-empty")
    const head = git("rev-parse", "HEAD")
    const files = { "candidate.txt": head + " " + version + "\n", "build-firefox.zip": "firefox", "build-chrome.zip": "chrome" }
    const hash = (data: string) => createHash("sha256").update(data).digest("hex")
    for (const [name, data] of Object.entries(files)) writeFileSync(join(dir, name), data)
    writeFileSync(
      join(dir, "SHA256SUMS"),
      Object.entries(files)
        .map(([name, data]) => hash(data) + "  " + name)
        .join("\n") + "\n"
    )
    const template = JSON.parse(execFileSync(process.execPath, [...command, "--template"], { cwd: dir, encoding: "utf8" }))
    expect(template.commit).toBe(head)
    expect(template.builds.firefox.sha256).toBe(hash("firefox"))
    expect(template.builds.chromium.sha256).toBe(hash("chrome"))
    expect(template.cases).toEqual(schedule().cases)
    record.builds.firefox.sha256 = hash("firefox")
    record.builds.chromium.sha256 = hash("chrome")
    expect(check().status).toBe(1)
    record.commit = head
    expect(check().status).toBe(0)
    record.builds.chromium.sha256 = hash("firefox")
    expect(check().status).toBe(1)
    writeFileSync(join(dir, "build-chrome.zip"), "firefox")
    expect(check().status).toBe(1)
    writeFileSync(join(dir, "build-chrome.zip"), "chrome")
    record.builds.chromium.sha256 = hash("chrome")
    writeFileSync(join(dir, "source"), "changed")
    git("add", "source")
    git("commit", "-qm", "replacement")
    expect(check().status).toBe(1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
