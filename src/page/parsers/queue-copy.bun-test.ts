import { expect, test } from "bun:test"
import { readQueueCopy } from "./queue-copy"
import { isQueueCopy } from "../../shared/contracts/queue-copy"

const a = "queueVideoA",
  b = "queueVideoB"
const row = (videoId: string, playlistSetVideoId: string) => ({ playlistPanelVideoRenderer: { videoId, playlistSetVideoId } })
const panel = { playlistId: "TLPQtest", totalVideos: 3, currentIndex: 2, contents: [row(a, "1"), row(b, "2"), row(a, "3")] }
const player = () => ({ videoId: a, seconds: 30.125 })
const read = (data: unknown) => readQueueCopy({ panel: () => [data], player }, "TLPQtest")

test("keeps the occurrence after a reorder, without retaining live entry IDs", () => {
  expect(read(panel)).toEqual<unknown>({ order: [a, b, a], current: { index: 2, seconds: 30.125 } })
  expect(read({ ...panel, currentIndex: 1, contents: [row(a, "1"), row(a, "3"), row(b, "2")] })).toEqual<unknown>({ order: [a, a, b], current: { index: 1, seconds: 30.125 } })
  expect(readQueueCopy({ panel: () => [panel], player: () => null }, "TLPQtest")).toEqual<unknown>({ order: [a, b, a], current: null })
})
test("checks the outside-list row against the player", () => {
  const outside = (videoId: string) => ({ ...panel, currentIndex: 0, contents: [{ playlistPanelVideoRenderer: { videoId, indexText: {} } }, ...panel.contents] })
  expect(read(outside(a))).toEqual<unknown>({ order: [a, b, a], current: { outside: a, seconds: 30.125 } })
  expect(read(outside(b))).toBeUndefined()
})
test("rejects uncertain order or occurrence, including a change between identical videos during capture", () => {
  for (const data of [
    { ...panel, playlistId: "TLGGtest" },
    { ...panel, totalVideos: 250 },
    { ...panel, totalVideos: undefined },
    { ...panel, isInfinite: true },
    { ...panel, currentIndex: 1 },
    { ...panel, localCurrentIndex: 0 },
    { ...panel, contents: [{}, ...panel.contents] },
    { ...panel, contents: [row(a, "1"), row(b, "1"), row(a, "3")] }
  ])
    expect(read(data)).toBeUndefined()
  const changed = { ...panel }
  expect(
    readQueueCopy(
      {
        panel: () => [changed],
        player: () => {
          changed.currentIndex = 0
          return player()
        }
      },
      "TLPQtest"
    )
  ).toBeUndefined()
  expect(readQueueCopy({ panel: () => [panel, { ...panel, currentIndex: 0 }], player }, "TLPQtest")).toBeUndefined()
  expect(isQueueCopy({ order: [a], current: { index: 1, seconds: 0 } })).toBe(false)
  expect(isQueueCopy({ order: [a], current: null, title: "no" })).toBe(false)
})
