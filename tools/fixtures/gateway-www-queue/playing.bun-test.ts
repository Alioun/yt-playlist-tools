import { expect, test } from "bun:test"
import { rawPlayer, syntheticVideo } from "../../../src/page/gateway.specimens"
import { added, answer, entry, listA, listB, panelData, pending, queueWorld, settle, succeeded, videoA } from "./specimens"

function player(signedIn = true) {
  const w = queueWorld({ signedIn })
  w.add(syntheticVideo, listA)
  w.page.values.watchPlayer = rawPlayer(syntheticVideo, { localPlayback: true, playerState: 1 })
  w.port.panel = () => [{ ...panelData(w.state.listId ?? "", w.state.entries), totalVideos: w.state.entries.length, currentIndex: 0 }]
  let started = () => {}
  w.port.onPlaybackChange = changed => {
    started = changed
    return () => {
      started = () => {}
    }
  }
  const append = (allow: "duplicate" | null = null) => w.gateway.run({ kind: "playingQueue", operation: { kind: "append", playing: true, listId: listA, videoId: videoA, allow } })
  const undo = (id: string) => w.gateway.run({ kind: "playingQueue", operation: { kind: "undo", listId: listA, setVideoId: entry(id), videoId: videoA } })
  return { w, append, undo, started: () => started() }
}

test("a repeat needs confirmation, and Undo removes only the proven new entry in this list", async () => {
  const { w, append, undo } = player()
  w.add(videoA)
  expect(await append()).toMatchObject({ ok: true, data: { kind: "confirm", risk: "duplicate" } })
  expect(w.calls).toHaveLength(0)
  w.scripts.push(pending(world => answer(added(world.add(videoA)))))
  expect(await append("duplicate")).toMatchObject({ ok: true, data: { kind: "added", setVideoId: "entry-3", undo: true } })
  expect(await undo("entry-2")).toMatchObject({ ok: false })
  w.scripts.push(
    pending(world => {
      world.remove("entry-3")
      return answer(succeeded)
    }),
    pending(() => answer(succeeded))
  )
  expect(await undo("entry-3")).toMatchObject({ ok: true, data: { kind: "removed" } })
  expect(w.state.entries.map(e => e.setVideoId)).toEqual(["entry-1", "entry-2"])
  expect(w.calls[1]?.endpoint).toMatchObject({ playlistEditEndpoint: { playlistId: listA, actions: [{ action: "ACTION_REMOVE_VIDEO", setVideoId: "entry-3" }] } })
  expect(await undo("entry-3")).toMatchObject({ ok: false })
  w.gateway.dispose()
})

test("an observed new copy alone never proves this add or gives Undo", async () => {
  const { w, append, undo } = player()
  w.scripts.push(
    pending(world => {
      world.add(videoA)
      return answer(succeeded)
    })
  )
  const result = append()
  await settle(w, 6_000)
  expect(await result).toEqual({ ok: false, reason: "unconfirmed" })
  expect(await undo("entry-2")).toMatchObject({ ok: false })
  expect(w.calls).toHaveLength(1)
  w.gateway.dispose()
})

for (const change of ["started", "list", "account"] as const)
  test("Undo stops after a change to " + change, async () => {
    const { w, append, undo, started } = player()
    w.scripts.push(pending(world => answer(added(world.add(videoA)))))
    expect(await append()).toMatchObject({ ok: true, data: { undo: true } })
    if (change === "started") started()
    if (change === "list") w.state.listId = listB
    if (change === "account") w.page.config.LOGGED_IN = false
    expect(await undo("entry-2")).toMatchObject({ ok: false })
    expect(w.calls).toHaveLength(1)
    w.gateway.dispose()
  })

test("ineligible players and a changed playback state cannot receive edits", async () => {
  const { w, append } = player()
  for (const patch of [{ adActive: true }, { localPlayback: false }, { playerState: 2 }, { playerState: 3 }]) {
    w.page.values.watchPlayer = rawPlayer(syntheticVideo, { localPlayback: true, playerState: 1, ...patch })
    expect(await append()).toMatchObject({ ok: false })
  }
  expect(w.calls).toHaveLength(0)
  w.gateway.dispose()
})

test("signed-out probes require a stable session before allowing an edit", async () => {
  const { w, append } = player(false)
  const inspect = () => w.gateway.run({ kind: "playingQueue", operation: { kind: "inspect" } })
  expect(await append()).toMatchObject({ ok: false })
  expect(await inspect()).toMatchObject({ ok: true, data: { kind: "view", session: expect.stringMatching(/^[0-9a-f]{64}$/), queue: { listId: listA } } })
  w.page.config.DATASYNC_ID = "Vanother||"
  expect(await inspect()).toMatchObject({ ok: false })
  expect(await append()).toMatchObject({ ok: false })
  expect(w.calls).toHaveLength(0)
  w.gateway.dispose()
})

