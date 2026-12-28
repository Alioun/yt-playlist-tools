import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { fakeBrowser } from "wxt/testing/fake-browser"
import type { Background } from "../../src/background/boot"
import { browser, documented, eventually, started, video, watch } from "./world"

const running: Background[] = []
afterEach(async () => {
  mock.restore()
  for (const background of running.splice(0)) await background.dispose().catch(() => {})
  fakeBrowser.reset()
})

const registry = async () => Object.keys(((await fakeBrowser.storage.session.get("tabs")) as { tabs?: Record<string, unknown> }).tabs ?? {})
const settings = (patch: Record<string, unknown>) => ({ "doc:settings": documented("settings", patch) })

// The browser stops an idle worker and starts a new one for the next message, key or menu click.
// A just woken worker is that new one, and the test's next step is the first thing it hears.
async function watching(mode: "running" | "just woken", seed: Record<string, unknown> = {}) {
  const world = browser({})
  await world.seed(seed)
  world.tabs.open(1, watch(1), { active: true })
  const first = world.worker()
  running.push(first.background)
  await started(first)
  await first.hello(1)
  await eventually(async () => (await registry()).includes("1"), "the tab's registry row")
  if (mode === "running") return { world, worker: first }
  await first.background.dispose()
  const worker = world.worker()
  running.push(worker.background)
  return { world, worker }
}

for (const mode of ["running", "just woken"] as const) {
  test(`Check now runs its reads in a ${mode} worker`, async () => {
    const { worker } = await watching(mode)
    const answer = await worker.settings.call("ui.diagnostics", { check: true })
    expect(answer).toMatchObject({
      kind: "answered",
      result: {
        kind: "diagnostics",
        tabs: { www: true, music: false },
        checks: [
          { site: "www", jobs: expect.arrayContaining([{ job: "account", ok: true }]) },
          { site: "music", jobs: [], skipped: expect.arrayContaining([{ job: "account", reason: "tab" }]) }
        ]
      }
    })
  })

  test(`a key from any tab saves the playing video in a ${mode} worker`, async () => {
    const { world: w, worker } = await watching(mode, settings({ anyTabKeys: { on: true, feedback: true } }))
    w.site.play(video(1))
    const commands = worker.native.commands as unknown as { onCommand: { listeners: Set<(name: string) => void> } }
    for (const listener of [...commands.onCommand.listeners]) listener("watch-later-current-video")
    await eventually(() => [...w.site.later.values()].includes(video(1)), "the video in Watch later")
    await eventually(() => w.badges.some(badge => JSON.stringify(badge) === JSON.stringify(["text", { text: "✓", tabId: 1 }])), "the ✓ on the toolbar icon")
  })

  for (const end of ["closes", "goes to another site"] as const) {
    test(`a status read in a ${mode} worker drops the registry row of a tab that ${end} (ARC-ACC-70)`, async () => {
      const { world: w, worker } = await watching(mode)
      // The background hears no tab event, so only a status read can find the tab gone.
      if (end === "closes") await w.tabs.native.remove([1])
      else w.tabs.tabs.get(1)!.url = "https://example.com/"
      expect((await worker.settings.call("ui.status", {})).kind).toBe("answered")
      await eventually(async () => (await registry()).length === 0, "the row to go")
    })
  }
}

test("a running worker answers a status read from memory (Q-PERF-63)", async () => {
  const { worker } = await watching("running")
  await worker.settings.call("ui.status", {})
  await Bun.sleep(400)
  const local = spyOn(fakeBrowser.storage.local, "get"),
    session = spyOn(fakeBrowser.storage.session, "get")
  expect((await worker.settings.call("ui.status", {})).kind).toBe("answered")
  expect([local.mock.calls.length, session.mock.calls.length]).toEqual([0, 0])
})

test("the badge repaints once for a burst of changes, and not for watch progress (Q-PERF-63)", async () => {
  const { worker } = await watching("running")
  await Bun.sleep(400)
  const read = spyOn(worker.native.tabs, "get")
  const asked = async (change: () => Promise<void>) => {
    read.mockClear()
    await change()
    await Bun.sleep(400)
    return read.mock.calls.length
  }
  const pause = (paused: boolean) => fakeBrowser.storage.session.set({ paused })
  const once = await asked(() => pause(true))
  expect(once).toBeGreaterThan(0)
  expect(
    await asked(async () => {
      for (const paused of [false, true, false, true]) await pause(paused)
    })
  ).toBe(once)
  expect(await asked(() => fakeBrowser.storage.local.set({ "progress:synthetic": { at: 1 } }))).toBe(0)
})

