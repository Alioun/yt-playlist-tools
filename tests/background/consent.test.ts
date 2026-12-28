import { afterEach, expect, test } from "bun:test"
import { cleanup, render, screen, waitFor } from "@testing-library/svelte"
import userEvent from "@testing-library/user-event"
import { fakeBrowser } from "wxt/testing/fake-browser"
import type { Background } from "../../src/background/boot"
import type { Backend } from "../../src/ui/backend/backend"
import { OnboardingPage } from "../../src/ui/onboarding"
import { startFirstRun } from "../../src/ui/onboarding/start"
import { englishI18n } from "../../tools/fixtures/localization/scripted"
import { acct, browser, documented, started } from "./world"
import { accepted } from "../../tools/fixtures/consent-recovery/cases"

const running: Background[] = []
afterEach(async () => {
  cleanup()
  for (const background of running.splice(0)) await background.dispose().catch(() => {})
})

// A signed-in YouTube tab with the queue button on, whose site core has said hello and runs the feature.
async function queueButtonTab(more: Record<string, unknown> = {}) {
  const world = browser({})
  await world.seed({ "doc:settings": documented("settings", { queueButton: { on: true, feedback: true, corner: "top-left" }, ...more }) })
  world.tabs.open(1, "https://www.youtube.com/", { active: true })
  const w = world.worker()
  running.push(w.background)
  await started(w)
  const hello = (await w.hello(1)) as { result: { features: { id: string }[] } | null }
  expect(hello.result?.features.map(feature => feature.id)).toEqual(["queue-button"])
  return { world, w }
}

test("withdrawing consent in Settings sends every open YouTube tab a view with no features, so its site core tears them down", async () => {
  const { world, w } = await queueButtonTab()

  expect(await w.settings.call("ui.withdraw", { expected: { v: 2, at: 1 } })).toEqual({ kind: "answered", result: { kind: "withdrawn" } })
  expect(world.site.views.at(-1)).toMatchObject({ site: "www", signedIn: true, acct, features: [], statuses: [], notices: [] })
})

test("withdrawing consent leaves the toolbar icon saying that Perchling waits for it", async () => {
  const { world, w } = await queueButtonTab()
  const shown = () => world.badges.filter(badge => Array.isArray(badge) && badge[0] === "text" && !("tabId" in badge[1])).at(-1)
  await waitFor(() => expect(shown()).toEqual(["text", { text: "" }]))

  expect(await w.settings.call("ui.withdraw", { expected: { v: 2, at: 1 } })).toEqual({ kind: "answered", result: { kind: "withdrawn" } })
  await waitFor(() => expect(shown()).toEqual(["text", { text: "!" }]))
})

test("the toolbar icon says so too when the browser reports the withdrawal's storage change late", async () => {
  const { world, w } = await queueButtonTab()
  // No repaint is due any more.
  await Bun.sleep(400)
  fakeBrowser.storage.onChanged.removeAllListeners()
  expect(await w.settings.call("ui.withdraw", { expected: { v: 2, at: 1 } })).toEqual({ kind: "answered", result: { kind: "withdrawn" } })
  await waitFor(() => expect(world.badges).toContainEqual(["text", { text: "!" }]))

  const before = world.badges.length
  expect(await w.onboarding.call("ui.heldAgree", { action: "agree", displayedVersion: 2 })).toMatchObject({ kind: "answered", result: { kind: "agreed" } })
  await waitFor(() => expect(world.badges.slice(before)).toContainEqual(["text", { text: "" }]))
  expect(world.badges.at(-1)).toEqual(["title", { title: "Perchling" }])
})

