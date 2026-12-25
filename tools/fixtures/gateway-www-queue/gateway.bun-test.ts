import { expect, test } from "bun:test"
import { GlobalRegistrator } from "@happy-dom/global-registrator"
import { parseQueueCard, parseQueuePanel } from "../../../src/page/parsers/www-queue"
import type { JobOf } from "../../../src/shared/contracts"
import { isPlaylistId, isVideoId } from "../../../src/shared/model/validation"
import {
  added,
  answer,
  card,
  cardCommand,
  checked,
  deferred,
  entry,
  listA,
  listB,
  menuPoint,
  noisyToast,
  panelData,
  pending,
  queueWorld,
  scrubbed,
  settle,
  succeeded,
  success,
  toastAction,
  undoOf,
  videoA,
  videoB
} from "./specimens"
import type { QueueWorld } from "./specimens"

if (typeof document === "undefined") GlobalRegistrator.register({ url: "https://www.youtube.com" })

const target = () => document.createElement("ytd-rich-item-renderer")
const editEndpoint = (playlistId: string, action: Record<string, unknown>) => ({
  commandMetadata: { webCommandMetadata: { apiUrl: "/youtubei/v1/browse/edit_playlist", sendPost: true } },
  playlistEditEndpoint: { playlistId, actions: [action], params: "IAE%3D" }
})
const kinds = (world: QueueWorld) => world.signals.map(signal => signal.kind)
function released(world: QueueWorld) {
  world.gateway.dispose()
  expect(world.listeners).toBe(0)
  expect(world.timers).toBe(0)
}
const cardMenu = (videoId = videoA): JobOf<"openCardMenu"> => ({ kind: "openCardMenu", videoId, at: menuPoint })
function queueAdd(world: QueueWorld, element: Element = target()) {
  return world.gateway.run({ kind: "queueAdd", videoId: videoA }, { target: element })
}

test("signed-out first add resolves the card's own queue command and confirms a new panel entry", async () => {
  const w = queueWorld({ signedIn: false })
  w.scripts.push(
    pending(world => {
      world.add(videoA, listA)
    })
  )
  const result = await queueAdd(w)
  expect(result).toEqual(success("queueAdd", { confirmed: true, quiet: true, undo: undoOf("entry-1") }))
  expect(w.calls.map(call => call.endpoint)).toEqual([cardCommand(videoA)])
  expect(kinds(w)).toEqual([])
  released(w)
})

test("a first add confirms when YouTube says its queue data changed, without waiting for the next check", async () => {
  const w = queueWorld({ signedIn: false })
  w.scripts.push(pending(() => undefined))
  let result: unknown
  void queueAdd(w).then(value => {
    result = value
  })
  await settle(w, 500)
  w.add(videoB, listA)
  w.panelChanged()
  await settle(w, 0)
  expect(result).toBeUndefined()
  w.add(videoA, listA)
  w.panelChanged()
  await settle(w, 0)
  expect(result).toEqual(success("queueAdd", { confirmed: true, quiet: true, undo: undoOf("entry-2") }))
  released(w)
})

test("a display-only current video does not hide the newly queued entry or its Undo identity", async () => {
  const w = queueWorld({ signedIn: false })
  w.port.panel = () => {
    if (!w.state.listId) return undefined
    const panel = panelData(w.state.listId, w.state.entries)
    return [{ ...panel, contents: [{ playlistPanelVideoRenderer: { videoId: videoB, indexText: { simpleText: "1" } } }, ...panel.contents] }]
  }
  w.scripts.push(
    pending(world => {
      world.add(videoA, listA)
    })
  )
  const result = queueAdd(w)
  await settle(w, 2_000)
  expect(await result).toEqual(success("queueAdd", { confirmed: true, quiet: true, undo: undoOf("entry-1") }))
  expect(kinds(w)).toEqual([])
  released(w)
})

test("missing account keys still add through the quiet TLPQ edit with IAE%3D", async () => {
  const w = queueWorld({ signedIn: "missing" })
  w.replace(listA, [{ videoId: videoB, setVideoId: "entry-old" }])
  w.scripts.push(pending(world => answer(added(world.add(videoA)))))
  const result = await queueAdd(w)
  expect(result).toEqual(success("queueAdd", { confirmed: true, quiet: true, undo: undoOf("entry-1") }))
  expect(w.calls.map(call => call.endpoint)).toEqual([editEndpoint(listA, { action: "ACTION_ADD_VIDEO", addedVideoId: videoA })])
  expect(JSON.stringify(w.calls[0]?.endpoint)).not.toContain("clientActions")
  released(w)
})

