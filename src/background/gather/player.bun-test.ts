import { expect, test } from "bun:test"
import { a, b } from "../../../tools/fixtures/tabs/harness"
import { context } from "../../../tools/fixtures/monitor/harness"
import { createPlayerHistory } from "./player"

const first = context("www", false, 1, a)
const other = context("www", false, 2, a)
const signedOut = context("www", false, 3, null)
const elsewhere = { ...signedOut, tab: { ...signedOut.tab, windowId: 7, tabId: 4 } }

test("only distinct player misses after the latest confirmed list in the same realm count", () => {
  const h = createPlayerHistory()
  h.record(first, 1, false)
  h.record(first, 1, false)
  h.record(context("www", true, 5, a), 2, false)
  h.record(context("www", false, 6, b), 3, false)
  expect(h.status(first)).toBe("usable")
  h.record({ ...other, tab: { ...other.tab, windowId: 20 } }, 4, false)
  expect(h.status(first)).toBe("no-effect")
  expect(h.status(context("www", true, 7, a))).toBe("usable")
  expect(h.status(context("www", false, 8, b))).toBe("usable")
  h.record(other, 7, true)
  h.record(first, 5, false)
  h.record(other, 6, false)
  expect(h.status(first)).toBe("usable")
})

test("signed-out windows start fresh after an account switch", () => {
  const h = createPlayerHistory()
  h.record(signedOut, 1, false)
  h.record(elsewhere, 2, false)
  expect(h.status(signedOut)).toBe("usable")
  h.record({ ...signedOut, tab: { ...signedOut.tab, tabId: 5 } }, 3, false)
  expect(h.status(signedOut)).toBe("no-effect")
  expect(h.status(elsewhere)).toBe("usable")
  h.seen({ ...first, tab: { ...first.tab, windowId: signedOut.tab.windowId } })
  expect(h.status(signedOut)).toBe("usable")
})
