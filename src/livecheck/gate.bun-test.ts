import { expect, test } from "bun:test"
import { added, answer, entry, listA, panelData, pending, queueWorld, succeeded, videoA } from "../../tools/fixtures/gateway-www-queue/specimens"
import type { Job, QueueListId, SetVideoId } from "../shared/contracts"
import { isJob } from "../shared/contracts"
import type { VideoId } from "../shared/model/validation"
import { createGateway } from "../page/gateway"
import { rawPlayer, scriptedPage, syntheticVideo } from "../page/gateway.specimens"
import { musicGateway } from "../page/gateway/music"
import type { GatewayRequestPort, RequestSpec, Transport } from "../page/gateway/port"
import { queueAddEdit, queueList, queueMoveAfter, queueRefresh, queueRemoveEdit } from "../page/gateway/requests"
import { wwwGateway } from "../page/gateway/www"
import { insertEndpoint, musicWorld } from "../page/music-gateway.specimens"
import { musicRoutes } from "../page/routes/music"
import { wwwRoutes } from "../page/routes/www"
import { gateMusicPage, gateRequests, gateWwwQueue, mayQueue } from "./gate"
import type { Turn } from "./gate"

const mine = "PLmine"
const foreign = "PLforeign"
const video = "aqz-KE-bpKQ"
const turnOf = (change: Partial<Turn>): Turn => ({ job: null, route: null, grant: { playlists: [], title: null, song: null }, sent: false, ...change })
const parse = (value: unknown): Job => {
  if (!isJob(value)) throw new Error("Invalid job")
  return value
}

function requestsWorld(turn: Turn, answer?: unknown) {
  const sent: { via: Transport; spec: RequestSpec }[] = []
  const port: GatewayRequestPort = {
    has: () => true,
    send(via, spec) {
      sent.push({ via, spec })
      return answer === undefined ? { kind: "not-sent", cause: "missing" } : { kind: "pending", answer: Promise.resolve({ http: 200, body: answer }), cancel() {} }
    }
  }
  const gateway = createGateway({ site: wwwGateway(), page: scriptedPage().port, requests: gateRequests(port, wwwRoutes, () => turn) })
  return { sent, gateway }
}
const requestJobs = [
  { kind: "accountLabel" },
  { kind: "membership", videoId: video },
  { kind: "playlists" },
  { kind: "add", playlistId: mine, videoId: video },
  { kind: "remove", playlistId: mine, videoId: video },
  { kind: "addBatch", playlistId: mine, videoIds: [video] },
  { kind: "removeBatch", playlistId: mine, setVideoIds: ["SET"] },
  { kind: "create", title: "Mine", privacy: "PRIVATE" },
  { kind: "channelOf", videoId: video },
  { kind: "resolveChannel", input: "@handle" }
].map(parse)

test("a forced request route is the only one the product's gateway can use", async () => {
  for (const job of requestJobs) {
    const vias = wwwRoutes[job.kind].flatMap(route => (route.kind === "request" ? [route] : []))
    for (const route of vias) {
      const { sent, gateway } = requestsWorld(turnOf({ job, route: route.id, grant: { playlists: [mine], title: "Mine", song: null } }))
      await gateway.run(job)
      expect(new Set(sent.map(call => call.via))).toEqual(new Set([route.via]))
    }
    const { sent, gateway } = requestsWorld(turnOf({ job, grant: { playlists: [mine], title: "Mine", song: null } }))
    await gateway.run(job)
    expect(new Set(sent.map(call => call.via))).toEqual(new Set(vias.map(route => route.via)))
  }
})

test("a write outside the grant never reaches YouTube", async () => {
  const grant = { playlists: [mine], title: "Mine", song: null }
  const refused = [
    { kind: "add", playlistId: foreign, videoId: video },
    { kind: "remove", playlistId: foreign, videoId: video },
    { kind: "addBatch", playlistId: "WL", videoIds: [video] },
    { kind: "removeBatch", playlistId: foreign, setVideoIds: ["SET"] },
    { kind: "create", title: "Another title", privacy: "PRIVATE" },
    { kind: "create", title: "Mine", privacy: "PUBLIC" }
  ].map(parse)
  for (const job of refused) {
    const turn = turnOf({ job, grant })
    const { sent, gateway } = requestsWorld(turn, {})
    expect((await gateway.run(job)).ok).toBe(false)
    expect(sent).toEqual([])
    expect(turn.sent).toBe(false)
  }
})

