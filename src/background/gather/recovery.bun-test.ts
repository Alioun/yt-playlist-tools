import { expect, test } from "bun:test"
import { accounts, fact, lists, no, ok } from "../../../tools/fixtures/add-flow/harness"
import { gatherFixture, later, normalWindow, video, watch } from "../../../tools/fixtures/gather-controller/harness"
import { a } from "../../../tools/fixtures/tabs/harness"
import { createGather } from "./gather"

const serving = { tabId: 1, acct: a, playlist: later, title: "Watch later" }
const automatic = { windowId: 1, tabIds: [10, 11, 12], serving }
function playlist() {
  const f = gatherFixture({ settings: { to: "playlist" } })
  f.window.open(10, watch(video(1)), "One")
  f.window.open(11, watch(video(2)), "Two")
  f.yt.tab(2, a)
  return f
}

test("a replacement serving tab repeats membership and adds only its own confirmed absences", async () => {
  const f = playlist()
  const gather = createGather({ ...f.ports(), candidates: async () => [1, 2] })
  f.yt.script.addBatch.push(() => {
    f.yt.put(a, later, video(1))
    return fact<"addBatch">("not-sent")
  })
  expect(await gather.now(normalWindow)).toMatchObject({ kind: "playlist", saved: 1, already: 1, closed: 2 })
  expect(f.yt.calls.filter(call => call.lane.startsWith("tab 2")).map(call => call.job.kind)).toEqual(["membership", "membership", "addBatch"])
  expect(f.yt.entries(a, later).map(row => row.video)).toEqual([video(1), video(2)])
})

test("a replacement rechecks the whole playlist even if the first tab found one video present", async () => {
  const f = playlist()
  const gather = createGather({ ...f.ports(), candidates: async () => [1, 2] })
  f.yt.put(a, later, video(1))
  f.yt.script.addBatch.push(() => fact<"addBatch">("not-sent"))
  expect(await gather.now(normalWindow)).toMatchObject({ kind: "playlist", saved: 1, already: 1, closed: 2 })
  expect(f.yt.calls.filter(call => call.lane.startsWith("tab 2")).map(call => call.job.kind)).toEqual(["membership", "membership", "addBatch"])
  expect(f.yt.entries(a, later).map(row => row.video)).toEqual([video(1), video(2)])
  expect((await gather.last("normal")).history).toHaveLength(1)
})

test("an entirely present playlist needs no replacement tab", async () => {
  const f = playlist()
  const gather = createGather({ ...f.ports(), candidates: async () => [1, 2] })
  f.yt.put(a, later, video(1))
  f.yt.put(a, later, video(2))
  expect(await gather.now(normalWindow)).toMatchObject({ already: 2, closed: 2 })
  expect(f.yt.count("membership")).toBe(2)
  expect(f.yt.count("addBatch")).toBe(0)
})

test("a different account cannot take over a refused dispatch", async () => {
  const f = playlist()
  f.yt.tab(2, accounts.b)
  const gather = createGather({ ...f.ports(), candidates: async () => [1, 2] })
  f.yt.script.membership.push(() => fact<"membership">("account-refused"))
  expect(await gather.now(normalWindow)).toMatchObject({ saved: 0, closed: 0 })
  expect(f.yt.count("addBatch")).toBe(0)
})

test.each([
  ["changed account", [no<"membership">("accountChanged")]],
  ["answers with something Perchling can't read", [no<"membership">("unavailable"), no<"membership">("unavailable")]]
])("a first tab that %s hands an unsent batch to the next tab (YT-GT-20)", async (_name, answers) => {
  const f = playlist()
  const gather = createGather({ ...f.ports(), candidates: async () => [1, 2] })
  // After an account change the tab sends nothing more, so its second read never leaves.
  f.yt.script.membership.push(...answers.map(answer => () => answer))
  expect(await gather.now(normalWindow)).toMatchObject({ kind: "playlist", saved: 2, already: 0, closed: 2 })
  expect(f.yt.calls.filter(call => call.job.kind === "addBatch").map(call => call.lane.slice(0, 5))).toEqual(["tab 2"])
  expect(f.yt.calls.filter(call => call.lane.startsWith("tab 2")).map(call => call.job.kind)).toEqual(["membership", "membership", "addBatch"])
})

