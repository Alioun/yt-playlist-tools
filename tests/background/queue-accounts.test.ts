import { afterEach, expect, test } from "bun:test"
import { fakeBrowser } from "wxt/testing/fake-browser"
import type { Background } from "../../src/background/boot"
import { mountQueueRestoration } from "../../src/background/queue-restore/compose"
import { mountLiveQueues } from "../../src/background/queue-restore/live"
import { isQueueCopy } from "../../src/shared/contracts/queue-copy"
import { isAccountKey } from "../../src/shared/model/validation"
import { acct, browser, started } from "./world"

let background: Background | undefined
afterEach(async () => {
  await background?.dispose()
  fakeBrowser.reset()
})

test("a verified signed-in tab can save queues without a playlist setup", async () => {
  const world = browser({})
  await world.seed()
  await fakeBrowser.storage.local.remove(`doc:setup:${acct}`)
  world.tabs.open(1, "https://www.youtube.com/", { active: true })
  const worker = world.worker(mountLiveQueues)
  background = worker.background
  await started(worker)
  await worker.settings.call("ui.queueRecovery", { action: "enable", value: true })
  expect(await worker.hello(1)).toMatchObject({ result: { acct, setup: { kind: "none" }, queueGrant: expect.any(String) } })
})

for (const interruption of ["none", "setup", "queue"]) {
  test(`account removal erases saves and revokes capture before retirement (interruption: ${interruption})`, async () => {
    if (!isAccountKey(acct)) throw Error()
    const world = browser({})
    await world.seed()
    world.tabs.open(1, "https://www.youtube.com/", { active: true })
    const context = { acct, container: "default", private: false }
    const mount = mountQueueRestoration({ context: () => context, inspect: async () => ({ kind: "waiting" }) })
    async function start() {
      const worker = world.worker(mount)
      background = worker.background
      await started(worker)
      await worker.background.queues!.ready
      return worker
    }
    let worker = await start()
    const queues = worker.background.queues!
    await queues.enable()
    const grant = (await queues.preferences())!.grant
    const ref = crypto.randomUUID()
    const observer = (await queues.track(context, ref, false, grant, { tab: 1, window: 1, document: "test-document" }))!
    const copy = { order: ["queueVideoA"], current: null }
    if (!isQueueCopy(copy)) throw Error()
    expect(await observer.capture({ kind: "edit", copy })).toBe("saved")
    const prepared = await worker.settings.call("ui.removeSetup", { action: "prepare", acct })
    if (prepared.kind !== "answered" || prepared.result.kind !== "confirm") throw Error("Account removal unavailable")
    const local = fakeBrowser.storage.local
    const remove = local.remove.bind(local)
    const set = local.set.bind(local)
    try {
      local.remove = async keys => {
        if (interruption === "setup" && Array.isArray(keys) && keys.some(key => key === `doc:setup:${acct}`)) throw Error("Interrupted setup deletion")
        await remove(keys)
      }
      local.set = async items => {
        if (interruption === "queue" && "queueRestore.v1" in items) throw Error("Interrupted queue deletion")
        await set(items)
      }
      const result = await worker.settings.call("ui.removeSetup", { action: "confirm", token: prepared.result.token })
      expect(result).toMatchObject({ result: { kind: interruption === "none" ? "removed" : "refused" } })
    } finally {
      Object.assign(local, { remove, set })
    }
    const pending = "pending:account-removal"
    if (interruption !== "none") {
      expect(await local.get(pending)).toHaveProperty(pending)
      await worker.background.dispose()
      worker = await start()
    }
    expect(await local.get(pending)).toEqual({})
    expect(JSON.stringify(await local.get(null))).not.toContain("queueVideoA")
    expect(JSON.stringify(await fakeBrowser.storage.session.get("queueRestore.tabs"))).not.toContain(ref)
    const fresh = worker.background.queues!
    expect(await fresh.track(context, ref, false, grant)).toBeUndefined()
    const hello = await worker.hello(1)
    expect(hello).toMatchObject({ result: { acct, setup: { kind: "none" } } })
    expect(hello).not.toHaveProperty("result.queueGrant")
  })
}
