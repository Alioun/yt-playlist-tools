import { expect, test } from "bun:test"
import { confirmsGatherJob } from "./gather-confirmation"
import { lists, videoAt } from "../../../tools/fixtures/add-flow/harness"
import { isSetVideoId } from "../../shared/contracts"

test("only confirmed Gather writes clear a destination warning", () => {
  const videoIds = [videoAt(1), videoAt(2)]
  const queue = { kind: "queueAddList", videoIds } as const
  expect(confirmsGatherJob(queue, { confirmed: false, count: 1 })).toBe(false)
  expect(confirmsGatherJob(queue, { confirmed: true, count: 2 })).toBe(true)
  const add = { kind: "addBatch", videoIds, playlistId: lists.later } as const
  expect(confirmsGatherJob(add, { results: videoIds.map(videoId => ({ videoId, failure: { ok: false, reason: "unconfirmed" } })) })).toBe(false)
  expect(confirmsGatherJob(add, { results: videoIds.map(videoId => ({ videoId, setVideoId: null })) })).toBe(true)
  const undo = { kind: "removeBatch", playlistId: lists.later, setVideoIds: ["entry-one", "entry-two"].filter(isSetVideoId) } as const
  expect(confirmsGatherJob(undo, { removed: 1 })).toBe(false)
  expect(confirmsGatherJob(undo, { removed: 2 })).toBe(true)
})