test.each(["accountChanged", "unavailable"] as const)("a batch that may have reached YouTube stays with its tab after %s", async reason => {
  const f = playlist()
  const gather = createGather({ ...f.ports(), candidates: async () => [1, 2] })
  f.yt.script.addBatch.push(() => no<"addBatch">(reason))
  expect(await gather.now(normalWindow)).toMatchObject({ saved: 0, closed: 0 })
  expect(f.yt.count("addBatch")).toBe(1)
})

test("a tab found on another account hands the batch to the next tab", async () => {
  const f = playlist()
  f.yt.tab(1, accounts.b)
  const gather = createGather({ ...f.ports(), candidates: async () => [1, 2] })
  expect(await gather.now(normalWindow)).toMatchObject({ saved: 2, closed: 2 })
  expect(f.yt.entries(accounts.b, later)).toEqual([])
})

test("a playlist changed during membership prevents dispatch and closure", async () => {
  const f = playlist()
  let current = true
  const gather = createGather({ ...f.ports(), current: async () => current })
  f.yt.script.membership.push(() => {
    current = false
    return undefined
  })
  expect(await gather.now(normalWindow)).toMatchObject({ saved: 0, closed: 0 })
  expect(f.yt.count("addBatch")).toBe(0)
})

test("a lost reply leaves sources for review across automatic runs and worker restarts", async () => {
  const f = playlist()
  const gather = createGather({ ...f.ports(), candidates: async () => [1, 2] })
  f.yt.script.addBatch.push(() => {
    f.yt.put(a, later, video(1))
    return no<"addBatch">("unconfirmed")
  })
  const failed = await gather.automatic(automatic)
  expect(failed).toMatchObject({
    saved: 0,
    closed: 0,
    undo: null,
    retry: true,
    failed: [
      { video: video(1), membership: "present" },
      { video: video(2), membership: "absent" }
    ]
  })
  expect(f.yt.count("addBatch")).toBe(1)
  expect(await gather.review(normalWindow)).toMatchObject({ id: failed.id, retry: true })
  f.window.open(12, watch(video(3)), "Three")
  expect(await gather.automatic(automatic)).toMatchObject({ saved: 1, closed: 1 })
  expect(await gather.review(normalWindow)).toMatchObject({ id: failed.id, retry: true })
  expect(f.window.removed()).toEqual([12])
  expect(f.yt.count("addBatch")).toBe(2)
  gather.dispose()
  const restarted = f.restart()
  expect(await restarted.automatic(automatic)).toMatchObject({ kind: "no-videos" })
  expect(await restarted.review({ ...normalWindow, windowId: 2 })).toBeNull()
  expect(await restarted.review({ ...normalWindow, incognito: true })).toBeNull()
  const review = await restarted.review(normalWindow)
  expect(review).toMatchObject({
    id: failed.id,
    retry: true,
    failed: [
      { video: video(1), membership: "present" },
      { video: video(2), membership: "absent" }
    ]
  })
  if (!review) throw Error("Missing review")
  expect(f.yt.count("addBatch")).toBe(2)
  f.window.navigate(10, watch(video(4)))
  const retried = await restarted.retry(review.id, normalWindow)
  expect(retried).toMatchObject({ saved: 1, already: 1, closed: 1, navigated: 1 })
  expect(f.window.removed()).toEqual([12, 11])
  if (retried.kind !== "playlist" || !retried.undo) throw Error("Missing Undo")
  expect(await restarted.review(normalWindow)).toBeNull()
  expect(await f.restart().review(normalWindow)).toBeNull()
  await restarted.undo(retried.undo, normalWindow)
  expect(f.yt.entries(a, later).map(row => row.video)).toEqual([video(1), video(3)])
})

