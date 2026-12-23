import { expect, test } from "bun:test"
import { build, harness, route, snapshot } from "../../../tools/fixtures/page-link/support"
import type { CallbackListener } from "../../shared/rpc/callback"
import type { Receive } from "../../shared/rpc/transport"
import type { VideoId } from "../../shared/model"
import { defaultSettings } from "../../shared/model/defaults"
import { Scope } from "../../site/core/scope"
import { createQueueClient } from "../../site/core/playing-queue"
import { timerDeadline } from "../adapters/runtime"
import { composePlayingQueue, notifyQueueLink } from "./playing-queue"

const videoId = "synthetic02" as VideoId
const extension = "synthetic-extension"
const site = "https://www.youtube.com/"

async function setup(standalone = false) {
  const tabs = [0, 1, 2].map(id => ({ id, windowId: id + 1, index: id, url: id === 2 ? undefined : site, incognito: false }))
  const settings = defaultSettings()
  settings.queueButton.on = true
  settings.queueButton.links = true
  const requests: string[] = []
  const receivers = new Map<number, Receive<string>>()
  const listeners = new Set<CallbackListener<unknown>>()
  const access = { granted: true }
  const native = {
    runtime: {
      id: extension,
      getURL: (path: string) => "chrome-extension://" + extension + path,
      onMessage: {
        addListener(fn: CallbackListener<unknown>) {
          listeners.add(fn)
        },
        removeListener(fn: CallbackListener<unknown>) {
          listeners.delete(fn)
        }
      }
    },
    permissions: { contains: async () => access.granted },
    windows: { get: async (id: number) => ({ id, incognito: false }) },
    tabs: {
      get: async (id: number) => tabs.find(tab => tab.id === id),
      query: async () => tabs.filter(tab => tab.url),
      sendMessage: async (id: number, message: unknown) => {
        if (id === 2) throw Error("The surrounding site must never be contacted")
        return receivers.get(id)?.({ sender: extension, message: structuredClone(message) })
      }
    }
  } as unknown as Parameters<typeof composePlayingQueue>[0]
  const background = composePlayingQueue(native, "chrome", build, { settings: async () => settings })
  const root = new Scope({
    document,
    onError(error) {
      throw error
    }
  })
  let playing = true
  const entries: { videoId: VideoId; setVideoId: string }[] = []
  async function connect(id: number) {
    const page = harness({
      pageSnapshot: standalone ? () => snapshot(null) : undefined,
      async run(job) {
        if (job.kind !== "playingQueue") throw Error("Unexpected page job")
        const op = job.operation
        requests.push(id + ":" + op.kind)
        if (op.kind === "inspect") {
          if (standalone) {
            const watch = { player: "watch", playing: true, title: "Video", listId: null, videoId: "synthetic01" }
            return { ok: true, route, data: { kind: "view", session: "a".repeat(64), queue: null, ...(id === 1 ? { standalone: watch } : {}) } }
          }
          const queue = id === 0 ? null : { listId: "TLPQfirst", videoId: "synthetic01", title: "Test", current: null, complete: true, entries, playing }
          return { ok: true, route, data: { kind: "view", queue, session: null } }
        }
        if (op.kind === "create") return { ok: true, route, data: { kind: "observed", listId: "TLPQfirst" } }
        if (op.kind === "append") {
          entries.push({ videoId: op.videoId, setVideoId: "first" })
          return { ok: true, route, data: { kind: "added", undo: true, setVideoId: "first" } }
        }
        return { ok: true, route, data: { kind: "removed" } }
      }
    })
    root.add(() => page.dispose())
    await page.link.hello
    return createQueueClient<string>(
      {
        identity: () => extension,
        senderId: sender => sender,
        transport: {
          listen(receive) {
            receivers.set(id, receive)
            return () => {
              receivers.delete(id)
            }
          },
          send(message) {
            return new Promise(resolve => {
              const sender = { id: extension, frameId: 0, url: site, tab: tabs[id] }
              for (const listener of listeners) if (listener(structuredClone(message), sender, resolve)) return
              resolve(undefined)
            })
          }
        }
      },
      build,
      page.link,
      root,
      timerDeadline,
      () => true
    )
  }
  const source = await connect(0)
  await connect(1)
  const token = "card"
  source.source(token, () => true)
  return {
    requests,
    access,
    background,
    closeDestination() {
      tabs.splice(1, 1)
    },
    pause() {
      playing = false
    },
    start: () => source.request({ token, videoId, action: "start" }),
    undo: () => source.request({ token, videoId, action: "undo" }),
    dispose() {
      root.dispose()
      background.dispose()
    }
  }
}

