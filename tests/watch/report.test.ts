import { describe, expect, test } from "bun:test"
import { feature } from "../../tools/watch/needles"
import { report, type Check, type Outcome } from "../../tools/watch/outcome"
import { dayOutcome, decide, issue, marker, ownIssue, unclearDays, type Day } from "../../tools/watch/report"

const check = (outcome: Outcome, change: Partial<Check> = {}): Check => ({
  id: "www.test",
  site: "YouTube",
  what: "The save button shows below the video",
  breaks: [feature.save],
  outcome,
  detail: "The button never appeared",
  ...change
})
const day = (files: Outcome, browser: Outcome): Day => ({ static: report("static", [check(files)], []), browser: report("browser", [check(browser)], []) })
const run = "https://example.com/run"

describe("a day", () => {
  test("is red when either watch is red", () => expect([dayOutcome(day("red", "green")), dayOutcome(day("inconclusive", "red"))]).toEqual(["red", "red"]))
  test("is green only when both are", () => expect([dayOutcome(day("green", "green")), dayOutcome(day("green", "inconclusive"))]).toEqual(["green", "inconclusive"]))
  test("is inconclusive when a watch left no report", () => expect(dayOutcome({ ...day("green", "green"), browser: undefined })).toBe("inconclusive"))
  test("counts unclear days in a row and starts over after a clear one", () =>
    expect([unclearDays("inconclusive", 0), unclearDays("inconclusive", 2), unclearDays("green", 2), unclearDays("red", 2)]).toEqual([1, 3, 0, 0]))
})

describe("the decision", () => {
  test.each([
    ["red", 0, false, "open"],
    ["red", 0, true, "update"],
    ["green", 0, true, "close"],
    ["green", 0, false, "none"],
    ["inconclusive", 1, false, "none"],
    ["inconclusive", 2, false, "none"],
    ["inconclusive", 3, false, "open"],
    // A miss is on record, and an unclear day must not close it or overwrite what failed.
    ["inconclusive", 1, true, "none"],
    ["inconclusive", 9, true, "none"]
  ] as const)("%s after %d unclear days, issue open: %p, is %s", (today, unclear, open, action) => expect(decide(today, unclear, open)).toBe(action))
})

test("only the workflow's own issue counts, never one a person filed with the same label", () => {
  const bot = { login: "github-actions[bot]" }
  expect(
    ownIssue([
      { number: 1, body: marker, user: { login: "someone" } },
      { number: 2, body: "Another bot issue", user: bot },
      { number: 3, body: null, user: bot }
    ])
  ).toBeUndefined()
  expect(
    ownIssue([
      { number: 1, body: "", user: null },
      { number: 4, body: `${marker}\n\nText`, user: bot }
    ])
  ).toBe(4)
})

describe("the issue text", () => {
  test("names what failed, the feature and where the results are", () => {
    const { title, body } = issue(day("green", "red"), 0, run)
    expect(title).toBe("YouTube may have changed something Perchling depends on")
    for (const part of [marker, "The save button shows below the video", "The button never appeared", feature.save, run, "1 of 2 checks passed"]) expect(body).toContain(part)
    expect(body).not.toContain("What could not be checked")
  })
  test("names what was blocked and what never finished beside a miss", () => {
    const { body } = issue({ static: report("static", [check("red"), check("inconclusive", { detail: "YouTube showed a bot check" })], []), browser: undefined }, 0, run)
    expect(body).toContain("YouTube showed a bot check")
    expect(body).toContain("The check in a real browser did not finish")
  })
  test("blames no feature when only the check lost its way", () => {
    const { body } = issue({ static: report("static", [check("red", { breaks: [] })], []), browser: undefined }, 0, run)
    expect(body).toContain("every feature may still work")
    expect(body).not.toContain("These features may not work")
  })
  test("says that unclear days mean no failure", () => {
    const { title, body } = issue(day("inconclusive", "inconclusive"), 3, run)
    expect(title).toContain("no clear result for 3 days")
    expect(body).toContain("That says nothing about whether Perchling works")
  })
  test("keeps quoted text from notifying anyone or breaking out of its code span", () => {
    const quoted = issue({ static: report("static", [check("red", { detail: "`@someone`\n# Hi" })], []), browser: undefined }, 0, run).body
    expect(quoted).toContain("`@someone # Hi`")
  })
  test("stays short when everything fails at once", () => {
    const { body } = issue(
      {
        static: report(
          "static",
          Array.from({ length: 140 }, () => check("red")),
          []
        ),
        browser: undefined
      },
      0,
      run
    )
    expect(body).toContain("115 more are in the full results")
    expect(body.length).toBeLessThan(10_000)
  })
})