test("the original retry action survives a worker restart only for its account, playlist and window", async () => {
  const f = playlist()
  f.yt.script.addBatch.push(() => no<"addBatch">("unconfirmed"))
  const failed = await f.gather.now(normalWindow)
  f.gather.dispose()
  for (const [acct, playlist] of [
    [accounts.b, later],
    [a, lists.old]
  ] as const) {
    const other = createGather({ ...f.ports(), target: async () => ({ kind: "playlist", acct, playlist, title: "Other" }) })
    expect(await other.review(normalWindow)).toBeNull()
    expect(await other.retry(failed.id, normalWindow)).toMatchObject({ kind: "unavailable" })
  }
  const restarted = f.restart()
  expect(await restarted.retry(failed.id, { ...normalWindow, windowId: 2 })).toMatchObject({ kind: "unavailable" })
  expect(await restarted.retry(failed.id, { ...normalWindow, incognito: true })).toMatchObject({ kind: "unavailable" })
  expect(f.yt.count("addBatch")).toBe(1)
  expect(await restarted.retry(failed.id, normalWindow)).toMatchObject({ saved: 2, closed: 2 })
  expect(f.tabs.stored().recentAdds).toMatchObject([
    {
      videos: [
        { id: video(1), title: "One" },
        { id: video(2), title: "Two" }
      ]
    }
  ])
  expect(await restarted.retry(failed.id, normalWindow)).toMatchObject({ kind: "unavailable" })
  expect(f.yt.count("addBatch")).toBe(2)
})

test("resolving the newer review still leaves the older one available after the recent results expire", async () => {
  const f = playlist()
  f.yt.script.addBatch.push(
    () => no<"addBatch">("unconfirmed"),
    () => no<"addBatch">("unconfirmed")
  )
  const first = await f.gather.automatic({ ...automatic, tabIds: [10] })
  const second = await f.gather.automatic({ ...automatic, tabIds: [11] })
  for (let i = 0; i < 6; i++) expect(await f.gather.automatic(automatic)).toMatchObject({ kind: "no-videos" })
  expect(await f.gather.review(normalWindow)).toMatchObject({ id: second.id })
  expect(await f.gather.retry(second.id, normalWindow)).toMatchObject({ saved: 1, closed: 1 })
  expect(f.window.removed()).toEqual([11])
  const restarted = f.restart()
  expect(await restarted.review(normalWindow)).toMatchObject({ id: first.id })
  expect(await restarted.retry(first.id, normalWindow)).toMatchObject({ saved: 1, closed: 1 })
  expect(f.window.removed()).toEqual([11, 10])
  expect(await restarted.review(normalWindow)).toBeNull()
})

test("gathering a new video in the same tab preserves the previous video's review", async () => {
  const f = playlist()
  const job = { ...automatic, tabIds: [10] }
  f.yt.script.addBatch.push(() => no<"addBatch">("unconfirmed"))
  const first = await f.gather.automatic(job)
  f.window.navigate(10, watch(video(3)))
  expect(await f.gather.automatic(job)).toMatchObject({ saved: 1, closed: 1 })
  const restarted = f.restart()
  expect(await restarted.review(normalWindow)).toMatchObject({ id: first.id, failed: [{ video: video(1) }] })
  f.window.open(12, watch(video(1)), "One again")
  expect(await restarted.automatic({ ...job, tabIds: [12] })).toMatchObject({ kind: "no-videos" })
  expect(f.window.removed()).toEqual([10])
})

for (const restart of [false, true]) {
  test(`Try again acts only on the failed videos shown in the review ${restart ? "after restart" : "in the same worker"}`, async () => {
    const f = playlist()
    f.yt.script.membership.push(() => fact<"membership">("unreadable"))
    f.yt.script.addBatch.push(() => no<"addBatch">("unconfirmed"))
    const failed = await f.gather.now(normalWindow)
    if (failed.kind !== "playlist") throw Error("Missing playlist result")
    expect(failed.failed).toHaveLength(2)
    const gather = restart ? f.restart() : f.gather
    const review = await gather.review(normalWindow)
    if (review?.kind !== "playlist") throw Error("Missing review")
    expect(review.failed).toHaveLength(1)
    expect(await gather.retry(review.id, normalWindow)).toMatchObject({ saved: 1, closed: 1 })
    expect(f.yt.entries(a, later).map(row => row.video)).toEqual(review.failed.map(row => row.video))
    expect(f.window.removed()).toHaveLength(1)
  })
}

