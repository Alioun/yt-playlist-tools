import { afterEach, expect, test } from "bun:test"
import { fakeBrowser } from "wxt/testing/fake-browser"
import type { Background } from "../../src/background/boot"
import { browser, eventually, started } from "./world"

const running: Background[] = []
afterEach(async () => {
  for (const background of running.splice(0)) await background.dispose().catch(() => {})
  fakeBrowser.reset()
})
const note = async () => ((await fakeBrowser.storage.local.get("device")) as { device: { upgradeNote: { reopened: boolean } } }).device.upgradeNote

const details = {
  from: "1.4.5",
  autoAdd: { kept: 1, dropped: 0 },
  pct: { value: 50, wasUnset: false, authorised: false },
  feedback: true,
  shortcut: { raw: "", key: null, playlist: false, note: "none" },
  credentialsDeleted: false
}

test("a slow browser start reopens the unseen note once, though the tab opens late", async () => {
  const world = browser({})
  await world.seed({
    device: { id: "e2e-device", consent: null, syncOn: false, upgradeNote: { state: "pending", opened: true, seen: false, reopened: false, details } },
    unclaimed: { from: "1.4.5", autoAdd: ["PLclaimed"], shortcutPlaylist: null, filters: {}, at: 1 }
  })
  const create = world.tabs.native.create
  const opening = Promise.withResolvers<void>()
  let asked = 0
  world.tabs.native.create = async props => {
    asked++
    await opening.promise
    return create(props)
  }
  const worker = world.worker()
  running.push(worker.background)
  await eventually(() => worker.background.lifecycle.state().kind === "active", "an active store")
  const { onStartup } = worker.native.runtime as unknown as { onStartup: { listeners: Set<() => void> } }
  for (const listener of [...onStartup.listeners]) listener()
  await started(worker)
  await eventually(() => asked > 0, "the note")
  // The store is ready now and checks the note again, before its first tab is open and marked.
  await Bun.sleep(20)
  opening.resolve()
  await eventually(async () => (await note()).reopened, "the saved mark")
  expect(asked).toBe(1)
})
