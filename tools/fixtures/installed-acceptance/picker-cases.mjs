import assert from "node:assert/strict"
import { key, until, wait } from "./bench.mjs"
import * as music from "./music-page.mjs"
import * as youtube from "./www-page.mjs"

// Ticket 18, .scratch/feature-health/issues/18-picker-recovery.md. Each case below is one of its acceptance cases.
const { rate } = music
const list = "Fixture list"
const spare = "Fixture spare"
const third = "Fixture third"
const ids = { [list]: "PL_synthetic", [spare]: "PL_spare", [third]: "PL_third" }
const quickSave = { www: "quick-save", music: "music-save" }
const add = (playlist, video) => ({ playlist: ids[playlist], actions: [["add", video]] })

/**
 * One page with the picker open to every way of choosing a playlist. YouTube chooses for its first playlist shortcut, YouTube Music for one-click Save.
 * With `shortcut` YouTube Music chooses for that playlist shortcut too.
 */
async function start(bench, site, { shortcut = site === "www", tab = site === "music" } = {}) {
  const onMusic = site === "music"
  bench.server.playlists.set("PL_third", { title: third, entries: [] })
  if (!onMusic) bench.server.items = [1, 2, 3, 4].map(n => ({ id: "card" + n, video: "syntheticC" + n }))
  const own = onMusic ? { save: key("KeyE"), picker: key("KeyP"), one: key("KeyS"), two: key("KeyD") } : undefined
  const chosen = { ...youtube.settings(), ...(onMusic ? { musicKeys: { preset: true, keys: { save: own.save, picker: own.picker } } } : {}) }
  await bench.setup(chosen, [youtube.cardKeys, youtube.watchButton, ...(onMusic ? [music.shortcuts] : [])], 4)
  let user
  if (onMusic) {
    const page = await bench.open(music.address(music.playing))
    await music.settled(page)
    user = music.use(bench, page, { own })
    // YouTube Music's own list may come without check marks, and then it asks this tab.
    if (tab) await bench.open(youtube.address("syntheticW1"), { windowId: page.windowId, active: false })
  } else user = await youtube.visit(bench)
  const target = shortcut ? youtube.first : { kind: quickSave[site] }
  // YouTube's one-click Save has no key. It is a row in the menu of the button under the video, so it saves the video that plays.
  const byButton = !onMusic && !shortcut
  const name = shortcut ? "This shortcut" : "One-click Save"
  const line = playlist => user.picker.locator("li.playlist-row").filter({ hasText: playlist })
  const toast = user.page.locator("pp-toast-layer")
  const told = {
    now: playlist => `${name} now uses ${playlist}.`,
    still: playlist => (playlist ? `${name} still uses ${playlist}.` : `${name} has no playlist.`),
    unverified: `Couldn't verify the playlist for ${shortcut ? "This shortcut" : "one-click Save"}.`
  }
  return Object.assign(user, {
    target,
    told,
    saved: playlist => `Saved this ${onMusic ? "song" : "video"} to ${playlist}`,
    feature: onMusic ? music.shortcuts : youtube.cardKeys,
    at: n => (onMusic ? "#row" : "#card") + n,
    video: n => (byButton ? youtube.playing : (onMusic ? "syntheticR" : "syntheticC") + n),
    /** The key that saves to the playlist this case chooses. */
    key: shortcut ? "one" : "save",
    press: n => (byButton ? user.saveOnce() : user.strike(user.key, user.at(n))),
    /** Presses that key while it has no playlist and gets to the picker that chooses one. */
    async choose(n, ready = line(list)) {
      await user.page.bringToFront()
      if (byButton) {
        await user.saveOnce()
        return ready.waitFor()
      }
      const offer = toast.getByRole("button", { name: "Choose" })
      await user.strikeFor(shortcut ? offer : user.picker, user.key, user.at(n))
      if (shortcut) await offer.click()
      await ready.waitFor()
    },
    /** Opens the picker that saves one item and changes no choice. */
    async oneOff(n) {
      await user.page.bringToFront()
      await user.strikeFor(line(list), "picker", user.at(n))
    },
    closed: () => user.picker.waitFor({ state: "detached" }),
    async leave() {
      await user.page.bringToFront()
      await user.page.keyboard.press("Escape")
      await user.closed()
    },
    line,
    mark: playlist => line(playlist).getAttribute("data-check"),
    expectMark: (playlist, mark) =>
      until(
        `${playlist} is marked ${mark}`,
        () => user.mark(playlist),
        seen => seen === mark,
        25000
      ),
    expectLine: (playlist, ...words) =>
      until(
        `the row of ${playlist} says ${words.join(" + ")}`,
        async () => (await line(playlist).innerText()).replace(/\s+/g, " "),
        text => words.every(word => text.includes(word)),
        25000
      ),
    act: words => user.picker.getByRole("button", { name: words, exact: true }),
    async expectActions(playlist, ...expected) {
      const seen = await line(playlist).locator("button.row-action").allInnerTexts()
      assert.deepEqual(seen, expected, "what the row offers")
    },
    async expectWrites(...expected) {
      await until(
        "the saves reach YouTube",
        () => bench.server.writes.length,
        count => count >= expected.length
      )
      await wait(1200)
      assert.deepEqual(bench.server.writes, expected)
    },
    async expectStored(playlist, destination = target) {
      const stored = await bench.stored()
      const seen = destination.kind === "shortcut" ? stored?.targets?.[destination.shortcut] : destination.kind === "music-save" ? stored?.musicSave : stored?.quickSave
      assert.equal(seen ?? null, playlist && ids[playlist], "the stored choice")
    },
    /** The picker closed by itself and one message says where the item is and where the next one goes. */
    async expectChosen(item, playlist, { undo = false } = {}) {
      await user.expectToast(`${item}. ${told.now(playlist)}`)
      await user.closed()
      assert.equal(await toast.getByRole("button", { name: "Undo" }).count(), undo ? 1 : 0, "Undo is offered only for a new entry")
      await user.expectStored(playlist)
    },
    /** No choice was stored, and no message claims one or offers to undo the save. */
    async expectNothingChosen() {
      await user.expectStored(null)
      const said = await user.toasts()
      assert.ok(!said.some(text => /now uses|Undo/.test(text)), "nothing claims a choice or offers Undo: " + said)
    },
    /** Presses what a picker that is still open offers: another playlist, then every action of the first row. */
    async pressEverything() {
      await user.page.bringToFront()
      for (const at of [user.row(spare), ...(await line(list).locator("button.row-action").all()).reverse()])
        await at.click({ timeout: 2000 }).catch(error => {
          // A press may close the picker, and then there is nothing left to press.
          if (error.name !== "TimeoutError") throw error
        })
      await wait(3000)
    },
    /** How often the page tried to save, whether or not it arrived. */
    attempts: () => bench.server.requests.filter(({ path }) => path.endsWith("/edit_playlist")).length,
    holds: (playlist, video) => bench.server.playlists.get(ids[playlist]).entries.push({ videoId: video, setVideoId: "older-" + video }),
    entries: playlist => bench.server.playlists.get(ids[playlist]).entries.map(entry => entry.videoId)
  })
}
const both = (name, run) => ({
  [`${name} on YouTube`]: ({ bench }) => run(bench, "www"),
  [`${name} on YouTube Music`]: ({ bench }) => run(bench, "music")
})
/** The same case for both kinds of destination on each site: a playlist shortcut and one-click Save. */
const all = (name, run) => ({
  ...both(name + ", shortcut", (bench, site) => run(bench, site, { shortcut: true })),
  ...both(name + ", one-click Save", (bench, site) => run(bench, site, { shortcut: false }))
})
/** The background refuses the choice, because the page seems to go by an older one. */
const refusal = { "tab.destination": "outdated" }
const isEdit = path => path.endsWith("/edit_playlist")
const isRead = path => path.endsWith("/get_add_to_playlist")

