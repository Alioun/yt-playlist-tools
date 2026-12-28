import assert from "node:assert/strict"
import { key, until, wait } from "./bench.mjs"

/** YouTube Music as a user finds it: its settings, its page and its two features. */
export const buttons = { bar: "Save on the player bar", next: "Play next", queue: "Add to queue", save: "Save to playlist", like: "Like" }
export const keys = { picker: key("KeyP"), next: key("KeyN"), queue: key("KeyQ"), save: key("KeyS"), like: key("KeyL") }
export const actions = "music-actions"
export const shortcuts = "music-keys"
export const playing = "syntheticP0"
export const address = video => `https://music.youtube.com/watch?v=${video}`
export const startQueue = [playing, "syntheticQ1", "syntheticQ2", "syntheticQ3"]
const only = (all, chosen) => Object.fromEntries(Object.keys(all).map(name => [name, chosen.includes(name) ? (all[name].code ? all[name] : true) : all[name].code ? null : false]))
const settings = (shown, pressed) => ({
  musicActions: { preset: true, buttons: only(buttons, shown) },
  musicKeys: { preset: true, keys: only(keys, pressed) }
})
export const notice = /isn't working right now because YouTube Music changed something|aren't working right now because YouTube Music changed something/

export async function start(bench, shown, pressed, { lost = [], youtube = false } = {}) {
  bench.server.lost = lost
  const features = [...(shown.length ? [actions] : []), ...(pressed.length ? [shortcuts] : []), ...(youtube ? ["watch-button"] : [])]
  await bench.setup({ ...settings(shown, pressed), watchButton: { on: youtube } }, features, youtube ? 4 : 2)
  return openMusic(bench, lost)
}
async function openMusic(bench, lost = []) {
  bench.server.lost = lost
  const page = await bench.open(address(playing))
  await settled(page)
  return use(bench, page)
}
export async function settled(page) {
  await page.waitForFunction(() => window.fixture?.queue.length === 4)
  // Perchling looks at a page once it has settled, 3 to 3.5 seconds in.
  await wait(4500)
}
/** What a user does and sees on one page of either site. `own` names the keys that page answers to. */
export function use(bench, page, { site = "music", own = keys } = {}) {
  const writes = () => bench.server.writes.length
  const user = {
    page,
    site,
    writes,
    async play(video) {
      await page.goto(address(video))
      await settled(page)
    },
    queue: () => page.evaluate(() => window.fixture.queue),
    take: name => page.evaluate(name => window.fixture.take(name), name),
    give: name => page.evaluate(name => window.fixture.give(name), name),
    resetQueue: () => page.evaluate(() => window.fixture.reset()),
    toasts: () => page.evaluate(() => window.fixture.toasts),
    async notices(own) {
      const toasts = await user.toasts()
      // A failed press names its key in brackets. That is an answer, not the one-time notice.
      return toasts.filter(text => notice.test(text) && !/^[^(]+ \([^)]+\) (isn't|aren't)/.test(text) && (!own || text.includes(own)))
    },
    async clearToasts() {
      await page.evaluate(() => window.fixture.clearToasts())
    },
    expectToast: words => until("the page said " + words, user.toasts, toasts => toasts.some(text => text.includes(words))),
    /** Points at an item, or at nothing. */
    async point(at) {
      await page.mouse.move(2, 2)
      if (at) await page.locator(at).locator("a, span").first().hover()
      await wait(400)
    },
    labels: at =>
      page
        .locator(at)
        .locator("pp-music-actions button")
        .evaluateAll(nodes => nodes.map(node => node.getAttribute("aria-label").split(":")[0])),
    async labelsAt(at) {
      await user.point(at)
      return user.labels(at)
    },
    async click(at, name) {
      await user.point(at)
      await page.locator(at).locator("pp-music-actions").getByRole("button", { name }).click()
    },
    async strike(name, at) {
      await user.point(at)
      await page.keyboard.press("Alt+" + own[name].char)
    },
    /** Strikes a key until `ready` shows. While Firefox wakes the background, the page asks for another press. */
    async strikeFor(ready, name, at) {
      await user.strike(name, at)
      if (
        await ready.waitFor({ timeout: 6000 }).then(
          () => true,
          () => false
        )
      )
        return
      await user.expectToast("Try again in a moment")
      await user.strike(name, at)
      await ready.waitFor()
    },
    bar: page.locator("pp-music-actions[data-kind=bar]").getByRole("button").first(),
    picker: page.locator("pp-picker"),
    row: name => user.picker.getByRole("checkbox", { name }),
    /** Picks a playlist in the open picker and waits for the one write that follows. */
    async pick(name, video, playlist) {
      const before = writes()
      await user.row(name).click()
      await until("the save reached YouTube", writes, count => count > before)
      await wait(700)
      assert.deepEqual(bench.server.writes.slice(before), [{ playlist, actions: [["add", video]] }])
      await page.keyboard.press("Escape")
      await user.picker.waitFor({ state: "detached" })
    },
    /** A press that must open no picker and write nothing. */
    async opensNothing(press) {
      const before = writes()
      await press()
      await wait(1200)
      assert.equal(await user.picker.count(), 0, "no picker opens")
      assert.equal(writes(), before, "nothing is written")
    }
  }
  return user
}

/** Checks one feature's rating in Settings, and the popup's line for it. The popup leaves out the rating where the reason says enough. */
export async function rate(bench, user, feature, rating, ...words) {
  await bench.expectRating(feature, user.site, rating, words[0])
  const expected = words.length ? words : [rating]
  await bench.popup(user.page.windowId, user.site === "music" ? "YouTube Music" : "YouTube", popup => (rating === "Working" ? popup.expectQuiet(feature) : popup.expect(feature, ...expected)), {
    known: user.known
  })
}
