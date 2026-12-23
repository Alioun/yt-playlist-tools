import { expect, test } from "bun:test"
import type { QueueListId, SetVideoId } from "../shared/contracts"
import type { QueueEdit } from "../shared/contracts/playing-queue"
import type { QueueAction, QueueProbe, QueueReply } from "../shared/contracts/queue-routing"
import type { AccountKey, VideoId } from "../shared/model"
import { queueLink } from "../shared/rules/playing-queue"
import { createPlayingQueue, sameViewer } from "./playing-queue"
import { sameQueueContext } from "./compose/playing-queue"

const current = "synthetic01" as VideoId
const video = "synthetic02" as VideoId
const account = "syntheticaccount" as AccountKey
const listId = "TLPQtest" as QueueListId
function player(document: string, playing = true): QueueProbe {
  return { document, acct: account, view: { kind: "view", session: null, queue: { videoId: current, current: null, playing, listId, complete: true, entries: [], title: document } } }
}
function setup() {
  const tabs = new Map<number, QueueProbe | null>([
    [0, { ...player("source"), view: { kind: "view", session: null, queue: null } }],
    [1, player("first")]
  ])
  const writes: [number, QueueEdit][] = []
  const source = { tabId: 0, incognito: false }
  const state = {
    valid: true,
    async write(id: number, edit: QueueEdit): Promise<QueueReply> {
      const queue = tabs.get(id)?.view.queue
      if (!queue || edit.kind !== "append") return { kind: "changed" }
      const setVideoId = String(writes.length) as SetVideoId
      queue.entries.push({ setVideoId, videoId: edit.videoId })
      return { kind: "added", setVideoId, undo: true }
    }
  }
  const controller = createPlayingQueue({
    after: () => () => {},
    candidates: async () => Array.from(tabs.keys(), tabId => ({ tabId, windowId: tabId + 1, tab: tabId + 4 })),
    probe: async (_, id, token) => (token && !state.valid ? null : (tabs.get(id) ?? null)),
    edit: async (_, id, document, edit) => {
      if (tabs.get(id)?.document !== document) return { kind: "changed" }
      writes.push([id, edit])
      return state.write(id, edit)
    }
  })
  const run = (action: QueueAction = "start", videoId = video, token = "request") => controller.request(source, { token, videoId, action })
  return { tabs, writes, state, run, controller }
}

function standalone(id: string): QueueProbe {
  return {
    document: id,
    acct: null,
    view: { kind: "view", queue: null, session: "a".repeat(64), standalone: { listId: null, player: id, videoId: current, playing: true, title: id } }
  }
}
function signedOut() {
  const world = setup()
  world.tabs.set(0, { document: "source", acct: null, view: { kind: "view", session: "a".repeat(64), queue: null } })
  world.tabs.set(1, standalone("one"))
  return world
}
test("create once on a lone watch player and recheck only the observed queue without offering Undo", async () => {
  const { tabs, run, writes, state } = signedOut()
  state.write = async () => {
    const queued = player("one")
    queued.acct = null
    queued.view.session = "a".repeat(64)
    queued.view.queue?.entries.push({ videoId: video, setVideoId: "entry" as SetVideoId })
    tabs.set(1, queued)
    return { kind: "observed", listId }
  }
  const result = { kind: "uncertain", present: true } as const
  expect(await Promise.all([run(), run()])).toEqual([result, result])
  expect(await run("check")).toEqual(result)
  const queue = tabs.get(1)?.view.queue
  if (!queue) throw Error()
  queue.listId = "TLPQchanged" as QueueListId
  expect(await run("check")).toEqual({ kind: "uncertain", present: false })
  expect(await run("undo")).toEqual({ kind: "changed" })
  expect(writes).toEqual([[1, { kind: "create", current, player: "one", videoId: video, allow: null }]])
})
test("playing queues win and paused queues require a choice beside playing videos", async () => {
  for (const playing of [true, false]) {
    const { tabs, run, writes } = signedOut()
    const queued = player("two", playing)
    queued.acct = null
    queued.view.session = "a".repeat(64)
    tabs.set(2, queued)
    const answer = await run()
    if (playing) expect(writes[0]?.[0]).toBe(2)
    else {
      expect(answer).toMatchObject({ kind: "choose", choices: [{ title: "one" }, { title: "two" }] })
      expect(writes).toHaveLength(0)
    }
  }
})
test("a choice binds to the same media and video even in the same document", async () => {
  for (const key of ["videoId", "player"] as const) {
    const { tabs, run, writes } = signedOut()
    tabs.set(2, standalone("two"))
    expect(await run()).toMatchObject({ kind: "choose" })
    const watch = tabs.get(1)?.view.standalone
    if (!watch) throw Error()
    watch[key] = video
    expect(await run(0)).toEqual({ kind: "changed" })
    expect(writes).toHaveLength(0)
  }
})
test("a repeat of the standalone video needs explicit confirmation and a lost reply never resends", async () => {
  const { run, writes, state } = signedOut()
  state.write = async () => {
    throw Error("lost")
  }
  expect(await run("start", current)).toEqual({ kind: "confirm", risk: "now" })
  expect(writes).toHaveLength(0)
  expect(await run("again", current)).toEqual({ kind: "uncertain", present: false })
  await run("check", current)
  expect(writes).toEqual([[1, { kind: "create", current, player: "one", videoId: current, allow: "now" }]])
})

