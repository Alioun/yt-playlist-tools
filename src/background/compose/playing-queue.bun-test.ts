import { expect, test } from "bun:test"
import { build, harness, route } from "../../../tools/fixtures/page-link/support"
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

async function setup() {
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
      get: async (id: number) => tabs[id],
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
      async run(job) {
        if (job.kind !== "playingQueue") throw Error("Unexpected page job")
        const op = job.operation
        requests.push(id + ":" + op.kind)
        if (op.kind === "inspect") {
          const queue = id === 0 ? null : { listId: "TLPQfirst", videoId: "synthetic01", title: "Test", current: null, complete: true, entries, playing }
          return { ok: true, route, data: { kind: "view", queue, session: null } }
        }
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