test("duplicate video IDs confirm only the distinct new entry", async () => {
  const w = queueWorld()
  w.replace(listA, [{ videoId: videoA, setVideoId: "entry-old" }])
  w.scripts.push(pending(world => answer(added(world.add(videoA)))))
  const result = await queueAdd(w)
  expect(result).toEqual(success("queueAdd", { confirmed: true, quiet: true, undo: undoOf("entry-1") }))
  released(w)
})

test("two adds run one at a time in the app-state lane", async () => {
  const w = queueWorld()
  w.replace(listA, [])
  w.scripts.push(
    pending(() => undefined),
    pending(world => answer(added(world.add(videoA))))
  )
  const first = queueAdd(w),
    second = queueAdd(w)
  await settle(w, 0)
  expect(w.calls.length).toBe(1)
  await settle(w, 5_000)
  expect(await first).toEqual(success("queueAdd", { confirmed: false, quiet: true }))
  expect(w.calls.length).toBe(2)
  expect(await second).toEqual(success("queueAdd", { confirmed: true, quiet: true, undo: undoOf("entry-1") }))
  released(w)
})

test("a first add that waits its turn queues the clicked video after YouTube rewrites the card's data for another", async () => {
  const command = cardCommand(videoA)
  const data = { videoId: videoA, title: { simpleText: "Queue card" }, menu: { menuRenderer: { items: [{ menuServiceItemRenderer: { serviceEndpoint: command } }] } } }
  const w = queueWorld({ signedIn: false, card: data })
  w.scripts.push(
    pending(() => undefined),
    pending((world, call) => {
      const sent = call.endpoint as ReturnType<typeof cardCommand>
      return answer(added(world.add(sent.signalServiceEndpoint.actions[0]!.addToPlaylistCommand.videoId)))
    })
  )
  const first = queueAdd(w),
    second = queueAdd(w)
  await settle(w, 0)
  expect(w.calls.length).toBe(1)

  const add = command.signalServiceEndpoint.actions[0]!.addToPlaylistCommand
  data.videoId = videoB
  add.videoId = videoB
  add.videoIds[0] = videoB
  add.onCreateListCommand.createPlaylistServiceEndpoint.videoIds[0] = videoB
  await settle(w, 5_000)

  expect(await first).toEqual(success("queueAdd", { confirmed: false, quiet: true }))
  expect(w.state.entries.map(row => row.videoId)).toEqual([videoA])
  expect(await second).toEqual(success("queueAdd", { confirmed: true, quiet: true, undo: undoOf("entry-1") }))
  released(w)
})

test("callback success without a panel effect is confirmed false with no Undo", async () => {
  const w = queueWorld()
  w.replace(listA, [])
  w.scripts.push(pending(() => answer(succeeded)))
  const result = queueAdd(w)
  await settle(w, 5_000)
  expect(await result).toEqual(success("queueAdd", { confirmed: false, quiet: true }))
  expect(w.calls.length).toBe(1)
  released(w)
})

test("YouTube's answer naming the added entry confirms the add before the queue's data shows it", async () => {
  const w = queueWorld()
  w.replace(listA, [])
  w.scripts.push(pending(() => answer(added("entry-1"))))
  expect(await queueAdd(w)).toEqual(success("queueAdd", { confirmed: true, quiet: true, undo: undoOf("entry-1") }))
  expect(w.state.entries).toEqual([])
  released(w)
  const other = queueWorld()
  other.replace(listA, [])
  other.scripts.push(pending(() => answer(added("entry-claimed", {}, videoB))))
  const result = queueAdd(other)
  await settle(other, 5_000)
  expect(await result).toEqual(success("queueAdd", { confirmed: false, quiet: true }))
  released(other)
})

