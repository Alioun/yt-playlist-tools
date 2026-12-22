import { afterEach, expect, test } from "bun:test"
import { defineRaw } from "../../../page/live-read.specimens"
import { episode, other, pageHeader, searchRow } from "../../../../tools/fixtures/items-music/episode"
import { flush, musicFixture } from "../../../../tools/fixtures/items-music/harness"
import { musicWorld } from "../../../../tools/fixtures/music-quick/specimens"
import { focusVisibility, press } from "../../../../tools/fixtures/pointer-keys/harness"
import { englishI18n } from "../../../../tools/fixtures/localization/scripted"
import { wireView } from "../../../../tools/fixtures/tab-view/cases"
import { musicActions } from "./feature"
import { musicKeys } from "../music-keys/feature"

const cleanups: (() => void)[] = []
afterEach(() => { for (const cleanup of cleanups.splice(0).reverse()) cleanup() })

const key = { opener: "music-keys", feedback: false, by: "key" } as const
const row = "ytmusic-responsive-list-item-renderer"
const header = "ytmusic-responsive-header-renderer"
const label = (name: string) => `${name}: Example episode`
const unknown = "Couldn't tell which item you meant. Point at it again, or use the player."

async function setup(raw: unknown, tag = row, queue = true) {
  const h = await musicFixture(true)
  cleanups.push(h.dispose)
  const base = wireView("music", false)
  if (base.site !== "music") throw Error("Expected Music")
  const next = { code: "KeyN", char: "n", ctrl: false, alt: true, shift: false, meta: false }
  const view = { ...base, features: base.features.map(feature => {
    if (feature.id === "music-actions") return { ...feature, options: { ...feature.options, buttons: { ...feature.options.buttons, queue } } }
    if (feature.id === "music-keys") return { ...feature, options: { ...feature.options, keys: { ...feature.options.keys, next } } }
    return feature
  }) }
  const w = musicWorld({ view, items: h.items })
  cleanups.push(w.dispose)
  h.player()
  h.setMetadata({ title: "Song", artist: "Artist", artwork: [] })
  const element = document.createElement(tag)
  defineRaw(element, "data", raw)
  const anchor = document.createElement("a")
  anchor.href = `/browse/MPED${episode}`
  const menu = document.createElement("ytmusic-menu-renderer")
  element.append(anchor, menu)
  if (tag === header) {
    const box = document.createElement("div")
    box.id = "action-buttons"
    box.append(menu)
    element.append(box)
  }
  h.app.append(element)
  void musicKeys.start({ site: "music", scope: h.owner(), items: h.items, quick: w.quick, keys: w.keys, view: { read: () => view, subscribe: () => () => {} } })
  void musicActions.start({
    site: "music", scope: h.owner(), document, i18n: englishI18n(), os: "windows",
    view: { read: () => view, subscribe: () => () => {} }, items: h.items, page: h.link, quick: w.quick,
    actions: { playlists: async () => ({ kind: "cached", listing: { rows: [], at: 0 } }) },
    notices: { wouldAct: feature => { w.notices.push(feature) } }, preload() {}
  })
  const buttons = () => [...element.querySelector("pp-music-actions")?.shadowRoot?.querySelectorAll("button") ?? []]
  return {
    h, w, element, anchor, buttons,
    labels: () => buttons().map(button => button.getAttribute("aria-label")),
    read: () => h.link.run({ job: { kind: "itemInfo" } }, { target: element }),
    async point(source: "hover" | "focus" = "hover") {
      if (source === "hover") {
        h.stack.set([anchor])
        anchor.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }))
      } else {
        cleanups.push(focusVisibility(anchor).restore)
        anchor.focus()
      }
      await flush()
      await flush()
    }
  }
}