type Permissions = { contains(request: { origins?: string[] }): Promise<boolean>; onAdded: { listeners: Set<() => void> }; onRemoved: { listeners: Set<() => void> } }
const hear = (event: { listeners: Set<() => void> }) => {
  for (const listener of [...event.listeners]) listener()
}

for (const mode of ["running", "just woken"] as const) {
  test(`a permission change in a ${mode} worker tells every tab which sites Perchling may run on (FT-51)`, async () => {
    const { world: w, worker } = await watching(mode)
    const permissions = worker.native.permissions as unknown as Permissions
    const contains = permissions.contains
    permissions.contains = async () => false
    // Without the site's access the browser leaves out the tab's address.
    w.tabs.tabs.get(1)!.url = ""
    hear(permissions.onRemoved)
    await eventually(() => w.site.access.length > 0, "the tab to hear of it")
    await worker.background.ready
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(w.site.access.every(sites => sites.length === 0)).toBe(true)

    permissions.contains = contains
    hear(permissions.onAdded)
    await eventually(() => w.site.access.at(-1)?.includes("www") === true, "the tab to hear that access is back")
  })
}

test("a slow answer about removed access doesn't reach a tab after access has returned (FT-51)", async () => {
  const { world: w, worker } = await watching("running")
  const permissions = worker.native.permissions as unknown as Permissions
  const contains = permissions.contains
  let answer = (_: boolean) => {}
  const slow = new Promise<boolean>(resolve => {
    answer = resolve
  })
  permissions.contains = () => slow
  hear(permissions.onRemoved)
  await new Promise(resolve => setTimeout(resolve, 20))
  permissions.contains = contains
  hear(permissions.onAdded)
  await eventually(() => w.site.access.length > 0, "the tab to hear that access is back")
  answer(false)
  await new Promise(resolve => setTimeout(resolve, 20))
  expect(w.site.access.every(sites => sites.includes("www"))).toBe(true)
})

test("a tab whose hello wakes the worker is registered", async () => {
  const w = browser({})
  await w.seed()
  w.tabs.open(1, watch(1), { active: true })
  const worker = w.worker()
  running.push(worker.background)
  await worker.hello(1)
  await eventually(async () => (await registry()).includes("1"), "the tab's registry row")
})

test("a worker that starts with Save from the browser's menu on draws the menu (YT-BM-02)", async () => {
  const w = browser({})
  await w.seed(settings({ browserMenu: { on: true, feedback: true } }))
  const worker = w.worker()
  running.push(worker.background)
  const native = worker.native as unknown as {
    permissions: { contains(request: { permissions?: string[] }): Promise<boolean> }
    contextMenus: { removeAll(): Promise<void>; create(item: { id: string }): void }
  }
  const contains = native.permissions.contains.bind(native.permissions)
  native.permissions.contains = async request => request.permissions?.join() === "contextMenus" || contains(request)
  // The browser keeps the menu across worker stops, so a start that clears it and draws nothing leaves the user without it.
  let drawn = ["pp-save", "pp-save-quick", "pp-save-later", "pp-save-choose"]
  native.contextMenus.removeAll = async () => {
    drawn = []
  }
  native.contextMenus.create = item => {
    drawn.push(item.id)
  }
  await started(worker)
  await new Promise(resolve => setTimeout(resolve, 100))
  expect(drawn).toEqual(["pp-save", "pp-save-quick", "pp-save-later", "pp-save-choose"])
})

test("agreeing at first run with Save from the browser's menu ticked draws the menu (YT-BM-02)", async () => {
  // A fresh install, in a browser that already holds the menu permission, as Firefox does.
  const w = browser({})
  const worker = w.worker()
  running.push(worker.background)
  const native = worker.native as unknown as {
    permissions: { contains(request: { permissions?: string[] }): Promise<boolean> }
    contextMenus: { removeAll(): Promise<void>; create(item: { id: string }): void }
  }
  const contains = native.permissions.contains.bind(native.permissions)
  native.permissions.contains = async request => request.permissions?.join() === "contextMenus" || contains(request)
  let drawn: string[] = []
  native.contextMenus.removeAll = async () => {
    drawn = []
  }
  native.contextMenus.create = item => {
    drawn.push(item.id)
  }
  await started(worker)
  const agreed = await worker.onboarding.call("ui.change", { change: { kind: "first-run-agree", displayedVersion: 2, attempt: 1, selected: ["browser-menu"], syncOn: false } })
  expect(agreed).toMatchObject({ kind: "answered", result: { outcome: { kind: "agreed", applications: [{ feature: "browser-menu", state: "enabled" }] } } })
  await eventually(() => drawn.length === 4, "the menu")
  expect(drawn).toEqual(["pp-save", "pp-save-quick", "pp-save-later", "pp-save-choose"])
})