test("a second retry uses the review left by a failed delivery, even in the original worker", async () => {
  const f = playlist()
  f.yt.script.addBatch.push(
    () => no<"addBatch">("unconfirmed"),
    () => fact<"addBatch">("not-sent")
  )
  const first = await f.gather.now(normalWindow)
  f.yt.script.membership.push(() => fact<"membership">("unreadable"))
  await f.gather.retry(first.id, normalWindow)
  const review = await f.gather.review(normalWindow)
  if (review?.kind !== "playlist") throw Error("Missing review")
  expect(review.failed).toEqual([{ video: video(2), failure: "unconfirmed", membership: "unverified" }])
  expect(await f.gather.retry(review.id, normalWindow)).toMatchObject({ saved: 1, closed: 1 })
  expect(f.window.removed()).toEqual([11])
  expect(await f.gather.review(normalWindow)).toMatchObject({ id: first.id })
})

test("a lost reply with no saved review does not promise a retry", async () => {
  const f = playlist()
  const change = f.tabs.session.change
  f.tabs.session.change = async request =>
    request.edits.some(edit => edit.kind === "gather-review" && edit.pending.some(row => row.attempt)) ? { kind: "failed", applied: false, error: Error("Review not saved") } : change(request)
  f.yt.script.addBatch.push(() => no<"addBatch">("unconfirmed"))
  expect(await f.gather.now(normalWindow)).toMatchObject({ saved: 0, closed: 0, retry: false })
  expect(await f.gather.review(normalWindow)).toBeNull()
  expect(await f.restart().automatic(automatic)).toMatchObject({ kind: "no-videos" })
})

test("an unrecognised per-video reply stops later playlist batches", async () => {
  const f = playlist()
  for (let id = 3; id <= 51; id++) f.window.open(10 + id, watch(video(id)), String(id))
  f.yt.script.addBatch.push(call => ok<"addBatch">({ results: call.job.videoIds.map(videoId => ({ videoId, failure: { ok: false, reason: "unavailable" } })) }))
  const result = await f.gather.now(normalWindow)
  expect(f.yt.count("addBatch")).toBe(1)
  expect(result).toMatchObject({ saved: 0, closed: 0 })
  if (result.kind !== "playlist") throw Error("Missing playlist result")
  expect(result.failed.filter(row => row.membership === "absent")).toHaveLength(50)
  expect(result.failed.at(-1)).toMatchObject({ failure: "not-sent" })
})

test("Try again sends nothing without an explicit membership answer for the chosen playlist", async () => {
  const f = playlist()
  f.yt.script.addBatch.push(() => no<"addBatch">("unconfirmed"))
  const failed = await f.gather.now(normalWindow)
  f.yt.script.membership.push(
    () => ok<"membership">([]),
    () => fact<"membership">("unreadable")
  )
  expect(await f.gather.retry(failed.id, normalWindow)).toMatchObject({ saved: 0, closed: 0 })
  expect(f.yt.count("addBatch")).toBe(1)
})

test("an entirely refused batch skips only those videos on the next automatic gather", async () => {
  const f = playlist()
  f.yt.script.addBatch.push(call => ({ kind: "observed", results: call.job.videoIds.map(videoId => ({ videoId, fact: "refused" })) }))
  expect(await f.gather.automatic(automatic)).toMatchObject({ saved: 0, closed: 0, undo: null })
  f.window.open(12, watch(video(3)), "Three")
  expect(await f.restart().automatic(automatic)).toMatchObject({ saved: 1, closed: 1 })
  expect(f.window.removed()).toEqual([12])
  expect(f.yt.entries(a, later).map(row => row.video)).toEqual([video(3)])
})

test("a partial Undo rechecks outstanding entries and reopens only once after a new gather", async () => {
  const f = playlist()
  const first = await f.gather.now(normalWindow)
  if (first.kind !== "playlist" || !first.undo) throw Error("Missing Undo")
  f.yt.script.removeBatch.push(() => ok<"removeBatch">({ removed: 1 }))
  expect(await f.gather.undo(first.undo, normalWindow)).toEqual({ kind: "undo-failed" })
  expect(f.window.created()).toHaveLength(0)
  f.window.open(12, watch(video(3)), "Three")
  expect(await f.gather.now(normalWindow)).toMatchObject({ saved: 1 })
  f.yt.script.membership.push(() => ok<"membership">([{ id: later, contains: false, title: "Watch later" }]))
  expect(await f.gather.undo(first.undo, normalWindow)).toEqual({ kind: "undone", reopened: 2 })
  expect(f.yt.calls.flatMap(({ job }) => (job.kind === "removeBatch" ? [job.setVideoIds.length] : []))).toEqual([2, 1])
  expect(await f.gather.undo(first.undo, normalWindow)).toEqual({ kind: "expired" })
  expect(f.window.created()).toHaveLength(2)
})