for (const source of ["hover", "focus"] as const) {
  test(`an episode link alone supports both controls and the pointed shortcut on ${source}`, async () => {
    const f = await setup(searchRow())
    await f.point(source)
    expect(f.labels()).toEqual([label("Play next"), label("Add to queue")])
    expect(press(f.anchor, { code: "KeyN", key: "n" }).defaultPrevented).toBe(true)
    await flush()
    await flush()
    await flush()
    expect(f.w.sent("queueInsert")).toEqual([{ kind: "queueInsert", position: "next", endpoint: searchRow().menu.menuRenderer.items[0]!.menuServiceItemRenderer.serviceEndpoint }])
  })

  test(`a mismatched episode link on ${source} blocks both controls and every shortcut attempt`, async () => {
    const f = await setup(searchRow({ linked: false }))
    f.anchor.href = `/browse/MPED${other}`
    await f.point(source)
    expect(f.labels()).toEqual([])
    for (let i = 0; i < 2; i++) expect((await f.w.quick.press("next", key)).text).toBe(unknown)
    expect(f.w.jobs).toEqual([])
    expect(f.h.reads.some(read => read.job === "nowPlaying")).toBe(false)
  })

  test(`a target recycled during the shortcut read after ${source} cannot queue either song`, async () => {
    const f = await setup(searchRow())
    await f.point(source)
    f.h.delayAnswers()
    const result = f.w.quick.press("queue", key)
    await flush()
    expect(f.h.heldAnswers).toBe(1)
    f.anchor.href = `/browse/MPED${other}`
    f.h.releaseAnswers()
    expect((await result).text).toBe(unknown)
    expect(f.w.sent("queueInsert")).toEqual([])
  })
}

test("navigation finds the episode header and a click checks the current command", async () => {
  const f = await setup(pageHeader(), header)
  f.h.navigate()
  f.w.timers.advance(0)
  await flush()
  expect(f.labels()).toEqual([label("Play next"), label("Add to queue")])
  defineRaw(f.element, "data", pageHeader(other))
  f.buttons()[0]!.click()
  await flush()
  await flush()
  expect(f.w.sent("queueInsert")).toEqual([])
  expect(f.w.toast()?.content.text).toBe(unknown)
})

test("a header with no visible links uses the episode play button and menu for both inputs", async () => {
  const f = await setup(pageHeader(), header)
  f.anchor.remove()
  f.w.timers.advance(0)
  await flush()
  f.buttons()[1]!.click()
  await flush()
  await flush()
  f.h.point(f.element)
  await f.w.quick.press("next", key)
  expect(f.w.sent("queueInsert")).toMatchObject([{ position: "end" }, { position: "next" }])
})

test("recycling a row while the button verifies its command cancels the click", async () => {
  const f = await setup(searchRow())
  await f.point()
  f.h.delayAnswers()
  f.buttons()[1]!.click()
  await flush()
  expect(f.h.heldAnswers).toBe(1)
  defineRaw(f.element, "data", searchRow({ declared: other }))
  f.h.releaseAnswers()
  await flush()
  await flush()
  expect(f.w.sent("queueInsert")).toEqual([])
  expect(f.w.toast()?.content.text).toBe(unknown)
  expect(f.labels()).toEqual([])
})

test("a command removed after hover explains the failed click and leaves the other button", async () => {
  const raw = searchRow()
  const f = await setup(raw)
  await f.point()
  raw.menu.menuRenderer.items.pop()
  f.buttons()[1]!.click()
  await flush()
  await flush()
  expect(f.w.sent("queueInsert")).toEqual([])
  expect(f.w.toast()?.content.text).toBe("Add to queue isn't available for this item.")
  expect(f.labels()).toEqual([label("Play next")])
})

test("a conflicting watch link blocks an otherwise matching episode page link", async () => {
  const f = await setup(searchRow())
  const watch = document.createElement("a")
  watch.href = `/watch?v=${other}`
  f.element.append(watch)
  await f.point()
  expect(f.labels()).toEqual([])
  expect((await f.w.quick.press("next", key)).text).toBe(unknown)
  expect(f.w.sent("queueInsert")).toEqual([])
  watch.href = `/watch?v=${episode}`
  await f.point()
  expect(f.buttons()).toHaveLength(2)
})