test("an entry in a replaced queue list never confirms the add", async () => {
  const w = queueWorld()
  w.replace(listA, [{ videoId: videoB, setVideoId: "entry-old" }])
  w.scripts.push(
    pending(world => {
      world.replace(listB, [{ videoId: videoA, setVideoId: "entry-new" }])
    })
  )
  const result = queueAdd(w)
  await settle(w, 5_000)
  expect(await result).toEqual(success("queueAdd", { confirmed: false, quiet: true }))
  released(w)
})

test("a noisy quiet route counts its real edit, records quiet-route-noisy once and never resends", async () => {
  const w = queueWorld()
  w.replace(listA, [])
  w.scripts.push(pending(world => answer(added(world.add(videoA), { actions: [noisyToast] }))))
  const result = await queueAdd(w)
  expect(result).toEqual(success("queueAdd", { confirmed: true, quiet: false, undo: undoOf("entry-1") }))
  expect(kinds(w)).toEqual(["quiet-route-noisy"])
  expect(w.calls.length).toBe(1)
  released(w)
})

test("YouTube's own toast seen during a quiet add marks it noisy", async () => {
  const w = queueWorld()
  w.replace(listA, [])
  w.scripts.push(
    pending(world => {
      world.add(videoA)
      world.emit(toastAction)
    })
  )
  const result = await queueAdd(w)
  expect(result).toEqual(success("queueAdd", { confirmed: true, quiet: false, undo: undoOf("entry-1") }))
  expect(kinds(w)).toEqual(["quiet-route-noisy"])
  released(w)
})

test("a late callback after confirmation is cancelled and changes nothing", async () => {
  const w = queueWorld()
  w.replace(listA, [])
  const late = deferred<ReturnType<typeof answer>>()
  w.scripts.push(
    pending(world => {
      world.add(videoA)
    }, late)
  )
  const result = await queueAdd(w)
  expect(result).toEqual(success("queueAdd", { confirmed: true, quiet: true, undo: undoOf("entry-1") }))
  expect(w.state.cancels).toBe(1)
  late.resolve(answer({ status: "STATUS_FAILED" }, 409))
  await settle(w, 100)
  expect(kinds(w)).toEqual([])
  released(w)
})

test("stale targets and unrecognised cards send nothing", async () => {
  const stale = queueWorld()
  stale.state.connected = false
  expect(await queueAdd(stale)).toEqual({ ok: false, reason: "unavailable" })
  expect(stale.calls.length).toBe(0)
  released(stale)
  const plain = queueWorld({ card: { videoId: videoA, title: { simpleText: "No queue command" } } })
  expect(await queueAdd(plain)).toEqual({ ok: false, reason: "unavailable" })
  expect(plain.calls.length).toBe(0)
  expect(kinds(plain)).toEqual(["item-unrecognised"])
  released(plain)
})

test("an add from an end card, which has no card data, goes to the queue's list and needs a queue", async () => {
  const w = queueWorld()
  w.replace(listA, [{ videoId: videoB, setVideoId: "entry-old" }])
  w.scripts.push(pending(world => answer(added(world.add(videoA)))))
  const result = await w.gateway.run({ kind: "queueAdd", videoId: videoA })
  expect(result).toEqual(success("queueAdd", { confirmed: true, quiet: true, undo: undoOf("entry-1") }))
  expect(w.calls.map(call => call.endpoint)).toEqual([editEndpoint(listA, { action: "ACTION_ADD_VIDEO", addedVideoId: videoA })])
  released(w)
  const empty = queueWorld()
  expect(await empty.gateway.run({ kind: "queueAdd", videoId: videoA })).toEqual({ ok: false, reason: "unavailable" })
  expect(empty.calls.length).toBe(0)
  expect(kinds(empty)).toEqual([])
  released(empty)
})

test("an add still confirms when its entry takes three seconds to show in the queue's data", async () => {
  const w = queueWorld()
  w.replace(listA, [])
  w.scripts.push(pending(() => answer(succeeded)))
  const result = queueAdd(w)
  await settle(w, 2_900)
  expect(w.add(videoA)).toBe("entry-1")
  await settle(w, 200)
  expect(await result).toEqual(success("queueAdd", { confirmed: true, quiet: true, undo: undoOf("entry-1") }))
  expect(kinds(w)).toEqual([])
  expect(w.calls.length).toBe(1)
  released(w)
})

