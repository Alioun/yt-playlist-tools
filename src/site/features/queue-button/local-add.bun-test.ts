import { expect, test } from "bun:test"
import { build, checked, route } from "../../../../tools/fixtures/page-link/support"
import { englishI18n } from "../../../../tools/fixtures/localization/scripted"
import { card, entryA, entryB, queueFixture, queueView, settle, videoA, videoB } from "../../../../tools/fixtures/site-queue-button/harness"
import { queueRequests, queueTargets, type QueueRequests, type QueueTargets } from "../../../shared/contracts/queue-routing"
import { isVideoId } from "../../../shared/model/validation"
import { createMemoryNetwork } from "../../../shared/rpc/memory"
import { createRpc, createRpcCaller } from "../../../shared/rpc/rpc"
import { createQueueClient, type QueueClient } from "../../core/playing-queue"
import { Scope } from "../../core/scope"
import { playingActions } from "./playing"

async function setup(replaceAtProbe = false) {
  const root = new Scope({ document, onError(error) { throw error } })
  const view = { ...queueView(), queueGrant: crypto.randomUUID() }
  let listId = "TLPQtest"
  const entries = [{ videoId: videoA, setVideoId: entryA }]
  const edits: unknown[] = []
  let client: QueueClient
  let local: (() => void) | undefined
  const ui = await queueFixture({
    view: queueView({ on: false }),
    playing: {
      actions: playingActions,
      i18n: englishI18n(),
      get client() { return client },
      async popovers() {
        return { openWatchMenu(request) { if ("queue" in request) local = request.local }, isOpen: () => true, close() {}, openPicker() {} }
      }
    }
  })
  const network = createMemoryNetwork<string>({ delivery: "immediate" })
  const background = network.connect("extension")
  const deadline = ui.page.clock.after.bind(ui.page.clock)
  const caller = createRpcCaller<QueueTargets>(background, { build, deadline, contract: queueTargets })
  const activity = createRpc<Pick<QueueRequests, "tab.queueActivity">, string>(background, { build, deadline, contract: { "tab.queueActivity": queueRequests["tab.queueActivity"] } })
  activity.handle({ authenticate: () => ({ kind: "accepted", context: null }), handlers: {
    async "tab.queueActivity"({ kind }) {
      if (kind !== "edit") return false
      if (replaceAtProbe) listId = "TLPQreplacement"
      const answer = await caller.call("bg.queueProbe", { source: null, checkpoint: true })
      if (answer.kind !== "answered" || !answer.result) return false
      edits.push(answer.result.view.queue?.checkpoint)
      return true
    }
  } })
  client = createQueueClient({ transport: network.connect("extension"), identity: () => "extension", senderId: s => s }, build, ui.page.link, root, deadline, () => true, { doc: document, link: ui.ext })
  await ui.publish(view)
  history.replaceState(null, "", "/watch?v=" + videoA + "&list=" + listId)
  const target = card(videoB)
  const add = { videoId: videoB, setVideoId: entryB }
  let confirmed = true
  ui.respond(async job => {
    if (job.kind === "queueAdd") return { ok: true, route, data: { confirmed, quiet: true, ...(confirmed && { undo: { listId, setVideoId: entryB } }) } }
    if (job.kind !== "playingQueue" || job.operation.kind !== "inspect" || !job.operation.checkpoint) throw Error("Unexpected queue operation")
    const checkpoint = { order: entries.map(e => e.videoId), current: { index: 0, seconds: 15 } }
    const queue = { listId, entries, checkpoint, current: entryA, complete: true, playing: false, videoId: videoA, title: "" }
    return { ok: true, route, data: { kind: "view", queue, session: null } }
  })
  return {
    edits, ui, entries, add,
    unconfirmed() { confirmed = false },
    async click(menu: "card" | "watch") {
      if (menu === "card") {
        ui.hover(target.thumbnail, [target.element])
        ui.button()?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }))
        await settle()
        local?.()
      } else client.watch?.(checked(isVideoId, videoA), true, document.body)
      await settle()
    },
    dispose() {
      root.dispose()
      caller.dispose()
      activity.dispose()
      ui.dispose()
    }
  }
}

for (const menu of ["card", "watch"] as const) {
  test(`a confirmed ${menu} menu add checkpoints an untouched paused queue exactly once`, async () => {
    const f = await setup()
    try {
      const videoId = menu === "card" ? videoB : videoA
      if (menu === "watch") f.entries.push({ ...f.add, videoId })
      await f.click(menu)
      expect(f.ui.runs("queueAdd")).toHaveLength(1)
      if (menu === "card") {
        expect(f.edits).toEqual([])
        f.entries.push(f.add)
      }
      document.body.dispatchEvent(new Event("yt-playlist-data-updated"))
      await settle()
      expect(f.edits).toEqual([{ order: [videoA, videoId], current: { index: 0, seconds: 15 } }])
    } finally {
      f.dispose()
    }
  })
}

test("a new grant cannot claim a menu add that was waiting for the panel to refresh", async () => {
  const f = await setup()
  try {
    await f.click("card")
    await f.ui.publish(queueView())
    await f.ui.publish({ ...queueView(), queueGrant: crypto.randomUUID() })
    f.entries.push(f.add)
    document.dispatchEvent(new Event("yt-playlist-data-updated"))
    await settle()
    expect(f.ui.runs("queueAdd")).toHaveLength(1)
    expect(f.edits).toEqual([])
  } finally {
    f.dispose()
  }
})

test("the background cannot checkpoint another queue that reuses the confirmed entry", async () => {
  const f = await setup(true)
  try {
    f.entries.push(f.add)
    await f.click("card")
    expect(f.ui.runs("queueAdd")).toHaveLength(1)
    expect(f.edits).toEqual([])
  } finally {
    f.dispose()
  }
})

test("a missing confirmation or a different entry cannot turn a passive update into an edit", async () => {
  const f = await setup()
  try {
    await f.click("watch")
    f.entries.push(f.add)
    document.dispatchEvent(new Event("yt-playlist-data-updated"))
    await settle()
    f.unconfirmed()
    await f.click("card")
    expect(f.ui.runs("queueAdd")).toHaveLength(2)
    expect(f.edits).toEqual([])
  } finally {
    f.dispose()
  }
})