test("prefer the only playing queue across windows and combine rapid presses", async () => {
  const { tabs, writes, run } = setup()
  tabs.set(2, player("paused", false))
  tabs.set(3, { ...player("other"), acct: "differentaccount" as AccountKey })
  const answer = await Promise.all([run(), run()])
  expect(answer).toEqual([
    { kind: "added", undo: true },
    { kind: "added", undo: true }
  ])
  expect(writes.map(([id]) => id)).toEqual([1])
})
test("ask about several playing queues, a lone paused queue and a silent tab", async () => {
  for (const mode of ["several", "paused", "silent"]) {
    const { tabs, writes, run } = setup()
    if (mode === "paused") tabs.set(1, player("one", false))
    else tabs.set(2, mode === "several" ? player("second") : null)
    const result = await run()
    expect(result).toMatchObject({ kind: "choose", silent: mode === "silent" })
    expect(await run()).toEqual(result)
    expect(writes).toHaveLength(0)
    await run(mode === "several" ? 1 : 0)
    expect(writes.map(([id]) => id)).toEqual([mode === "several" ? 2 : 1])
  }
})
test("cancel, recycled cards, replaced documents, lists and accounts cannot redirect a pending choice", async () => {
  for (const change of ["cancel", "card", "document", "list", "account", "closed"]) {
    const { tabs, writes, state, run } = setup()
    const to = player("one", false)
    tabs.set(1, to)
    expect(await run()).toMatchObject({ kind: "choose" })
    if (change === "cancel") await run("cancel")
    if (change === "card") state.valid = false
    if (change === "document") to.document = "new"
    if (change === "list" && to.view.queue) to.view.queue.listId = "TLPQnew" as QueueListId
    if (change === "account") to.acct = null
    if (change === "closed") tabs.delete(1)
    expect(await run(0)).toEqual({ kind: "changed" })
    expect(writes).toHaveLength(0)
  }
})
test("the outside-list video, a previous copy and hidden rows each require one explicit add", async () => {
  for (const risk of ["now", "duplicate", "partial"] as const) {
    const { tabs, writes, run } = setup()
    const queue = tabs.get(1)?.view.queue
    if (!queue) throw Error()
    if (risk === "now") queue.videoId = video
    if (risk === "duplicate") queue.entries.push({ videoId: video, setVideoId: "old" as SetVideoId })
    if (risk === "partial") queue.complete = false
    expect(await run()).toEqual({ kind: "confirm", risk })
    expect(writes).toHaveLength(0)
    await Promise.all([run("again"), run("again")])
    await run("again")
    expect(writes).toHaveLength(1)
  }
})
test("recheck the same queue after reply loss without attributing an earlier or concurrent copy", async () => {
  for (const count of [0, 1, 2]) {
    const { tabs, writes, run, state } = setup()
    state.write = async () => {
      throw Error("lost")
    }
    expect(await run()).toEqual({ kind: "uncertain", present: false })
    for (let i = 0; i < count; i++) tabs.get(1)?.view.queue?.entries.push({ videoId: video, setVideoId: String(i) as SetVideoId })
    expect(await run("check")).toEqual({ kind: "uncertain", present: count > 0 })
    await run("undo")
    expect(writes).toHaveLength(1)
  }
})
test("the next request rechecks duplicates when the previous edit releases the queue", async () => {
  const { tabs, writes, run, state } = setup()
  const gate = Promise.withResolvers<void>()
  const started = Promise.withResolvers<void>()
  state.write = async () => {
    started.resolve()
    await gate.promise
    tabs.get(1)?.view.queue?.entries.push({ videoId: current, setVideoId: "concurrent" as SetVideoId })
    return { kind: "refused" }
  }
  const first = run()
  await started.promise
  const queue = tabs.get(1)?.view.queue
  if (queue) queue.videoId = "synthetic03" as VideoId
  const second = run("start", current)
  gate.resolve()
  expect(await first).toEqual({ kind: "refused" })
  expect(await second).toEqual({ kind: "confirm", risk: "duplicate" })
  expect(writes).toHaveLength(1)
})
test("require matching private context, container, account or verified signed-out session", () => {
  const base = { url: "https://www.youtube.com/watch", incognito: false, cookieStoreId: "one" } as Parameters<typeof sameQueueContext>[1]
  expect(sameQueueContext("firefox", base, base)).toBe(true)
  for (const patch of [{ incognito: true }, { cookieStoreId: "two" }, { cookieStoreId: "" }, { discarded: true }, { frozen: true }, { url: "https://music.youtube.com/" }]) {
    expect(sameQueueContext("firefox", base, { ...base, ...patch })).toBe(false)
  }
  const out = { ...player("a"), acct: null }
  expect(sameViewer(out, out)).toBe(false)
  out.view.session = "a".repeat(64)
  expect(sameViewer(out, out)).toBe(true)
  expect(sameViewer(out, { ...out, view: { ...out.view, session: "b".repeat(64) } })).toBe(false)
  expect(sameViewer(out, player("b"))).toBe(false)
})
test("recognize only direct, unambiguous HTTPS video links", () => {
  for (const host of ["youtube.com", "www.youtube.com", "m.youtube.com"]) {
    for (const path of ["watch?v=synthetic02&list=test", "live/synthetic02?t=1", "embed/synthetic02", "shorts/synthetic02?si=track"]) {
      expect(queueLink("https://" + host + "/" + path)).toBe(video)
    }
  }
  expect(queueLink("https://youtu.be/synthetic02?si=t")).toBe(video)
  for (const href of [
    "http://youtu.be/synthetic02",
    "https://youtu.be/synthetic02?v=synthetic01",
    "https://youtube.com/watch?v=synthetic02&v=synthetic01",
    "https://music.youtube.com/watch?v=synthetic02",
    "https://youtube.com.evil.test/watch?v=synthetic02",
    "https://www.youtube.com/redirect?q=synthetic02",
    "https://youtube.com/playlist?list=synthetic02",
    "https://youtu.be/short",
    "https://youtube.com/shorts/../watch?v=synthetic02"
  ])
    expect(queueLink(href)).toBeNull()
})