test("an add whose outcome is unknown is unconfirmed and is never called a timeout", async () => {
  const first = queueWorld()
  first.scripts.push(pending(() => undefined))
  const created = queueAdd(first)
  await settle(first, 5_000)
  expect(await created).toEqual(success("queueAdd", { confirmed: false, quiet: true }))
  expect(kinds(first)).toEqual([])
  released(first)
  const later = queueWorld()
  later.replace(listA, [])
  later.scripts.push(pending(() => undefined))
  const edited = queueAdd(later)
  await settle(later, 5_000)
  expect(await edited).toEqual(success("queueAdd", { confirmed: false, quiet: true }))
  expect(kinds(later)).toEqual([])
  released(later)
})

test("a refused add fails, and counts as breakage only as a refused playlist request does", async () => {
  for (const [signedIn, http, body, failure, signals] of [
    [true, 200, { status: "STATUS_FAILED" }, { status: "STATUS_FAILED" }, []],
    [true, 409, { error: { code: 409 } }, { http: 409 }, []],
    [true, 500, { error: { code: 500 } }, { http: 500 }, []],
    [true, 400, { error: { code: 400 } }, { http: 400 }, ["rejected"]],
    [true, 404, { error: { code: 404 } }, { http: 404 }, ["rejected"]],
    [true, 403, { error: { code: 403 } }, { http: 403 }, ["rejected"]],
    [false, 403, { error: { code: 403 } }, { http: 403 }, []]
  ] as const) {
    const w = queueWorld({ signedIn })
    w.replace(listA, [])
    w.scripts.push(pending(() => answer(body, http)))
    const result = queueAdd(w)
    await settle(w, 2_000)
    expect(await result).toEqual({ ok: false, reason: "failed", ...failure })
    expect(kinds(w)).toEqual([...signals])
    expect(w.calls.length).toBe(1)
    released(w)
  }
})

test("an unreadable card reports an item failure for an add and for the card menu", async () => {
  const w = queueWorld()
  w.page.values.targetData = undefined
  expect(await queueAdd(w)).toEqual({ ok: false, reason: "unavailable" })
  expect(w.signals.map(signal => [signal.job, signal.kind])).toEqual([["queueAdd", "item-unrecognised"]])
  expect(await w.gateway.run(cardMenu(), { target: target() })).toEqual({ ok: false, reason: "unavailable" })
  expect(w.signals.map(signal => [signal.job, signal.kind])).toEqual([
    ["queueAdd", "item-unrecognised"],
    ["openCardMenu", "item-unrecognised"]
  ])
  expect(w.calls).toHaveLength(0)
  expect(w.menuTargets).toEqual([])
  released(w)
})

test("a missing resolver is unavailable and a thrown hook is never resent", async () => {
  const missing = queueWorld()
  missing.state.resolver = false
  expect(await queueAdd(missing)).toEqual({ ok: false, reason: "unavailable" })
  expect(kinds(missing)).toEqual(["missing"])
  released(missing)
  const thrown = queueWorld()
  thrown.replace(listA, [])
  thrown.state.faults.add("resolve")
  const result = queueAdd(thrown)
  await settle(thrown, 5_000)
  expect(await result).toEqual(success("queueAdd", { confirmed: false, quiet: true }))
  expect(kinds(thrown)).toEqual(["threw"])
  expect(scrubbed(thrown.signals)).toBe(true)
  released(thrown)
  const actions = queueWorld()
  actions.replace(listA, [])
  actions.state.faults.add("action")
  actions.scripts.push(
    pending(world => {
      world.add(videoA)
    })
  )
  expect(await queueAdd(actions)).toEqual(success("queueAdd", { confirmed: true, quiet: true, undo: undoOf("entry-1") }))
  released(actions)
})

test("Undo removes exactly its entry quietly, refreshes that list and confirms absence", async () => {
  const w = queueWorld()
  w.replace(listA, [
    { videoId: videoA, setVideoId: "entry-1" },
    { videoId: videoA, setVideoId: "entry-2" }
  ])
  w.scripts.push(
    pending(world => {
      world.remove("entry-2")
      return answer({ status: "STATUS_SUCCEEDED" })
    }),
    pending(() => answer({}))
  )
  const result = w.gateway.run({ kind: "queueUndo", listId: listA, setVideoId: entry("entry-2") })
  await settle(w, 100)
  expect(await result).toEqual(success("queueUndo", null))
  expect(w.calls.map(call => call.endpoint)).toEqual([editEndpoint(listA, { action: "ACTION_REMOVE_VIDEO", setVideoId: "entry-2" }), { refreshPlaylistCommand: { listId: listA } }])
  expect(JSON.stringify(w.calls)).not.toContain("removedVideoId")
  expect(JSON.stringify(w.calls)).not.toContain("clientActions")
  expect(w.state.entries).toEqual([{ videoId: videoA, setVideoId: "entry-1" }])
  released(w)
})