test("the account cooldown stops automatic work until the next eligible gather", async () => {
  const f = playlist()
  f.yt.script.membership.push(() => no<"membership">("failed", 429))
  expect(await f.gather.automatic(automatic)).toMatchObject({ saved: 0, closed: 0 })
  f.yt.advance(59_999)
  expect(await f.gather.automatic(automatic)).toMatchObject({ saved: 0, closed: 0 })
  expect(f.yt.count("membership")).toBe(1)
  expect(f.yt.count("addBatch")).toBe(0)
  f.yt.advance(1)
  expect(await f.gather.automatic(automatic)).toMatchObject({ saved: 2, closed: 2 })
  expect(f.yt.count("membership")).toBe(3)
})

test("YouTube's per-video refusals survive without Undo and a replacement tab cannot clear them", async () => {
  const f = playlist()
  f.yt.script.addBatch.push(call => ok<"addBatch">({ results: call.job.videoIds.map(videoId => ({ videoId, failure: { ok: false, reason: "failed", status: "STATUS_VIDEO_UNAVAILABLE" } })) }))
  expect(await f.gather.automatic(automatic)).toMatchObject({ saved: 0, closed: 0, undo: null, failed: [{ failure: "refused" }, { failure: "refused" }] })
  expect(await f.restart().automatic({ ...automatic, serving: { ...serving, tabId: 2 } })).toMatchObject({ kind: "no-videos" })
  expect(f.yt.count("addBatch")).toBe(1)
})

test("a worker that starts during delivery cannot close or resend pending videos", async () => {
  const f = playlist()
  f.yt.block("addBatch")
  const attempt = f.gather.automatic(automatic)
  await f.drive(new Promise(resolve => setTimeout(resolve, 0)))
  expect(f.yt.count("addBatch")).toBe(1)
  try {
    expect(await f.restart().automatic(automatic)).toMatchObject({ kind: "no-videos" })
    expect(f.window.removed()).toEqual([])
  } finally {
    f.yt.open()
    await attempt
  }
})

test("a second window already waiting for the same video cannot replay a lost write", async () => {
  const f = playlist()
  f.window.open(30, watch(video(1)), "One", { windowId: 3 })
  f.yt.block("addBatch")
  f.yt.script.addBatch.push(() => no<"addBatch">("unconfirmed"))
  const first = f.gather.automatic({ ...automatic, tabIds: [10] })
  await f.drive(new Promise(resolve => setTimeout(resolve, 0)))
  const second = f.gather.automatic({ ...automatic, windowId: 3, tabIds: [30] })
  await f.drive(new Promise(resolve => setTimeout(resolve, 0)))
  f.yt.open()
  await Promise.all([first, second])
  expect(f.yt.count("addBatch")).toBe(1)
  expect(f.window.removed()).toEqual([])
})

test("a partial queue leaves all sources open and the next destination confirms its own list", async () => {
  const f = gatherFixture({ settings: { to: "queue" } })
  for (const id of [1, 2, 3]) f.window.open(10 + id, watch(video(id)), String(id))
  const destinations: number[] = []
  f.tabs.hooks.run = async (id, invocation) => {
    destinations.push(id)
    const count = invocation.job.kind === "queueAddList" ? invocation.job.videoIds.length : 0
    return f.ok({ confirmed: destinations.length > 1, count: destinations.length > 1 ? count : 1 })
  }
  expect(await f.drive(f.gather.now(normalWindow))).toMatchObject({ outcome: "not-confirmed", closed: 0 })
  expect(f.window.removed()).toEqual([])
  f.window.navigate(101, "https://www.youtube.com/")
  expect(await f.drive(f.gather.now(normalWindow))).toMatchObject({ outcome: "confirmed", closed: 3 })
  expect(destinations).toEqual([101, 102])
})

test("one loaded video needs no queue command", async () => {
  const f = gatherFixture({ settings: { to: "queue" } })
  f.window.open(10, watch(video(1)), "One")
  expect(await f.drive(f.gather.now(normalWindow))).toMatchObject({ kind: "queue", outcome: "confirmed", closed: 1 })
  expect(f.tabs.calls.filter(call => call.kind === "run")).toEqual([])
})