test("an external link asks for the account before choosing a queue and never probes the surrounding site", async () => {
  const { controller, tabs, writes } = setup()
  tabs.delete(0)
  tabs.set(2, { ...player("second"), acct: "differentaccount" as AccountKey })
  const link = { tabId: 99, incognito: false, external: true } as const
  const request = { token: "link", videoId: video }
  expect(await controller.request(link, { ...request, action: "start" })).toEqual({ kind: "accounts", accounts: [account, "differentaccount" as AccountKey] })
  expect(writes).toHaveLength(0)
  expect(await controller.request(link, { ...request, action: 1 })).toEqual({ kind: "added", undo: true })
  expect(writes.map(([id]) => id)).toEqual([2])
})

test("rechecking silent tabs asks even when one playing queue answers", async () => {
  const { tabs, writes, run } = setup()
  tabs.set(1, null)
  expect(await run()).toEqual({ kind: "silent" })
  tabs.set(1, player("first"))
  expect(await run("scan")).toMatchObject({ kind: "choose", silent: false })
  expect(writes).toHaveLength(0)
  expect(await run(0)).toEqual({ kind: "added", undo: true })
})

test("after a lost reply only an explicit risk acceptance sends a second time", async () => {
  const { state, run, writes } = setup()
  state.write = async () => ({ kind: "uncertain" })
  await run()
  await run("check")
  await run("cancel")
  expect(await run("start", video, "other")).toEqual({ kind: "uncertain", present: false })
  expect(writes).toHaveLength(1)
  await run("again", video, "other")
  expect(writes).toHaveLength(2)
})

test("an account change hides previously captured titles when the popup opens", async () => {
  const { controller, tabs, writes } = setup()
  const link = { tabId: 99, incognito: false, external: true } as const
  tabs.set(1, player("first", false))
  expect(await controller.request(link, { token: "link", videoId: video, action: "start" })).toMatchObject({ kind: "choose" })
  tabs.set(1, { ...player("first", false), acct: "differentaccount" as AccountKey })
  expect(await controller.popupChoices(link, video, "link")).toEqual({ kind: "changed" })
  expect(writes).toHaveLength(0)
})