test("Undo retries the exact entry once after it stays present, then succeeds", async () => {
  const w = queueWorld()
  w.replace(listA, [
    { videoId: videoA, setVideoId: "entry-1" },
    { videoId: videoA, setVideoId: "entry-2" }
  ])
  w.scripts.push(
    pending(() => answer({ status: "STATUS_FAILED" }, 409)),
    pending(() => answer({})),
    pending(world => {
      world.remove("entry-2")
      return answer({ status: "STATUS_SUCCEEDED" })
    }),
    pending(() => answer({}))
  )
  const result = w.gateway.run({ kind: "queueUndo", listId: listA, setVideoId: entry("entry-2") })
  await settle(w, 2_600)
  expect(await result).toEqual(success("queueUndo", null))
  expect(w.calls.length).toBe(4)
  expect(w.calls.map(call => JSON.stringify(call.endpoint)).every(text => !text.includes("removedVideoId"))).toBe(true)
  expect(w.state.entries).toEqual([{ videoId: videoA, setVideoId: "entry-1" }])
  released(w)
})

test("Undo that never takes effect fails after exactly one retry", async () => {
  const w = queueWorld()
  w.replace(listA, [{ videoId: videoA, setVideoId: "entry-2" }])
  for (let i = 0; i < 4; i++) w.scripts.push(pending(() => answer({})))
  const result = w.gateway.run({ kind: "queueUndo", listId: listA, setVideoId: entry("entry-2") })
  await settle(w, 5_000)
  expect(await result).toEqual({ ok: false, reason: "failed" })
  expect(w.calls.length).toBe(4)
  released(w)
})

test("Undo sends nothing for an unreadable panel or the same entry ID under another list", async () => {
  const unreadable = queueWorld()
  unreadable.state.readable = false
  const first = unreadable.gateway.run({ kind: "queueUndo", listId: listA, setVideoId: entry("entry-1") })
  await settle(unreadable, 2_000)
  expect(await first).toEqual({ ok: false, reason: "unavailable" })
  expect(unreadable.calls.length).toBe(0)
  released(unreadable)
  const other = queueWorld()
  other.replace(listB, [{ videoId: videoA, setVideoId: "entry-1" }])
  const second = other.gateway.run({ kind: "queueUndo", listId: listA, setVideoId: entry("entry-1") })
  await settle(other, 2_000)
  expect(await second).toEqual({ ok: false, reason: "failed" })
  expect(other.calls.length).toBe(0)
  released(other)
})

const videoC = checked(isVideoId, "queueVideoC")
const rowCommand = (videoId: string, setVideoId: string) => ({ watchEndpoint: { videoId, playlistId: listA, playlistSetVideoId: setVideoId } })
/** The queue as YouTube's panel shows it: an optional display row for the first video, each entry's row command, and the playing row. */
function playing(w: QueueWorld, at: string | null, display = false) {
  w.port.panel = () => {
    if (!w.state.listId) return undefined
    const rows = w.state.entries.map(item => ({
      playlistPanelVideoRenderer: { videoId: item.videoId, playlistSetVideoId: item.setVideoId, navigationEndpoint: rowCommand(item.videoId, item.setVideoId) }
    }))
    const contents = display ? [{ playlistPanelVideoRenderer: { videoId: videoC, indexText: { simpleText: "1" } } }, ...rows] : rows
    const currentIndex = at === null ? 0 : (display ? 1 : 0) + w.state.entries.findIndex(item => item.setVideoId === at)
    return [{ playlistId: w.state.listId, contents, currentIndex }]
  }
}
/** YouTube's answer to a move: the entry now follows its predecessor, or leads the list without one. */
const moves = pending((world, call) => {
  const action = (call.endpoint.playlistEditEndpoint as { actions: { setVideoId: string; movedSetVideoIdPredecessor?: string }[] }).actions[0]
  const moved = world.state.entries.find(item => item.setVideoId === action?.setVideoId)
  if (!action || !moved) return answer({ status: "STATUS_FAILED" })
  const rest = world.state.entries.filter(item => item !== moved)
  const at = action.movedSetVideoIdPredecessor === undefined ? 0 : rest.findIndex(item => item.setVideoId === action.movedSetVideoIdPredecessor) + 1
  world.replace(listA, [...rest.slice(0, at), moved, ...rest.slice(at)])
  return answer(succeeded)
})
const silent = pending(() => {})
const playNext = (w: QueueWorld, videoId = videoA) => w.gateway.run({ kind: "queuePlayNext", videoId })