test("a key's answer on a tab gives way to the withdrawal, and then to the agreement", async () => {
  const { world, w } = await queueButtonTab({ anyTabKeys: { on: true, feedback: true } })
  const own = () => ["text", "title"].map(kind => (world.badges as [string, Record<string, unknown>][]).filter(([name, details]) => name === kind && details.tabId === 1).at(-1)?.[1])
  const { onCommand } = w.native.commands as unknown as { onCommand: { listeners: Set<(name: string) => void> } }
  for (const listener of [...onCommand.listeners]) listener("watch-later-current-video")
  await waitFor(() =>
    expect(own()).toEqual([
      { text: "✕", tabId: 1 },
      { title: expect.any(String), tabId: 1 }
    ])
  )

  expect(await w.settings.call("ui.withdraw", { expected: { v: 2, at: 1 } })).toEqual({ kind: "answered", result: { kind: "withdrawn" } })
  await waitFor(() =>
    expect(own()).toEqual([
      { text: null, tabId: 1 },
      { title: "Perchling is waiting for your OK", tabId: 1 }
    ])
  )
  expect(await w.onboarding.call("ui.heldAgree", { action: "agree", displayedVersion: 2 })).toMatchObject({ kind: "answered", result: { kind: "agreed" } })
  await waitFor(() =>
    expect(own()).toEqual([
      { text: null, tabId: 1 },
      { title: "Perchling", tabId: 1 }
    ])
  )
})

test("a storage change from elsewhere while consent is held doesn't stop the next Agree", async () => {
  const { w } = await queueButtonTab()
  expect(await w.settings.call("ui.withdraw", { expected: { v: 2, at: 1 } })).toEqual({ kind: "answered", result: { kind: "withdrawn" } })
  expect(await w.settings.call("ui.pausedWork", { action: "read" })).toEqual({ kind: "answered", result: { kind: "work", jobs: [] } })

  await fakeBrowser.storage.local.set({ "synthetic:elsewhere": 1 })
  expect(await w.onboarding.call("ui.heldAgree", { action: "agree", displayedVersion: 2 })).toMatchObject({ kind: "answered", result: { kind: "agreed" } })
  expect(await fakeBrowser.storage.local.get("synthetic:elsewhere")).toEqual({ "synthetic:elsewhere": 1 })
})

test("Clear all in Settings answers that it cleared this browser, after the open tab's features are torn down", async () => {
  const { world, w } = await queueButtonTab()

  const review = await w.settings.call("ui.clearAll", { action: "review", alsoSynced: false })
  if (review.kind !== "answered" || review.result.kind !== "reviewed") throw new Error(`No review: ${JSON.stringify(review)}`)
  const cleared = await w.settings.call("ui.clearAll", { action: "confirm", review: review.result.review, alsoSynced: false })
  expect(cleared).toMatchObject({ kind: "answered", result: { kind: "clear-result", scope: "local", erasure: "confirmed", outcome: "cleared", stage: "complete" } })
  expect(world.site.views.at(-1)).toMatchObject({ acct, features: [] })
  expect(await w.settings.call("ui.clearAll", { action: "review", alsoSynced: false }), "the fresh routes take the next request").toMatchObject({
    kind: "answered",
    result: { kind: "reviewed" }
  })
})

test("after withdrawing, Settings still reads paused work from the held store, also after the worker restarts, and features stay stopped", async () => {
  const { world, w } = await queueButtonTab()
  const read = { action: "read" } as const
  const work = { kind: "answered", result: { kind: "work", jobs: [] } } as const
  expect(await w.settings.call("ui.pausedWork", read)).toEqual(work)

  expect(await w.settings.call("ui.withdraw", { expected: { v: 2, at: 1 } })).toEqual({ kind: "answered", result: { kind: "withdrawn" } })
  expect(await w.settings.call("ui.pausedWork", read), "after withdrawal").toEqual(work)
  expect(await w.popup.call("ui.gather", {}), "Gather stays stopped").toMatchObject({ kind: "answered", result: { kind: "unavailable" } })

  await w.background.dispose()
  const again = world.worker()
  running.push(again.background)
  await again.background.ready
  expect(await again.settings.call("ui.pausedWork", read), "after the worker restarts").toEqual(work)
  expect(await again.popup.call("ui.gather", {}), "Gather stays stopped after the restart").toMatchObject({ kind: "answered", result: { kind: "unavailable" } })
})

