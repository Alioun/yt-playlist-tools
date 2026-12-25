import { expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { join, resolve } from "node:path"
import { tmpdir } from "node:os"
import { requiredChecks, validateRecord } from "../../scripts/check-live-record"

const now = Date.parse("2026-12-22T13:00:00Z")
const version = "2.0.0"
function record(affected: string[] = []) {
  const checks = Object.fromEntries(requiredChecks(affected).map(id => [id, "pass"]))
  const run = { version: "162.0", date: new Date(now).toISOString(), checks }
  return { version, commit: "1".repeat(40), scope: affected.length ? "hotfix" : "full", affected, firefox: structuredClone(run), chrome: structuredClone(run) }
}

test("both browsers need fresh passing evidence for every shipped route", () => {
  const sample = record()
  expect(sample.chrome.checks).toHaveProperty(["music.itemInfo.page-read.item-info"])
  expect(sample.firefox.checks).toHaveProperty(["www.add.signed.add"])
  expect(validateRecord(sample, version, "major", now)).toBe(sample.commit)
  for (const browser of ["chrome", "firefox"] as const) {
    for (const delta of [{ date: new Date(now - 7 * 86400000 - 1).toISOString() }, { date: new Date(now + 1).toISOString() }, { checks: {} }, { version: "" }, { raw: "private" }]) {
      expect(validateRecord({ ...sample, [browser]: { ...sample[browser], ...delta } }, version, "major", now)).toBeNull()
    }
    const incomplete = record()
    delete incomplete[browser].checks["www.add.signed.add"]
    expect(validateRecord(incomplete, version, "major", now)).toBeNull()
    incomplete[browser].checks["www.add.signed.add"] = "fail"
    expect(validateRecord(incomplete, version, "major", now)).toBeNull()
  }
  expect(validateRecord({ ...sample, extra: "private" }, version, "major", now)).toBeNull()
  expect(validateRecord(sample, "2.0.1", "patch", now)).toBeNull()
})

test("only a patch may narrow coverage to known affected jobs", () => {
  const patch = record(["itemInfo"])
  expect(validateRecord(patch, version, "major", now)).toBeNull()
  expect(validateRecord(patch, version, "patch", now)).toBe(patch.commit)
  for (const affected of [[], ["unknown"], ["itemInfo", "add"]]) {
    expect(validateRecord({ ...patch, affected }, version, "patch", now)).toBeNull()
  }
})

test("the release commit may add the record but cannot change the tested source", () => {
  const cwd = mkdtempSync(join(tmpdir(), "live-record-"))
  try {
    const git = (...args: string[]) => {
      const result = spawnSync("git", ["-c", "user.name=Tester", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" })
      if (result.status !== 0) throw Error(result.stderr)
      return result.stdout.trim()
    }
    const gate = () => spawnSync(process.execPath, [resolve("scripts/check-live-record.ts"), version, "major"], { cwd, encoding: "utf8" }).status
    git("init", "-q")
    writeFileSync(join(cwd, "source"), "tested")
    git("add", ".")
    git("commit", "-qm", "candidate")
    expect(gate()).toBe(1)
    const evidence = record()
    evidence.commit = git("rev-parse", "HEAD")
    evidence.chrome.date = evidence.firefox.date = new Date().toISOString()
    mkdirSync(join(cwd, "store/live-checks"), { recursive: true })
    writeFileSync(join(cwd, "store/live-checks/2.0.0.json"), JSON.stringify(evidence))
    git("add", ".")
    git("commit", "-qm", "evidence")
    expect(gate()).toBe(0)
    writeFileSync(join(cwd, "source"), "changed")
    git("commit", "-qam", "untested")
    expect(gate()).toBe(1)
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})