test("an end-screen video plays right after the playing entry, ahead of the rest of the queue", async () => {
  const w = queueWorld()
  w.replace(listA, [
    { videoId: videoB, setVideoId: "entry-old-1" },
    { videoId: videoC, setVideoId: "entry-old-2" }
  ])
  playing(w, "entry-old-1")
  w.scripts.push(
    pending(world => answer(added(world.add(videoA)))),
    moves,
    silent,
    silent
  )
  const result = playNext(w)
  await settle(w, 1_000)
  expect(await result).toEqual(success("queuePlayNext", { played: true }))
  expect(w.calls.map(call => call.endpoint)).toEqual([
    editEndpoint(listA, { action: "ACTION_ADD_VIDEO", addedVideoId: videoA }),
    editEndpoint(listA, { action: "ACTION_MOVE_VIDEO_AFTER", setVideoId: "entry-1", movedSetVideoIdPredecessor: "entry-old-1" }),
    { refreshPlaylistCommand: { listId: listA } },
    rowCommand(videoA, "entry-1")
  ])
  expect(w.state.entries.map(item => item.videoId)).toEqual([videoB, videoA, videoC])
  expect(kinds(w)).toEqual([])
  released(w)
})

test("while YouTube's display row for the first video plays, the end-screen video leads the list", async () => {
  const w = queueWorld()
  w.replace(listA, [{ videoId: videoB, setVideoId: "entry-old-1" }])
  playing(w, null, true)
  w.scripts.push(
    pending(world => answer(added(world.add(videoA)))),
    moves,
    silent,
    silent
  )
  const result = playNext(w)
  await settle(w, 1_000)
  expect(await result).toEqual(success("queuePlayNext", { played: true }))
  expect(w.calls[1]?.endpoint).toEqual(editEndpoint(listA, { action: "ACTION_MOVE_VIDEO_AFTER", setVideoId: "entry-1" }))
  expect(w.state.entries.map(item => item.videoId)).toEqual([videoA, videoB])
  released(w)
})

test("an end-screen video already queued, an unknown playing entry or no queue sends nothing", async () => {
  for (const setup of [
    (w: QueueWorld) => {
      w.replace(listA, [{ videoId: videoA, setVideoId: "entry-old-1" }])
      playing(w, "entry-old-1")
    },
    (w: QueueWorld) => w.replace(listA, [{ videoId: videoB, setVideoId: "entry-old-1" }]),
    () => {}
  ]) {
    const w = queueWorld()
    setup(w)
    const result = playNext(w)
    await settle(w, 1_000)
    expect(await result).toEqual({ ok: false, reason: "unavailable" })
    expect(w.calls.length).toBe(0)
    released(w)
  }
})

test("a refused add fails, and an add whose move goes unanswered stays unconfirmed and never plays", async () => {
  const refused = queueWorld()
  refused.replace(listA, [{ videoId: videoB, setVideoId: "entry-old-1" }])
  playing(refused, "entry-old-1")
  refused.scripts.push(pending(() => answer({ status: "STATUS_FAILED" })))
  const first = playNext(refused)
  await settle(refused, 1_000)
  expect(await first).toMatchObject({ ok: false, reason: "failed" })
  expect(refused.calls.length).toBe(1)
  released(refused)
  const stuck = queueWorld()
  stuck.replace(listA, [{ videoId: videoB, setVideoId: "entry-old-1" }])
  playing(stuck, "entry-old-1")
  stuck.scripts.push(
    pending(world => answer(added(world.add(videoA)))),
    silent
  )
  const second = playNext(stuck)
  await settle(stuck, 3_000)
  expect(await second).toEqual({ ok: false, reason: "unconfirmed" })
  expect(stuck.calls.length).toBe(2)
  expect(kinds(stuck)).toEqual(["timeout"])
  released(stuck)
})

