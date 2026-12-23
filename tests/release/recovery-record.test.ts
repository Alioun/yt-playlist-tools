import { expect, test } from "bun:test"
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