test("a write counts as sent once YouTube may have it, and a read never does", async () => {
  for (const [job, expected] of [
    [parse({ kind: "add", playlistId: mine, videoId: video }), true],
    [parse({ kind: "membership", videoId: video }), false]
  ] as const) {
    const turn = turnOf({ job, grant: { playlists: [mine], title: null, song: null } })
    await requestsWorld(turn, {}).gateway.run(job)
    expect(turn.sent).toBe(expected)
  }
})

test("queue commands reach the temporary queue list alone", () => {
  const list = "TLPQqueue" as QueueListId
  const setVideoId = "SET" as SetVideoId
  const id = video as VideoId
  for (const { endpoint } of [
    queueAddEdit(list, id),
    queueRemoveEdit(list, setVideoId),
    queueMoveAfter(list, setVideoId, null),
    queueRefresh(list),
    queueList([id], "existing"),
    queueList([id], "miniplayer"),
    queueList([id], "watch")
  ])
    expect(mayQueue(endpoint)).toBe(true)
  // Not every temporary playlist is the play queue.
  for (const other of [foreign, "TLGGsomebody"] as QueueListId[]) {
    for (const { endpoint } of [queueAddEdit(other, id), queueRemoveEdit(other, setVideoId), queueMoveAfter(other, setVideoId, null), queueRefresh(other)]) expect(mayQueue(endpoint)).toBe(false)
  }
  expect(mayQueue({})).toBe(false)
  expect(mayQueue({ deletePlaylistEndpoint: { playlistId: mine } })).toBe(false)
  expect(mayQueue({ watchEndpoint: { playlistId: "TLPQqueue" }, playlistEditEndpoint: { playlistId: foreign } })).toBe(false)
})

function playing(signedIn: boolean) {
  const world = queueWorld({ signedIn })
  world.page.values.watchPlayer = rawPlayer(syntheticVideo, { localPlayback: true, playerState: 1 })
  world.port.watchToken = () => "media"
  world.port.onPlaybackChange = () => () => {}
  world.port.panel = () => {
    const { listId, entries } = world.state
    return listId ? [{ ...panelData(listId, entries), currentIndex: 0, totalVideos: entries.length }] : [{}, {}, undefined, null]
  }
  const gateway = createGateway({
    site: wwwGateway(gateWwwQueue(world.port)),
    page: world.page.port,
    requests: { has: () => false, send: () => ({ kind: "not-sent", cause: "missing" }) },
    clock: world.clock
  })
  return { world, run: (operation: unknown) => gateway.run(parse({ kind: "playingQueue", operation })) }
}

test("every command the playing queue's edits send passes for the play queue, and no other list can take its place", async () => {
  const signedIn = playing(true)
  signedIn.world.add(syntheticVideo, listA)
  signedIn.world.scripts.push(
    pending(world => answer(added(world.add(videoA)))),
    pending(world => {
      world.remove("entry-2")
      return answer(succeeded)
    }),
    pending(() => answer(succeeded))
  )
  expect(await signedIn.run({ kind: "append", listId: listA, playing: true, videoId: videoA, allow: null })).toMatchObject({ ok: true, data: { kind: "added", undo: true } })
  expect(await signedIn.run({ kind: "undo", listId: listA, videoId: videoA, setVideoId: entry("entry-2") })).toMatchObject({ ok: true, data: { kind: "removed" } })

  const signedOut = playing(false)
  signedOut.world.scripts.push(
    pending(world => {
      world.add(syntheticVideo, listA)
      world.add(videoA)
      return answer(succeeded)
    })
  )
  await signedOut.run({ kind: "inspect" })
  expect(await signedOut.run({ kind: "create", player: "media", current: syntheticVideo, videoId: videoA, allow: null })).toMatchObject({ ok: true, data: { kind: "observed" } })

  const sent = [...signedIn.world.calls, ...signedOut.world.calls].map(call => JSON.stringify(call.endpoint))
  expect(sent.length).toBeGreaterThanOrEqual(3)
  for (const command of sent) {
    expect(mayQueue(JSON.parse(command))).toBe(true)
    for (const other of [foreign, "WL", "TLGGsomebody"]) {
      const moved = command.replaceAll(listA, other).replaceAll("PLAYLIST_EDIT_LIST_TYPE_QUEUE", other)
      expect(moved).not.toBe(command)
      expect(mayQueue(JSON.parse(moved))).toBe(false)
    }
  }
})