test("a truncated panel cannot rule out duplicates or support Undo", async () => {
  const { w, append } = player()
  w.port.panel = () => [{ ...panelData(listA, w.state.entries), totalVideos: 90, currentIndex: 0 }]
  expect(await append()).toMatchObject({ ok: true, data: { kind: "confirm", risk: "partial" } })
  expect(w.calls).toHaveLength(0)
  w.scripts.push(pending(world => answer(added(world.add(videoA)))))
  const result = await w.gateway.run({ kind: "playingQueue", operation: { kind: "append", playing: true, listId: listA, videoId: videoA, allow: "partial" } })
  expect(result).toMatchObject({ ok: true, data: { kind: "added", undo: false } })
  w.gateway.dispose()
})

test("conflicting panel and manager snapshots cannot authorize a duplicate or removal", async () => {
  const { w, append } = player()
  const first = { ...panelData(listA, [...w.state.entries]), totalVideos: 1, currentIndex: 0 }
  w.add(videoA)
  w.port.panel = () => [first, { ...panelData(listA, w.state.entries), totalVideos: 2, currentIndex: 0 }]
  expect(await append()).toMatchObject({ ok: false })
  expect(w.calls).toHaveLength(0)
  w.gateway.dispose()
})

test("a checkpoint reads the duplicate occurrence and media time only for a complete queue", async () => {
  const { w } = player()
  w.add(videoA)
  w.add(syntheticVideo)
  w.page.values.watchPlayer = rawPlayer(syntheticVideo, { localPlayback: true, playerState: 1, currentTime: 30.125 })
  let totalVideos = 3
  w.port.panel = () => [{ ...panelData(w.state.listId ?? "", w.state.entries), currentIndex: 2, totalVideos }]
  const inspect = () => w.gateway.run({ kind: "playingQueue", operation: { kind: "inspect", checkpoint: true } })
  expect(await inspect()).toMatchObject({ ok: true, data: { queue: { checkpoint: { order: [syntheticVideo, videoA, syntheticVideo], current: { index: 2, seconds: 30.125 } } } } })
  totalVideos = 4
  expect(await inspect()).toMatchObject({ ok: true, data: { queue: { complete: false, checkpoint: null } } })
  expect(w.calls).toHaveLength(0)
  w.gateway.dispose()
})

test("a player change between the panel readings cannot become a saved checkpoint", async () => {
  const { w } = player()
  let count = 0
  const panel = w.port.panel
  w.port.panel = () => {
    if (++count === 2) w.page.values.watchPlayer = rawPlayer(videoA, { localPlayback: true, playerState: 1 })
    return panel()
  }
  expect(await w.gateway.run({ kind: "playingQueue", operation: { kind: "inspect", checkpoint: true } })).toMatchObject({ ok: true, data: { queue: { checkpoint: null } } })
  expect(w.calls).toHaveLength(0)
  w.gateway.dispose()
})

test("only two complete empty readings of the same queue confirm a clear", async () => {
  const { w } = player()
  const inspect = () => w.gateway.run({ kind: "playingQueue", operation: { kind: "inspect", checkpoint: true } })
  const empty = { playlistId: listA, contents: [], totalVideos: 0 }
  for (const panels of [[], [{ ...empty, totalVideos: 1 }], [{ ...empty, continuations: [{}] }], [empty, { ...empty, playlistId: listB }]]) {
    w.port.panel = () => panels
    expect(await inspect()).toMatchObject({ ok: true, data: { queue: null } })
    expect(await inspect()).not.toHaveProperty("data.ending")
  }
  let reads = 0
  w.port.panel = () => [++reads === 1 ? empty : { ...empty, playlistId: listB }]
  expect(await inspect()).not.toHaveProperty("data.ending")
  w.port.panel = () => [empty]
  expect(await inspect()).toMatchObject({ ok: true, data: { queue: null, ending: { kind: "cleared", listId: listA } } })
  expect(await w.gateway.run({ kind: "playingQueue", operation: { kind: "inspect" } })).not.toHaveProperty("data.ending")
  w.gateway.dispose()
})

test("an ended video must be the final occurrence of a complete local queue", async () => {
  const { w } = player()
  w.add(videoA)
  w.add(syntheticVideo)
  const ended = { localEnded: true, playerState: 0, currentTime: 120, video: { paused: true, seeking: false, playbackRate: 1 } }
  w.page.values.watchPlayer = rawPlayer(syntheticVideo, ended)
  const inspect = () => w.gateway.run({ kind: "playingQueue", operation: { kind: "inspect", checkpoint: true } })
  const full = { ...panelData(listA, w.state.entries), totalVideos: 3, currentIndex: 2 }
  for (const patch of [{ currentIndex: 0 }, { totalVideos: 4 }, { isLooping: true }, { isShuffled: true }]) {
    w.port.panel = () => [{ ...full, ...patch }]
    expect(await inspect()).not.toHaveProperty("data.ending")
  }
  w.port.panel = () => [full]
  expect(await inspect()).toMatchObject({ ok: true, data: { queue: null, ending: { kind: "finished", listId: listA } } })
  for (const patch of [{ localEnded: false }, { playerState: 2 }, { adActive: true }]) {
    w.page.values.watchPlayer = rawPlayer(syntheticVideo, { ...ended, ...patch })
    expect(await inspect()).not.toHaveProperty("data.ending")
  }
  w.gateway.dispose()
})