for (const index of [0, 1]) {
  for (const damage of ["absent", "position", "empty queue"]) {
    test(`episode command ${index} with ${damage} leaves only the other action available`, async () => {
      const raw = searchRow()
      const menu = raw.menu.menuRenderer.items
      const command = menu[index]!.menuServiceItemRenderer.serviceEndpoint.queueAddEndpoint
      if (damage === "absent") menu.splice(index, 1)
      if (damage === "position") command.queueInsertPosition = "INVALID"
      if (damage === "empty queue") Reflect.deleteProperty(command.queueTarget, "onEmptyQueue")
      const f = await setup(raw)
      await f.point()
      expect(f.labels()).toEqual([label(index ? "Play next" : "Add to queue")])
      expect(f.h.signals.filter(signal => signal.job === "itemInfo")).toHaveLength(damage === "absent" ? 0 : 1)
      expect((await f.w.quick.press(index ? "queue" : "next", key)).text).toBe(`${index ? "Add to queue" : "Play next"} isn't available for this item.`)
      expect(f.w.sent("queueInsert")).toEqual([])
      await f.w.quick.press(index ? "next" : "queue", key)
      expect(f.w.sent("queueInsert")).toMatchObject([{ position: index ? "next" : "end" }])
    })
  }
}

test("queue conflicts reject the entire episode, even in a damaged command", async () => {
  const f = await setup(searchRow())
  for (const damaged of [true, false]) for (const empty of [true, false]) {
    const raw = searchRow({ linked: false })
    const command = raw.menu.menuRenderer.items[1]!.menuServiceItemRenderer.serviceEndpoint.queueAddEndpoint
    if (damaged) command.queueInsertPosition = "INVALID"
    if (empty) command.queueTarget.onEmptyQueue.watchEndpoint.videoId = other
    else command.queueTarget.videoId = other
    defineRaw(f.element, "data", raw)
    expect(await f.read()).toMatchObject({ ok: false, reason: "unavailable" })
  }
})

test("every readable episode menu without queue commands reports locally and the next item works", async () => {
  const raw = searchRow()
  raw.menu.menuRenderer.items.length = 0
  const f = await setup(raw)
  for (let i = 0; i < 2; i++) expect(await f.read()).toMatchObject({ ok: true, data: { kind: "episode", endpoints: {} } })
  expect(f.h.signals.filter(signal => signal.job === "itemInfo")).toHaveLength(2)
  expect(JSON.stringify(f.h.signals)).not.toContain(episode)
  expect(JSON.stringify(f.h.signals)).not.toContain("Example episode")
  Reflect.deleteProperty(raw, "menu")
  expect(await f.read()).toMatchObject({ ok: false, reason: "unavailable" })
  defineRaw(f.element, "data", searchRow())
  await f.point()
  expect(f.buttons()).toHaveLength(2)
  expect(f.w.notices).toEqual([])
})

test("the play button, declared video, title and commands must identify the same episode", async () => {
  const valid = searchRow()
  const f = await setup(valid)
  const wrongTitle = structuredClone(valid)
  const run = wrongTitle.flexColumns[0]!.musicResponsiveListItemFlexColumnRenderer.text.runs[0]!
  if (!run.navigationEndpoint) throw Error("Expected episode title link")
  run.navigationEndpoint.browseEndpoint.browseId = `MPED${other}`
  const noPlay = searchRow()
  Reflect.deleteProperty(noPlay, "overlay")
  for (const raw of [
    wrongTitle,
    noPlay,
    { ...valid, videoId: other },
    { ...valid, navigationEndpoint: { watchEndpoint: { videoId: other } } },
    { ...valid, musicVideoType: "MUSIC_VIDEO_TYPE_ATV" }
  ]) {
    defineRaw(f.element, "data", raw)
    expect(await f.read()).toMatchObject({ ok: false, reason: "unavailable" })
  }
  expect(f.w.sent("queueInsert")).toEqual([])
})

test("a conflicting command blocks the other shortcut even if its own button is disabled", async () => {
  const raw = searchRow({ linked: false })
  const f = await setup(raw, row, false)
  raw.menu.menuRenderer.items[1]!.menuServiceItemRenderer.serviceEndpoint.queueAddEndpoint.queueTarget.videoId = other
  await f.point()
  expect(f.labels()).toEqual([])
  expect((await f.w.quick.press("next", key)).text).toBe(unknown)
  expect(f.w.sent("queueInsert")).toEqual([])
})