test("a refused queue command never reaches YouTube's resolver", async () => {
  const { port, calls } = queueWorld()
  const context = { check: () => null, notice() {}, observe() {} }
  const sent = await gateWwwQueue(port).resolve(queueAddEdit(foreign as QueueListId, videoA).endpoint, context)
  expect(sent.kind).toBe("blocked")
  expect(calls).toEqual([])
})

function music(turn: Turn, original: string[] = []) {
  const world = musicWorld()
  const gateway = createGateway({ site: musicGateway(gateMusicPage(world.port, musicRoutes, () => turn, new Set(original))), page: world.page.port, clock: world.clock, now: () => world.clock.now() })
  async function run(value: unknown) {
    const job = parse(value)
    Object.assign(turn, { job })
    const pending = gateway.run(job)
    let done = false
    void pending.finally(() => (done = true))
    for (let step = 0; step < 200 && !done; step++) {
      world.clock.advance(100)
      for (let i = 0; i < 40; i++) await Promise.resolve()
    }
    return pending
  }
  return { world, run }
}

test("a forced YouTube Music route is the only handler the insert uses", async () => {
  for (const [route, call] of [
    ["music-menu-item.queueInsert", "menuItem"],
    ["music-replay.queueInsert", "fetchQueue"]
  ] as const) {
    const { world, run } = music(turnOf({ route }))
    const result = await run({ kind: "queueInsert", endpoint: insertEndpoint("end"), position: "end" })
    expect(result).toMatchObject({ ok: true, route })
    expect(world.calls.map(entry => entry.kind)).toContain(call)
    expect(world.calls.map(entry => entry.kind)).not.toContain(call === "menuItem" ? "fetchQueue" : "menuItem")
  }
})

test("queue entries the page had before the run can't be removed or moved", async () => {
  const before = musicWorld().ids().map(String)
  const { world, run } = music(turnOf({}), before)
  const count = world.ids().length
  expect((await run({ kind: "queueRemove", id: 2 })).ok).toBe(false)
  expect((await run({ kind: "queueMove", id: 3, to: "next" })).ok).toBe(false)
  expect(world.calls.filter(call => call.kind === "remove" || call.kind === "drop")).toEqual([])
  const added = await run({ kind: "queueInsert", endpoint: insertEndpoint("end"), position: "end" })
  expect(world.ids().length).toBe(count + 1)
  const id = added.ok && "ids" in (added.data as object) ? (added.data as { ids: unknown[] }).ids[0] : undefined
  expect((await run({ kind: "queueRemove", id })).ok).toBe(true)
  expect(world.ids().map(String)).toEqual(before)
})

test("a like reaches the run's own song alone", async () => {
  const like = (videoId: string) => ({ kind: "like", endpoint: { likeEndpoint: { status: "LIKE", target: { videoId } } } })
  const { world, run } = music(turnOf({ grant: { playlists: [], title: null, song: video } }))
  expect((await run(like("somebodyels"))).ok).toBe(false)
  expect(world.calls.filter(call => call.kind === "service")).toEqual([])
  expect((await run(like(video))).ok).toBe(true)
  expect(world.calls.filter(call => call.kind === "service").length).toBe(1)
})