test("queueAddList sends every ID in order and confirms every occurrence", async () => {
  const w = queueWorld({ signedIn: false })
  const ids = [videoA, videoB, videoA]
  w.scripts.push(
    pending(world => {
      for (const id of ids) world.add(id, listA)
    })
  )
  const result = w.gateway.run({ kind: "queueAddList", videoIds: ids })
  await settle(w, 0)
  expect(await result).toEqual(success("queueAddList", { confirmed: true, count: 3 }))
  expect(w.calls.map(call => call.endpoint)).toEqual([
    {
      signalServiceEndpoint: {
        signal: "CLIENT_SIGNAL",
        actions: [
          {
            addToPlaylistCommand: {
              videoIds: ids,
              listType: "PLAYLIST_EDIT_LIST_TYPE_QUEUE",
              openMiniplayer: true,
              onCreateListCommand: { createPlaylistServiceEndpoint: { videoIds: ids, params: "CAQ%3D" } }
            }
          }
        ]
      }
    }
  ])
  released(w)
})

test("queueAddList reports a truthful partial count and never counts pre-existing duplicates", async () => {
  const w = queueWorld()
  w.replace(listA, [{ videoId: videoA, setVideoId: "entry-old" }])
  w.scripts.push(
    pending(world => {
      world.add(videoA)
      world.add(videoB)
    })
  )
  const result = w.gateway.run({ kind: "queueAddList", videoIds: [videoA, videoB, videoA] })
  await settle(w, 10_000)
  expect(await result).toEqual(success("queueAddList", { confirmed: false, count: 2 }))
  expect(w.calls.length).toBe(1)
  released(w)
})

test("openCardMenu clicks the targeted card's own menu outside the lane", async () => {
  const w = queueWorld()
  w.replace(listA, [])
  w.scripts.push(pending(() => undefined))
  const held = queueAdd(w)
  await settle(w, 0)
  const element = target()
  const menu = w.gateway.run(cardMenu(), { target: element })
  await settle(w, 0)
  w.openMenuPopup()
  expect(await menu).toEqual(success("openCardMenu", null))
  expect(w.menuTargets).toEqual([element])
  expect(w.menuPoints).toEqual([menuPoint])
  await settle(w, 5_000)
  await held
  w.state.menu = "missing"
  expect(await w.gateway.run(cardMenu(), { target: element })).toEqual({ ok: false, reason: "unavailable" })
  expect(kinds(w).at(-1)).toBe("item-unrecognised")
  w.state.menu = "clicked"
  const quiet = w.gateway.run(cardMenu(), { target: element })
  await settle(w, 1_000)
  expect(await quiet).toEqual({ ok: false, reason: "unconfirmed" })
  w.state.connected = false
  expect(await w.gateway.run(cardMenu(), { target: element })).toEqual({ ok: false, reason: "unavailable" })
  expect(w.menuTargets.length).toBe(3)
  released(w)
})

test("openCardMenu refuses to click a recycled renderer that now shows another video", async () => {
  const w = queueWorld()
  const element = target()
  w.page.values.targetData = card(videoB)
  expect(await w.gateway.run(cardMenu(videoA), { target: element })).toEqual({ ok: false, reason: "unavailable" })
  expect(w.signals).toEqual([])
  w.page.values.targetData = { unrelated: true }
  expect(await w.gateway.run(cardMenu(videoA), { target: element })).toEqual({ ok: false, reason: "unavailable" })
  expect(w.signals.map(signal => signal.kind)).toEqual(["item-unrecognised"])
  expect(w.menuTargets).toEqual([])
  expect(w.listeners).toBe(0)
  w.page.values.targetData = card(videoA)
  const menu = w.gateway.run(cardMenu(videoA), { target: element })
  await settle(w, 0)
  w.openMenuPopup()
  expect(await menu).toEqual(success("openCardMenu", null))
  expect(w.menuTargets).toEqual([element])
  released(w)
})

