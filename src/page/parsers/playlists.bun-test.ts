import { expect, test } from "bun:test"
import captured from "../../../tools/live-checks/claim-ownership/specimen.json"
import { nodes, parseMembership, parsePlaylists } from "./playlists"

// The 2026-12-01 capture's shape, with synthetic IDs. Its Playlists page nests 39 levels deep, because each lockup carries its
// menu sheet, and the account's 70 playlists made about 10,600 objects.
test("the live Playlists page's shape lists every playlist", () => {
  const read = parsePlaylists(structuredClone(captured.library[0]?.body))
  expect(read?.rows.map(row => String(row.id))).toEqual([
    "PLsynthetic0003",
    "PLsynthetic0004",
    "LRsynthetic1",
    "PLsynthetic0005aaaaaaaaaaaaaaaaaaa",
    "PLsynthetic0006aaaaaaaaaaaaaaaaaaa",
    "PLsynthetic0007aaaaaaaaaaaaaaaaaaa",
    "LL",
    "WL"
  ])
})

test("the live add-to list's shape lists every playlist it can add to", () => {
  const read = parseMembership(structuredClone(captured.addTo[0]?.body), "www")
  expect(read?.rows.map(row => [String(row.id), row.contains])).toEqual([
    ["WL", false],
    ["PLsynthetic0005aaaaaaaaaaaaaaaaaaa", false],
    ["PLsynthetic0003", false],
    ["PLsynthetic0004", false]
  ])
})

test("a Playlists page as large as a 70-playlist account's still reads", () => {
  const body = structuredClone(captured.library[0]?.body)
  const grid = body?.contents.twoColumnBrowseResultsRenderer.tabs[0]?.tabRenderer.content.richGridRenderer.contents
  const lockup = grid?.[0]
  if (!grid || !lockup) throw Error("Expected the specimen's grid")
  for (let index = 0; index < 80; index++) {
    const copy = structuredClone(lockup)
    copy.richItemRenderer.content.lockupViewModel.contentId = `PLcopy${String(index).padStart(4, "0")}`
    grid.unshift(copy)
  }
  expect(nodes(body).length).toBeGreaterThan(10_000)
  expect(parsePlaylists(body)?.rows).toHaveLength(88)
})

test("an answer nested past any real page still stops the walk", () => {
  let deep: unknown = {}
  for (let depth = 0; depth < 100; depth++) deep = { next: deep }
  expect(() => nodes(deep)).toThrow("Answer shape exceeds bound")
})