test("a real tab request passes both message contracts, appends once in another window and sends Undo there", async () => {
  const world = await setup()
  try {
    expect(await world.start()).toEqual({ kind: "added", undo: true })
    expect(await world.undo()).toEqual({ kind: "removed" })
    expect(world.requests.filter(r => !r.endsWith("inspect"))).toEqual(["1:append", "1:undo"])
  } finally {
    world.dispose()
  }
})

test("the signed-out watch request and observed queue survive both message contracts", async () => {
  const world = await setup(true)
  try {
    expect(await world.start()).toEqual({ kind: "uncertain", present: true })
    expect(await world.undo()).toEqual({ kind: "changed" })
    expect(world.requests.filter(r => !r.endsWith("inspect"))).toEqual(["1:create"])
  } finally {
    world.dispose()
  }
})

test("overlapping link clicks append once, then a new click discovers that the destination closed", async () => {
  const world = await setup()
  const click = () => world.background.link({ tabId: 2, incognito: false }, videoId)
  try {
    const added = { kind: "added", undo: true } as const
    expect(await Promise.all([click(), click()])).toEqual([added, added])
    world.closeDestination()
    expect(await click()).toEqual({ kind: "none" })
    expect(world.requests.filter(r => r.endsWith("append"))).toEqual(["1:append"])
  } finally {
    world.dispose()
  }
})

test("a fresh link click discovers players again after the popup rejects a closed queue", async () => {
  const world = await setup()
  const click = () => world.background.link({ tabId: 2, incognito: false }, videoId)
  try {
    world.pause()
    expect(await click()).toMatchObject({ kind: "choose" })
    world.closeDestination()
    expect(await world.background.popup({ windowId: 3, activeTabId: 2, incognito: false }, {})).toMatchObject({ result: { kind: "changed" } })
    expect(await click()).toEqual({ kind: "none" })
    expect(world.requests.filter(r => r.endsWith("append"))).toEqual([])
  } finally {
    world.dispose()
  }
})

test("an uncertain link result stays pending until the user resolves it", async () => {
  const world = await setup(true)
  const click = () => world.background.link({ tabId: 2, incognito: false }, videoId)
  try {
    expect(await click()).toEqual({ kind: "uncertain", present: true })
    expect(await click()).toEqual({ kind: "uncertain", present: true })
    expect(world.requests.filter(r => r.endsWith("create"))).toEqual(["1:create"])
  } finally {
    world.dispose()
  }
})

test("a repeat link click keeps the pending choice and checks for duplicates after the choice succeeds", async () => {
  const world = await setup()
  const requester = { windowId: 3, activeTabId: 2, incognito: false }
  const click = () => world.background.link({ tabId: 2, incognito: false }, videoId)
  try {
    world.pause()
    expect(await click()).toMatchObject({ kind: "choose" })
    const menu = await world.background.popup(requester, {})
    if (!menu) throw Error("No menu")
    expect(await click()).toEqual(menu.result)
    const choose = (token: string) => world.background.popup(requester, { answer: { token, action: 0 } })
    expect((await choose(menu.token))?.result).toEqual({ kind: "added", undo: true })
    expect(await click()).toMatchObject({ kind: "choose" })
    const next = await world.background.popup(requester, {})
    if (!next) throw Error("No menu")
    expect((await choose(next.token))?.result).toEqual({ kind: "confirm", risk: "duplicate" })
    expect(world.requests.filter(r => r.endsWith("append"))).toEqual(["1:append"])
  } finally {
    world.dispose()
  }
})