test("disposal mid-observation answers and releases every listener, timer and pending callback", async () => {
  const w = queueWorld()
  w.replace(listA, [])
  w.scripts.push(pending(() => undefined))
  const result = queueAdd(w)
  await settle(w, 150)
  w.gateway.dispose()
  expect(await result).toEqual({ ok: false, reason: "unavailable" })
  await settle(w, 2_000)
  expect(w.state.cancels).toBe(1)
  expect(w.listeners).toBe(0)
  expect(w.timers).toBe(0)
})

test("lane deadlines bound queued adds with at most one send each", async () => {
  const w = queueWorld()
  w.replace(listA, [])
  for (let i = 0; i < 6; i++) w.scripts.push(pending(() => undefined))
  const results = Array.from({ length: 6 }, () => queueAdd(w))
  await settle(w, 10_050)
  const settled = await Promise.all(results)
  expect(settled.every(result => (result.ok ? result.data.confirmed === false : result.reason === "unconfirmed"))).toBe(true)
  expect(w.calls.length).toBeLessThanOrEqual(6)
  released(w)
})

test("a play-next whose budget runs out while it waits its turn sends nothing and answers unavailable", async () => {
  const w = queueWorld()
  w.replace(listA, [{ videoId: videoB, setVideoId: "entry-old-1" }])
  playing(w, "entry-old-1")
  w.scripts.push(pending(() => undefined))
  // The list add listens for its whole budget. The play-next spent half of its own waiting for the jobs file.
  const list = w.gateway.run({ kind: "queueAddList", videoIds: [videoA] })
  const next = w.gateway.run({ kind: "queuePlayNext", videoId: videoC }, { budget: 5_000 })
  await settle(w, 10_050)
  await list
  expect(await next).toEqual({ ok: false, reason: "unavailable" })
  expect(w.calls).toHaveLength(1)
  released(w)
})

test("queue jobs stay exempt after an account change while account jobs still trip", async () => {
  const w = queueWorld()
  w.replace(listA, [])
  w.page.config.DATASYNC_ID = "different-account"
  w.scripts.push(
    pending(world => {
      world.add(videoA)
    })
  )
  expect(await queueAdd(w)).toEqual(success("queueAdd", { confirmed: true, quiet: true, undo: undoOf("entry-1") }))
  expect(await w.gateway.run({ kind: "add", playlistId: checked(isPlaylistId, "PLsynthetic"), videoId: videoA })).toEqual({ ok: false, reason: "accountChanged" })
  released(w)
})

test("panel and card parsers keep list identity, distinct entries and the card's own command", () => {
  expect(parseQueuePanel([{ playlistId: "PLnormal", contents: [] }, panelData(listA, [{ videoId: videoA, setVideoId: "entry-1" }])])).toEqual({
    listId: listA,
    entries: [{ videoId: videoA, setVideoId: entry("entry-1") }]
  })
  expect(
    parseQueuePanel([
      panelData(listA, [
        { videoId: videoA, setVideoId: "entry-1" },
        { videoId: videoB, setVideoId: "entry-1" }
      ])
    ])
  ).toBeUndefined()
  expect(
    parseQueuePanel([
      {
        playlistId: listA,
        contents: [
          {
            playlistPanelVideoRenderer: {
              videoId: videoA,
              indexText: { simpleText: "1" },
              navigationEndpoint: { watchEndpoint: { videoId: videoA, playlistId: listA } }
            }
          }
        ]
      }
    ])
  ).toBeUndefined()
  expect(parseQueueCard(card(videoA))).toEqual({ videoId: videoA, command: cardCommand(videoA) })
  expect(parseQueueCard({ ...card(videoA), videoId: videoB })).toBeUndefined()
})

test("a search card's hover toggle command is skipped for the menu's Add to queue, which YouTube honours", () => {
  const toggle = { clickTrackingParams: "toggle", ...cardCommand(videoA) }
  const searchCard = { ...card(videoA), thumbnailOverlays: [{ thumbnailOverlayToggleButtonRenderer: { isToggled: false, untoggledServiceEndpoint: toggle } }] }
  expect(parseQueueCard(searchCard)).toEqual({ videoId: videoA, command: cardCommand(videoA) })
})