test("while consent is held after a restart, Clear all in Settings still clears this browser", async () => {
  const { world, w } = await queueButtonTab()
  expect(await w.settings.call("ui.withdraw", { expected: { v: 2, at: 1 } })).toEqual({ kind: "answered", result: { kind: "withdrawn" } })
  await w.background.dispose()
  const again = world.worker()
  running.push(again.background)
  await again.background.ready

  const review = await again.settings.call("ui.clearAll", { action: "review", alsoSynced: false })
  if (review.kind !== "answered" || review.result.kind !== "reviewed") throw new Error(`No review: ${JSON.stringify(review)}`)
  const cleared = await again.settings.call("ui.clearAll", { action: "confirm", review: review.result.review, alsoSynced: false })
  expect(cleared).toMatchObject({ kind: "answered", result: { kind: "clear-result", erasure: "confirmed", outcome: "cleared" } })
})

// The first-run page in its own tab, which the popup's and Settings' Review opens.
function openFirstRunPage(backend: Backend) {
  const page = {
    backend,
    i18n: englishI18n(),
    platform: { browser: "chrome", os: "linux" } as const,
    private: false,
    windowId: null,
    version: "2.0.0",
    beta: false,
    open() {},
    openSettings() {},
    openFirstRun() {},
    applyTheme() {},
    canonical: async () => englishI18n(),
    commands: { read: async () => ({ kind: "unavailable" }) as const, named: async () => null }
  }
  render(OnboardingPage, { ...startFirstRun(page as never), markSrc: "mark.svg" })
}

for (const on of [false, true]) {
  test(`reviewing the queue disclosure keeps the queue button ${on ? "on" : "off"} and leaves queue saving off`, async () => {
    const world = browser({})
    const consent = { v: 1, at: 1 }
    const settings = documented("settings", { queueButton: { on, feedback: true, corner: "top-left" } })
    await world.seed({
      device: { id: "e2e-device", consent, syncOn: false },
      "doc:settings": settings,
      ...(on
        ? {
            "consent:state": {
              v: 1,
              kind: "consent-state",
              deviceId: "e2e-device",
              generation: 1,
              lastAgreementAt: 1,
              legacyBasis: { kind: "observed", agreement: consent },
              state: { kind: "agreed", current: consent, prior: null }
            }
          }
        : {})
    })
    world.tabs.open(1, "https://www.youtube.com/", { active: true })
    const w = world.worker()
    running.push(w.background)
    await started(w)
    expect(await w.popup.call("ui.gather", {})).toMatchObject({ kind: "answered", result: { kind: "unavailable" } })
    expect(await w.onboarding.call("ui.heldAgree", { action: "agree", displayedVersion: 1 })).toEqual({ kind: "answered", result: { kind: "refused", reason: "update-needed" } })
    openFirstRunPage(w.onboarding)
    await screen.findByRole("heading", { name: "Before you continue" }, { timeout: 10_000 })
    expect(screen.getByText(/The thumbnail button now adds to a playing YouTube queue/)).toBeVisible()
    expect(screen.queryByRole("checkbox")).toBeNull()
    await userEvent.click(screen.getByRole("button", { name: "Agree" }))
    await screen.findByText("You agreed again.", undefined, { timeout: 10_000 })
    const stored = await fakeBrowser.storage.local.get(["device", "doc:settings", "queueRestore.v1"])
    expect(stored.device).toMatchObject({ consent: { v: 2 }, syncOn: false })
    expect(stored["doc:settings"]).toEqual(settings)
    expect(stored["queueRestore.v1"]).toBeUndefined()
    const hello = (await w.hello(1)) as { result: { features: { id: string }[] } | null }
    expect(hello.result?.features.map(feature => feature.id) ?? []).toEqual(on ? ["queue-button"] : [])
  })
}

