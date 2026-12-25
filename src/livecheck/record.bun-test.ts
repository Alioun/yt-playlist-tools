import { expect, test } from "bun:test"
import { checksOf, combine, exportHalf, requiredChecks } from "./record"
import type { CheckSite, Status } from "./record"

const passing = (site: CheckSite): Record<string, Status> => Object.fromEntries(checksOf(site).map(key => [key, "pass"]))
const input = (results: Parameters<typeof combine>[0]) => ({ version: "2.0.0", commit: "b".repeat(40), browser: "firefox" as const, browserVersion: "147.0", finished: 0, results })

test("the two sites' checks together are exactly what the record needs", () => {
  expect(new Set([...checksOf("www"), ...checksOf("music")])).toEqual(new Set(requiredChecks([])))
})
test("an export needs every check of both sites", () => {
  expect(typeof exportHalf(input({ www: passing("www"), music: passing("music") }))).toBe("object")
  expect(exportHalf(input({ www: passing("www") }))).toContain("haven't passed")
  for (const site of ["www", "music"] as const) {
    for (const key of checksOf(site)) {
      for (const status of ["fail", "not run"] as const) {
        const results = { www: passing("www"), music: passing("music") }
        results[site][key] = status
        expect(combine(results)[key]).toBe(status)
        expect(exportHalf(input(results))).toContain("1 of")
      }
    }
  }
})
test("an export needs a commit and a browser version", () => {
  const results = { www: passing("www"), music: passing("music") }
  expect(exportHalf({ ...input(results), commit: "" })).toContain("no commit")
  expect(exportHalf({ ...input(results), browserVersion: undefined })).toContain("version")
})