test("only the original popup can use each choice once and revoking access blocks Undo", async () => {
  const world = await setup()
  const requester = { windowId: 3, activeTabId: 2, incognito: false }
  try {
    world.pause()
    expect(await world.background.link({ tabId: 2, incognito: false }, videoId)).toMatchObject({ kind: "choose" })
    expect(await world.background.popup({ ...requester, incognito: true }, {})).toBeNull()
    expect(await world.background.popup({ ...requester, activeTabId: 1 }, {})).toBeNull()
    const menu = await world.background.popup(requester, {})
    if (!menu) throw Error("No menu")
    const choice = { answer: { token: menu.token, action: 0 } }
    const result = await world.background.popup(requester, choice)
    expect(result?.result).toEqual({ kind: "added", undo: true })
    expect(await world.background.popup(requester, choice)).toBeNull()
    world.access.granted = false
    expect(await world.background.popup(requester, { answer: { token: result?.token ?? "", action: "undo" } })).toBeNull()
    expect(world.requests.filter(r => !r.endsWith("inspect"))).toEqual(["1:append"])
  } finally {
    world.dispose()
  }
})

test("notifications require the local grant, skip private windows and fall back when unavailable", async () => {
  const calls: unknown[] = []
  let granted = false
  const native = {
    permissions: { contains: async () => granted },
    runtime: { getURL: () => "icon" },
    notifications: {
      async create(options: unknown) {
        calls.push(options)
        return "notice"
      }
    }
  } as unknown as Parameters<typeof notifyQueueLink>[0]
  const source = { tabId: 7, incognito: false }
  expect(await notifyQueueLink(native, source, "Open Perchling")).toBe(false)
  granted = true
  expect(await notifyQueueLink(native, { ...source, incognito: true }, "Open Perchling")).toBe(false)
  expect(calls).toEqual([])
  expect(await notifyQueueLink(native, source, "Open Perchling")).toBe(true)
  expect(calls).toEqual([{ type: "basic", title: "Perchling", iconUrl: "icon", message: "Open Perchling" }])
  expect(await notifyQueueLink({ ...native, notifications: undefined as never }, source, "Open Perchling")).toBe(false)
})

test("the queue client requires a current grant and reports the current list and document", async () => {
  const root = new Scope({
    document,
    onError(error) {
      throw error
    }
  })
  const grant = crypto.randomUUID()
  let listId = "TLPQfirst"
  let cleared = false
  let requests = 0
  const page = harness({
    async run(job) {
      if (job.kind !== "playingQueue" || job.operation.kind !== "inspect" || !job.operation.checkpoint) throw Error()
      requests++
      if (cleared) return { ok: true, route, data: { kind: "view", queue: null, ending: { kind: "cleared", listId }, session: null } }
      const item = { videoId, setVideoId: "first" }
      const queue = { listId, videoId, playing: false, current: item.setVideoId, title: "", complete: true, entries: [item], checkpoint: { order: [videoId], current: { index: 0, seconds: 30 } } }
      return { ok: true, route, data: { kind: "view", queue, session: null } }
    }
  })
  await page.link.hello
  if (page.link.state.kind !== "ready") throw Error()
  const view = { acct: page.link.state.snapshot.acct, queueGrant: grant as string | undefined }
  let receive: Receive<string> | undefined
  try {
    createQueueClient<string>(
      {
        identity: () => extension,
        senderId: s => s,
        transport: {
          listen(fn) {
            receive = fn
            return () => {
              receive = undefined
            }
          },
          async send() {
            throw Error("unexpected send")
          }
        }
      },
      build,
      page.link,
      root,
      timerDeadline,
      () => false,
      { doc: document, link: { view, onView: () => () => {} } as never }
    )
    const probe = async () =>
      (await receive?.({ sender: extension, message: { v: 1, build, id: crypto.randomUUID(), kind: "bg.queueProbe", payload: { source: null, checkpoint: true } } })) as {
        result: { document: string } | null
      }
    const first = (await probe()).result
    expect(first).toMatchObject({ grant, view: { queue: { checkpoint: { order: [videoId], current: { index: 0, seconds: 30 } } } } })
    expect((await probe()).result).toMatchObject({ view: { queue: { listId } } })
    listId = "TLPQanother"
    const another = (await probe()).result
    expect(another).toMatchObject({ view: { queue: { listId } } })
    expect(another?.document).toBe(first?.document)
    cleared = true
    listId = "TLPQfirst"
    expect((await probe()).result).toMatchObject({ view: { ending: { kind: "cleared", listId } } })
    view.queueGrant = undefined
    expect((await probe()).result).toBeNull()
    expect(requests).toBe(4)
  } finally {
    root.dispose()
    page.dispose()
  }
})