// The browser listeners the running background holds, which a second set of services or a leftover Registrar would add to.
function permissionListeners(w: { native: unknown }) {
  const { onAdded, onRemoved } = (w.native as { permissions: Record<"onAdded" | "onRemoved", { listeners: Set<unknown> }> }).permissions
  return onAdded.listeners.size + onRemoved.listeners.size
}

test("after withdrawing, Review's page asks only to agree again, saves consent alone, and the running worker turns the features back on once", async () => {
  const { w } = await queueButtonTab()
  const listening = permissionListeners(w)
  expect(await w.settings.call("ui.withdraw", { expected: { v: 2, at: 1 } })).toEqual({ kind: "answered", result: { kind: "withdrawn" } })
  const settingsBefore = (await fakeBrowser.storage.local.get("doc:settings"))["doc:settings"]

  openFirstRunPage(w.onboarding)
  await screen.findByRole("heading", { name: "Before you continue" }, { timeout: 10_000 })
  expect(screen.getByText("You withdrew your consent, so Perchling reads nothing from YouTube. It kept your settings. Agree again to turn your features back on.")).toBeTruthy()
  await userEvent.click(screen.getByRole("button", { name: "Agree" }))
  await screen.findByText("You agreed again.", undefined, { timeout: 10_000 })
  expect(screen.getByText("Perchling is on again.")).toBeTruthy()

  const { device } = await fakeBrowser.storage.local.get("device")
  expect((device as { consent: { v: number; at: number } | null }).consent).toMatchObject({ v: 2 })
  expect((await fakeBrowser.storage.local.get("doc:settings"))["doc:settings"], "Agree changes no settings").toEqual(settingsBefore)
  const hello = (await w.hello(1)) as { result: { features: { id: string }[] } | null }
  expect(
    hello.result?.features.map(feature => feature.id),
    "the same worker runs the features again"
  ).toEqual(["queue-button"])

  expect(await w.onboarding.call("ui.heldAgree", { action: "agree", displayedVersion: 2 }), "a second Agree finds consent no longer held").toEqual({ kind: "answered", result: { kind: "not-held" } })
  expect(permissionListeners(w), "one set of services and one Registrar listen, as before the withdrawal").toBe(listening)
})

test("after withdrawing with the 1.x note still pending, Review's page asks only to agree again instead of showing the note", async () => {
  const details = {
    from: "1.4.5",
    autoAdd: { kept: 0, dropped: 0 },
    pct: { value: 50, wasUnset: false, authorised: true },
    feedback: true,
    shortcut: { raw: "", key: null, playlist: false, note: "none" },
    credentialsDeleted: true
  }
  const upgradeNote = { state: "pending", details, opened: true, seen: true, reopened: false }
  const world = browser({})
  await world.seed({ device: { id: "e2e-device", consent: { v: 2, at: 1 }, syncOn: false, upgradeNote } })
  const w = world.worker()
  running.push(w.background)
  await w.background.ready
  expect(await w.settings.call("ui.withdraw", { expected: { v: 2, at: 1 } })).toEqual({ kind: "answered", result: { kind: "withdrawn" } })

  openFirstRunPage(w.onboarding)
  await screen.findByText("You withdrew your consent, so Perchling reads nothing from YouTube. It kept your settings. Agree again to turn your features back on.", undefined, {
    timeout: 10_000
  })
  expect(screen.queryByText("YouTube Playlist Tools is now Perchling")).toBeNull()
  await userEvent.click(screen.getByRole("button", { name: "Agree" }))
  await screen.findByText("You agreed again.", undefined, { timeout: 10_000 })
  const { device } = await fakeBrowser.storage.local.get("device")
  expect(device, "the note waits for its own Agree once consent is back").toMatchObject({ consent: { v: 2 }, upgradeNote: { state: "pending" } })
})