export const pickerCases = {
  ...both("18-1 pending check marks", async (bench, site) => {
    const user = await start(bench, site)
    user.holds(list, user.video(1))
    let open = () => {}
    const gate = new Promise(resolve => (open = resolve))
    const names = Object.entries(ids).map(([title, playlistId]) => ({ playlistAddToOptionRenderer: { playlistId, title: { simpleText: title } } }))
    // YouTube Music names the playlists itself and waits for the check marks from the YouTube tab.
    bench.server.fault = (path, _, from) => (!isRead(path) ? undefined : from.startsWith("https://music.") ? { body: { contents: names } } : gate)
    if (site === "www") {
      // YouTube answers with the playlists and their marks at once, so there is no row to press before that.
      await user.choose(1, user.picker.getByText("Checking where this video already is"))
      assert.equal(await user.line(list).count(), 0)
      await wait(2500)
    } else {
      await user.choose(1)
      assert.equal(await user.mark(list), "loading")
      await user.row(list).click()
      await wait(2500)
    }
    assert.equal(user.attempts(), 0, "nothing is saved while the marks are on their way")
    await user.expectStored(null)
    open()
    if (site === "www") await user.row(list).click()
    await user.expectChosen("Already in " + list, list)
    await user.expectWrites()
    assert.deepEqual(user.entries(list), [user.video(1)])
  }),

  ...both("18-2 already set elsewhere", async (bench, site) => {
    const user = await start(bench, site)
    await user.choose(1)
    await bench.destination(user.target, undefined, ids[list])
    await user.page.bringToFront()
    await user.row(list).click()
    await user.expectChosen(user.saved(list), list, { undo: true })
    await user.expectWrites(add(list, user.video(1)))
  }),

  ...both("18-3 wrong field, refused settings", async (bench, site) => {
    const user = await start(bench, site, { shortcut: true })
    await user.choose(1)
    await user.line(list).hover()
    await user.act(`Use ${list} for one-click save`).click()
    await user.act(`One-click save goes to ${list}`).waitFor()
    await user.expectStored(list, { kind: quickSave[site] })
    await bench.fault(refusal)
    await user.row(list).click()
    // The pin already names this playlist. The shortcut doesn't.
    await user.expectLine(list, user.saved(list), user.told.still(null))
    await user.expectStored(null)
    await bench.fault({})
    await user.act("Try again").click()
    await user.expectChosen(user.saved(list), list, { undo: true })
    await user.expectWrites(add(list, user.video(1)))
  }),

  ...both("18-4 changed in another tab", async (bench, site) => {
    const user = await start(bench, site)
    await user.choose(1)
    await bench.destination(user.target, undefined, ids[spare])
    await user.page.bringToFront()
    await user.row(list).click()
    await user.expectLine(list, user.saved(list), user.told.still(spare))
    assert.ok((await user.line(list).locator("button.row-action").allInnerTexts()).includes(`Use ${list} instead`))
    await user.expectStored(spare)
    await bench.destination(user.target, ids[spare], ids[third])
    await user.page.bringToFront()
    await user.act(`Use ${list} instead`).click()
    await user.expectLine(list, user.saved(list), user.told.still(third))
    await user.expectStored(third)
    await user.act(`Use ${list} instead`).click()
    await user.expectChosen(user.saved(list), list, { undo: true })
    await user.expectWrites(add(list, user.video(1)))
  }),

  ...both("18-5 lost save reply, saved", async (bench, site) => {
    const user = await start(bench, site)
    await user.choose(1)
    bench.server.fault = path => (isEdit(path) ? "lost" : undefined)
    await user.row(list).click()
    await user.expectLine(list, "In " + list)
    assert.equal(await user.mark(list), "on")
    assert.equal((await user.line(list).innerText()).includes("Saved"), false, "the picker claims no save")
    await user.expectActions(list, "Finish choosing")
    await user.expectStored(null)
    await user.act("Finish choosing").click()
    await user.expectChosen("In " + list, list)
    await user.expectWrites(add(list, user.video(1)))
  }),

  ...both("18-6 lost save reply, unknown", async (bench, site) => {
    const user = await start(bench, site)
    await user.choose(1)
    let readable = true
    bench.server.fault = path => {
      if (isEdit(path)) {
        readable = false
        return "vanished"
      }
      return isRead(path) && !readable ? { body: {} } : undefined
    }
    await user.row(list).click()
    await user.expectLine(list, "Couldn't check this playlist. Refresh before saving to avoid a duplicate.")
    assert.equal(await user.mark(list), "unknown")
    await user.expectActions(list, "Refresh playlists")
    const once = user.attempts()
    await user.row(list).click()
    await wait(3000)
    await user.expectLine(list, "Couldn't check this playlist")
    await user.line(list).getByRole("button", { name: "Refresh playlists" }).click()
    await wait(3000)
    assert.equal(user.attempts(), once, "neither a press nor Refresh saves again")
    assert.equal(await user.mark(list), "unknown")

    // The marks are readable again and show the video isn't there.
    readable = true
    bench.server.fault = path => (isEdit(path) ? "vanished" : undefined)
    await user.line(list).getByRole("button", { name: "Refresh playlists" }).click()
    await user.expectMark(list, "off")
    assert.equal(user.attempts(), once, "Refresh saves nothing")
    await user.row(list).click()
    await user.expectLine(list, "Couldn't save")
    await user.expectActions(list, "Try again")
    bench.server.fault = () => undefined
    await user.act("Try again").evaluate(node => {
      node.click()
      node.click()
    })
    await user.expectChosen(user.saved(list), list, { undo: true })
    await user.expectWrites(add(list, user.video(1)))
  }),

  ...all("18-7 lost settings reply, stored", async (bench, site, kind) => {
    const user = await start(bench, site, kind)
    await user.choose(1)
    await bench.fault({ "tab.destination": "lost" })
    await user.row(list).click()
    await user.expectChosen(user.saved(list), list, { undo: true })
    await user.expectWrites(add(list, user.video(1)))
  }),
  ...all("18-7 lost settings request, unchanged", async (bench, site, kind) => {
    const user = await start(bench, site, kind)
    await user.choose(1)
    await bench.fault({ "tab.destination": "unheard" })
    await user.row(list).click()
    await user.expectLine(list, user.saved(list), "Couldn't save this choice.", user.told.still(null))
    await user.expectActions(list, "Undo", "Try again")
    await user.expectStored(null)
    await bench.fault({})
    await user.act("Try again").click()
    await user.expectChosen(user.saved(list), list, { undo: true })
    await user.expectWrites(add(list, user.video(1)))
  }),
  ...all("18-7 lost settings request, newer choice", async (bench, site, kind) => {
    const user = await start(bench, site, kind)
    await user.choose(1)
    await bench.fault({ "tab.destination": "held" })
    await user.row(list).click()
    await user.expectWrites(add(list, user.video(1)))
    await bench.destination(user.target, undefined, ids[spare])
    await bench.fault({ "tab.destination": "unheard" })
    await user.expectLine(list, user.saved(list), user.told.still(spare))
    await user.expectActions(list, "Undo", `Use ${list} instead`)
    await user.expectStored(spare)
    await bench.fault({})
    await user.page.bringToFront()
    await user.act(`Use ${list} instead`).click()
    await user.expectChosen(user.saved(list), list, { undo: true })
    await user.expectWrites(add(list, user.video(1)))
  }),
  ...all("18-7 unreadable settings", async (bench, site, kind) => {
    const user = await start(bench, site, kind)
    await user.choose(1)
    const silent = { "tab.destination": "unheard", "tab.destinations": "unheard" }
    await bench.fault(silent)
    await user.row(list).click()
    await user.expectLine(list, user.saved(list), user.told.unverified)
    await user.expectActions(list, "Undo", "Check choice")
    await user.act("Check choice").click()
    await wait(1500)
    await user.expectLine(list, user.told.unverified)
    await bench.fault({})
    await user.act("Check choice").click()
    // Checking only reads. The choice itself takes another press.
    await user.expectLine(list, user.told.still(null))
    await user.expectStored(null)
    await user.act("Try again").click()
    await user.expectChosen(user.saved(list), list, { undo: true })
    await user.expectWrites(add(list, user.video(1)))
  }),

  ...both("18-8 refused settings, try again", async (bench, site) => {
    const user = await start(bench, site)
    await user.choose(1)
    await bench.fault(refusal)
    await user.row(list).click()
    for (let i = 0; i < 2; i++) {
      await user.expectLine(list, user.saved(list), "Couldn't save this choice.", user.told.still(null))
      assert.equal(await user.mark(list), "on")
      await user.act("Try again").click()
      await wait(1500)
    }
    await user.expectStored(null)
    await bench.fault({})
    await user.act("Try again").click()
    await user.expectChosen(user.saved(list), list, { undo: true })
    await user.expectWrites(add(list, user.video(1)))
  }),
  ...both("18-8 refused settings, Undo", async (bench, site) => {
    const user = await start(bench, site)
    user.holds(list, "syntheticOld")
    await user.choose(1)
    await bench.fault(refusal)
    await user.row(list).click()
    await user.expectLine(list, user.saved(list), "Couldn't save this choice.")
    assert.deepEqual(user.entries(list), ["syntheticOld", user.video(1)])
    await user.act("Undo").click()
    await user.expectLine(list, "Removed")
    await user.expectActions(list)
    assert.equal(await user.mark(list), "off")
    assert.deepEqual(user.entries(list), ["syntheticOld"], "only the new entry is gone")
    assert.equal(bench.server.writes.length, 2)
    await user.expectStored(null)
  }),
  ...both("18-8 refused settings, no entry to undo", async (bench, site) => {
    const user = await start(bench, site)
    await user.choose(1)
    await bench.fault(refusal)
    bench.server.fault = path => {
      if (!isEdit(path)) return
      user.holds(list, user.video(1))
      return { body: { status: "STATUS_SUCCEEDED", playlistEditResults: [{ playlistEditVideoAddedResultData: { videoId: user.video(1) } }] } }
    }
    await user.row(list).click()
    await user.expectLine(list, user.saved(list), "Couldn't save this choice.")
    await user.expectActions(list, "Try again")
    await user.expectWrites(add(list, user.video(1)))
  }),

  ...both("18-8 storage refuses the settings once", async (bench, site) => {
    const user = await start(bench, site)
    await user.choose(1)
    await bench.fault({ write: "refused" })
    await user.row(list).click()
    // The answer is in once the row offers its next steps.
    await user.line(list).getByRole("button", { name: "Undo" }).waitFor()
    await user.expectLine(list, user.saved(list))
    await user.expectStored(null)
    await bench.fault({})
    await user.line(list).locator("button.row-action").last().click()
    await user.expectChosen(user.saved(list), list, { undo: true })
    await user.expectWrites(add(list, user.video(1)))
  }),
  ...both("18-8 storage refuses the settings once, another key", async (bench, site) => {
    const user = await start(bench, site, { shortcut: true })
    await bench.destination(youtube.second, undefined, ids[spare])
    await user.choose(1)
    await bench.fault({ write: "refused" })
    await user.row(list).click()
    await user.line(list).getByRole("button", { name: "Undo" }).waitFor()
    await bench.fault({})
    await user.leave()
    await user.strike("two", user.at(2))
    await user.expectWrites(add(list, user.video(1)), add(spare, user.video(2)))
  }),

  ...all("18-9 next press after a conflict", async (bench, site, kind) => {
    const user = await start(bench, site, kind)
    await user.choose(1)
    await bench.destination(user.target, undefined, ids[spare])
    await bench.destination(youtube.second, null, ids[third])
    await user.page.bringToFront()
    await user.row(list).click()
    await user.expectLine(list, user.saved(list), user.told.still(spare))
    await user.leave()
    await user.press(2)
    await user.expectWrites(add(list, user.video(1)), add(spare, user.video(2)))
    // The button's menu stays open after a save, and an open menu takes the keys.
    await user.leave()
    await user.strike("two", user.at(3))
    await user.expectWrites(add(list, user.video(1)), add(spare, user.video(2)), { playlist: ids[third], actions: [["add", site === "www" ? "syntheticC3" : "syntheticR3"]] })
    assert.equal(await user.picker.count(), 0)
  }),
  ...all("18-9 next press, choice unreadable", async (bench, site, kind) => {
    const user = await start(bench, site, kind)
    await bench.destination(user.target, undefined, ids[spare])
    const broken = await bench.breakStored()
    await wait(1500)
    await user.page.bringToFront()
    await user.press(1)
    await user.expectToast("Couldn't verify the destination. Choose a playlist for this item only.")
    await user.line(list).waitFor()
    await wait(1500)
    assert.equal(user.attempts(), 0, "nothing is saved by itself")
    await user.row(list).click()
    await user.expectLine(list, user.saved(list))
    await user.expectWrites(add(list, user.video(1)))
    assert.ok(await broken.still(), "the pick changes no choice")
  }),

  ...both("18-10 reopened", async (bench, site) => {
    const user = await start(bench, site)
    await user.choose(1)
    bench.server.fault = path => (isEdit(path) ? "vanished" : undefined)
    await user.row(list).click()
    await user.expectLine(list, "Couldn't save")
    await user.expectActions(list, "Try again")
    await user.leave()
    // Somebody adds the item on another device meanwhile.
    user.holds(list, user.video(1))
    bench.server.fault = () => undefined
    await user.choose(1)
    await user.expectMark(list, "on")
    await user.expectActions(list)
    assert.equal((await user.line(list).innerText()).includes("Couldn't"), false, "the old error is gone")
    await user.expectWrites()
  }),

  ...both("18-11 account changed with the save", async (bench, site) => {
    const user = await start(bench, site)
    await user.choose(1)
    // The save arrives, and its answer already belongs to somebody else.
    bench.server.fault = path => {
      if (isEdit(path)) bench.server.switched = "another-account"
    }
    await user.row(list).click()
    await user.expectWrites(add(list, user.video(1)))
    await wait(3000)
    await user.expectNothingChosen()
    await user.expectWrites(add(list, user.video(1)))
  }),
  ...both("18-11 account changed before the settings retry", async (bench, site) => {
    const user = await start(bench, site)
    await user.choose(1)
    await bench.fault(refusal)
    await user.row(list).click()
    await user.expectLine(list, user.saved(list), "Couldn't save this choice.")
    await bench.fault({})
    bench.server.switched = "another-account"
    await user.act("Refresh playlists").first().click()
    await user.closed()
    await wait(2000)
    await user.expectNothingChosen()
    await user.expectWrites(add(list, user.video(1)))
  }),
  ...both("18-11 consent withdrawn before the settings", async (bench, site) => {
    const user = await start(bench, site)
    await user.choose(1)
    await bench.fault({ "tab.destination": "held" })
    await user.row(list).click()
    await user.expectWrites(add(list, user.video(1)))
    await bench.withdraw()
    await bench.fault({})
    await wait(3000)
    await user.expectNothingChosen()
    await user.pressEverything()
    await user.expectNothingChosen()
    await user.expectWrites(add(list, user.video(1)))
  }),
  ...both("18-11 consent withdrawn before the settings retry", async (bench, site) => {
    const user = await start(bench, site)
    await user.choose(1)
    await bench.fault(refusal)
    await user.row(list).click()
    await user.expectLine(list, user.saved(list), "Couldn't save this choice.")
    await bench.fault({})
    await bench.withdraw()
    await user.pressEverything()
    await user.expectNothingChosen()
    await user.expectWrites(add(list, user.video(1)))
  }),

  ...both("18-12 private window", async (bench, site) => {
    const onMusic = site === "music"
    const normal = await start(bench, site, { tab: false })
    await bench.destination(youtube.first, undefined, ids[spare])
    const address = onMusic ? music.address("syntheticP1") : youtube.address("syntheticV1")
    const windowId = await bench.window(onMusic ? [address, youtube.address("syntheticW1")] : [address], { incognito: true })
    await wait(5000)
    const page = await bench.extension.privatePage(address)
    const video = onMusic ? "syntheticP1" : "syntheticV1"
    /** Clicks the element that `find` returns in the page, where a user sees it. */
    const click = async (what, find, ...args) => {
      const at = await until(what + " shows", () => page.call(find, ...args), Boolean)
      await page.click(at.x, at.y)
    }
    const said = () => page.call(() => window.fixture.toasts)
    // A playlist that was chosen before works here too.
    await page.press(key("KeyS"))
    await normal.expectWrites(add(spare, video))

    await page.press(onMusic ? key("KeyE") : key("KeyD"))
    if (!onMusic) await click("Choose", centre, "pp-toast-layer", "button", "Choose")
    await until(
      "the rows show their marks",
      () => page.call(rows),
      seen => seen?.some(row => row.text.includes(list) && row.check === "off")
    )
    for (const row of await page.call(rows))
      assert.ok(
        row.pins.every(pin => pin),
        "every pin is off: " + JSON.stringify(row)
      )
    await click(list, centre, "pp-picker", '[role="checkbox"]', list)
    await normal.expectWrites(add(spare, video), add(list, video))
    await wait(2000)
    const toasts = await said()
    const shown = [...toasts, ...((await page.call(rows)) ?? []).map(row => row.text)].join(" ")
    assert.ok(shown.includes(normal.saved(list)), "the save is confirmed: " + shown)
    assert.ok(/private window/i.test(shown), "it says that private windows keep no choice: " + shown)
    assert.equal(/Couldn't|now uses/.test(shown), false, "nothing failed and nothing claims a choice: " + shown)
    await normal.expectStored(spare, youtube.first)
    await normal.expectStored(null, onMusic ? { kind: "music-save" } : youtube.second)
    await bench.expectBadge({ tabId: (await bench.tabIds(windowId))[0] }, null)
  }),

  ...both("18-13 refused settings change no status", async (bench, site) => {
    const user = await start(bench, site)
    await bench.fault(refusal)
    for (const n of [1, 2, 3]) {
      await user.choose(n)
      await user.row(list).click()
      await user.expectLine(list, "Couldn't save this choice.")
      await user.leave()
    }
    await wait(6000)
    await rate(bench, user, user.feature, "Working")
    await bench.expectBadge(user.page, null)
    assert.deepEqual(
      (await user.toasts()).filter(text => text.includes("working right now")),
      []
    )
  }),

  async "18-14 picker key alone on YouTube"({ bench }) {
    const user = await youtube.start(bench, { pressed: ["picker"], button: false })
    await pickerAlone(bench, user, youtube.cardKeys)
  },
  async "18-14 picker key alone on YouTube Music"({ bench }) {
    const user = await music.start(bench, [], ["picker"], { youtube: true })
    await bench.open(youtube.address("syntheticW1"), { windowId: user.page.windowId, active: false })
    await wait(4500)
    await pickerAlone(bench, user, music.shortcuts)
  },

  async "18-15 YouTube Music without a YouTube tab"({ bench }) {
    const user = await music.start(bench, [], ["picker"])
    bench.server.marks = false
    await user.point()
    await user.strikeFor(user.picker, "picker")
    for (const name of [list, spare, list]) {
      const line = user.picker.locator("li.playlist-row").filter({ hasText: name })
      await line.getByRole("checkbox").click()
      await until(
        "the row says how to check it",
        () => line.innerText(),
        text => text.includes("Open YouTube on the same account in the same kind of window, then refresh playlists.")
      )
      assert.equal(await line.getAttribute("data-check"), "unknown")
    }
    await wait(6000)
    assert.equal(bench.server.requests.filter(({ path }) => isEdit(path)).length, 0)
    await rate(bench, user, music.shortcuts, "Working")
    await bench.expectBadge(user.page, null)
    assert.deepEqual(await user.notices(), [])
  }
}

// These two run in the page.
function rows() {
  const found = document.querySelector("pp-picker")?.shadowRoot.querySelectorAll("li.playlist-row")
  return found
    ? [...found].map(row => ({
        text: row.innerText.replace(/\s+/g, " "),
        check: row.dataset.check,
        pins: [...row.querySelectorAll("[aria-pressed]")].map(pin => pin.disabled || pin.getAttribute("aria-disabled") === "true")
      }))
    : null
}
function centre(host, selector, words) {
  const found = [...(document.querySelector(host)?.shadowRoot.querySelectorAll(selector) ?? [])].find(node => (node.getAttribute("aria-label") ?? node.innerText).includes(words))
  if (!found) return null
  // The picker is low above the player bar of this page, so its rows scroll.
  found.scrollIntoView({ block: "center" })
  const { x, y, width, height } = found.getBoundingClientRect()
  return { x: x + width / 2, y: y + height / 2 }
}

/** The picker key is all its feature has, and nobody can say which playlists hold the item. */
async function pickerAlone(bench, user, feature) {
  await rate(bench, user, feature, "Working")
  bench.server.marks = false
  await user.page.bringToFront()
  await user.point()
  await user.strikeFor(user.row(list), "picker")
  await user.row(list).click()
  await wait(3000)
  assert.deepEqual(bench.server.writes, [], "an unchecked row saves nothing")
  await user.page.keyboard.press("Escape")
  await user.picker.waitFor({ state: "detached" })
  await rate(bench, user, feature, "Not working")
  await bench.expectBadge(user.page, "")

  bench.server.marks = true
  await user.page.bringToFront()
  await user.point()
  await user.strike("picker")
  await rate(bench, user, feature, "Working")
  assert.deepEqual(bench.server.writes, [], "the check repeats no save")
  await user.page.bringToFront()
  if (!(await user.picker.count())) await user.strike("picker")
  await user.row(list).click()
  await until(
    "the key saves again",
    () => bench.server.writes.length,
    count => count === 1
  )
}