test("two held Agrees arriving while the worker starts activate one set of services", async () => {
  const { world, w } = await queueButtonTab()
  const listening = permissionListeners(w)
  await w.settings.call("ui.withdraw", { expected: { v: 2, at: 1 } })
  await w.background.dispose()

  const again = world.worker()
  running.push(again.background)
  const agrees = await Promise.all([again.onboarding.call("ui.heldAgree", { action: "agree", displayedVersion: 2 }), again.onboarding.call("ui.heldAgree", { action: "agree", displayedVersion: 2 })])
  await again.background.ready
  expect(agrees.filter(answer => answer.kind === "answered" && answer.result.kind === "agreed")).toHaveLength(1)
  expect(agrees).toContainEqual({ kind: "answered", result: { kind: "agreed", paused: 0, features: true } })
  expect(again.background.lifecycle.state().kind).toBe("active")
  expect(permissionListeners(again), "startup and concurrent Agree bind only one Registrar and one set of services").toBe(listening)
  const hello = (await again.hello(1)) as { result: { features: { id: string }[] } | null }
  expect(hello.result?.features.map(feature => feature.id)).toEqual(["queue-button"])
  expect(await again.onboarding.call("ui.heldAgree", { action: "agree", displayedVersion: 2 })).toEqual({ kind: "answered", result: { kind: "not-held" } })
  expect(permissionListeners(again)).toBe(listening)
})

test.each([1, 2])("a removal paused under consent %i still needs Continue after Agree", async version => {
  const withdrawn = await accepted()
  if (version === 1) {
    const prior = { v: 1, at: 1 }
    const control = withdrawn.local["consent:state"]
    const removal = withdrawn.local["pending:account-removal"]
    if (!control || typeof control !== "object" || Array.isArray(control) || !removal || typeof removal !== "object" || Array.isArray(removal)) throw Error("Missing withdrawal")
    control.legacyBasis = { kind: "observed", agreement: prior }
    control.state = { kind: "withdrawn", prior }
    removal.consent = prior
  }
  // WXT's fake storage reads a stored null as absent, so this removal starts without a remembered account to clear.
  delete withdrawn.local.lastAccount
  const world = browser({})
  await world.seed(withdrawn.local)
  await fakeBrowser.storage.session.set(withdrawn.session)
  world.tabs.open(1, "https://www.youtube.com/", { active: true })
  const w = world.worker()
  running.push(w.background)
  await w.background.ready
  expect(w.background.lifecycle.state().kind).toBe("held")
  expect(await w.onboarding.call("ui.heldAgree", { action: "agree", displayedVersion: 2 })).toEqual({ kind: "answered", result: { kind: "agreed", paused: 1, features: false } })
  expect(w.background.lifecycle.state().kind).toBe("held")
  const work = await w.settings.call("ui.pausedWork", { action: "read" })
  if (work.kind !== "answered" || work.result.kind !== "work" || work.result.jobs.length !== 1) throw Error("Missing paused removal")
  expect(work.result.jobs[0]?.job).toBe("removal")
  const payload = { action: "continue", id: work.result.jobs[0]!.id } as const
  expect(await w.settings.call("ui.pausedWork", payload)).toEqual({ kind: "answered", result: { kind: "continued", jobs: [] } })
  expect(w.background.lifecycle.state().kind).toBe("active")
  const listening = permissionListeners(w)
  const hello = (await w.hello(1)) as { result: { features: unknown[] } | null }
  expect(hello.result, "feature routes answer after Continue without a restart").toMatchObject({ features: [] })
  expect(await w.settings.call("ui.pausedWork", payload), "the old Continue cannot run twice").toEqual({ kind: "answered", result: { kind: "refused", reason: "unavailable" } })
  expect(permissionListeners(w)).toBe(listening)
})
