import assert from "node:assert/strict"
import { key, until, wait } from "./bench.mjs"

// Ticket 08, .scratch/feature-health/issues/08-music-controls.md. Each case below is one numbered acceptance case, or one repeat of it.
const buttons = { bar: "Save on the player bar", next: "Play next", queue: "Add to queue", save: "Save to playlist", like: "Like" }
const keys = { picker: key("KeyP"), next: key("KeyN"), queue: key("KeyQ"), save: key("KeyS"), like: key("KeyL") }
const recorded = ["Play next", "Add to queue", "Save to playlist", "Like", "Remove from queue", "Save to library", "Start mix", "Go to album", "Go to artist", "Save to playlist…"]
const actions = "music-actions"
const shortcuts = "music-keys"
const site = "YouTube Music"
const playing = "syntheticP0"
/** Perchling remembers what a page saved, so a check that saves the playing song twice moves on to another song. */
const another = "syntheticP1"
const address = video => `https://music.youtube.com/watch?v=${video}`
const startQueue = [playing, "syntheticQ1", "syntheticQ2", "syntheticQ3"]
const only = (all, chosen) => Object.fromEntries(Object.keys(all).map(name => [name, chosen.includes(name) ? (all[name].code ? all[name] : true) : all[name].code ? null : false]))
const settings = (shown, pressed) => ({
  musicActions: { preset: true, buttons: only(buttons, shown) },
  musicKeys: { preset: true, keys: only(keys, pressed) }
})
const notice = /isn't working right now because YouTube Music changed something|aren't working right now because YouTube Music changed something/

async function start(bench, shown, pressed, { lost = [], youtube = false } = {}) {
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
async function settled(page) {
  await page.waitForFunction(() => window.fixture?.queue.length === 4)
  // Perchling looks at a page once it has settled, 3 to 3.5 seconds in.
  await wait(4500)
}
function use(bench, page) {
  const writes = () => bench.server.writes.length
  const user = {
    page,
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
      await page.keyboard.press("Alt+" + keys[name].char)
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
async function rate(bench, user, feature, rating, ...words) {
  await bench.expectRating(feature, "music", rating, words[0])
  await bench.popup(user.page.windowId, site, popup => (rating === "Working" ? popup.expectQuiet(feature) : popup.expect(feature, ...(words.length ? words : [rating]))))
}

async function sharedSave({ bench }, control) {
  const button = control === "bar"
  const feature = button ? actions : shortcuts
  const user = await start(bench, button ? ["bar"] : [], button ? [] : ["picker"])
  const save = async () => {
    if (button) await user.bar.click()
    else await user.strike("picker")
  }
  await rate(bench, user, feature, "Working")
  await user.take("like")
  await bench.settings("feature-" + feature, async card => {
    if (button) {
      await card.press("Like")
      await card.expectOn("Like", true)
    } else await card.record("Like", keys.like)
  })
  await wait(1500)
  if (button) await user.click("#queued-syntheticQ1", "Like")
  else await user.strike("like", "#queued-syntheticQ1")
  await user.expectToast("Like isn't working right now")
  await rate(bench, user, feature, "Partly working", "Like")
  // The notice shows once per feature and site in a browser session. The lost Like uses it up, at the next press for a key.
  if (!button) await user.strike("like", "#queued-syntheticQ1")
  await until(
    "one notice",
    () => user.notices(),
    notices => notices.length === 1
  )
  await user.point()
  await save()
  await user.pick("Fixture list", playing, "PL_synthetic")
  await rate(bench, user, feature, "Partly working", "Like")

  await bench.settings("feature-" + feature, async card => {
    await card.press(button ? "Like" : "Clear Like")
    if (button) await card.expectOn("Like", false)
  })
  await rate(bench, user, feature, "Working")

  await user.play(another)
  await rate(bench, user, feature, "Working")
  bench.server.fault = path => (path.endsWith("/edit_playlist") ? { status: 400 } : undefined)
  // The first pick became the quick-save playlist, so the button saves there at once. The key opens the picker again.
  const before = user.writes()
  await user.point()
  await save()
  if (!button) await user.row("Fixture list").click()
  await until("the refused save reached YouTube", user.writes, count => count > before)
  await rate(bench, user, feature, "Not working")
  assert.deepEqual(await user.notices(), [], "the feature already used its one notice")
  assert.deepEqual(bench.server.playlists.get("PL_synthetic").entries.length, 1, "the refused save changed no playlist")
  await bench.expectBadge(user.page, button ? "Quick actions" : "Quick-action shortcuts")
}

/** One queue action as the only button or the only key: each half of it lost, then both, then one back. */
async function queueAction({ bench }, action, way) {
  const button = way === "button"
  const feature = button ? actions : shortcuts
  const label = buttons[action]
  const user = await start(bench, button ? [action] : [], button ? [] : [action])
  const waiting = "#queued-syntheticQ2"
  const press = at => (button ? user.click(at, label) : user.strike(action, at))
  const inserted = video => (action === "next" ? startQueue.toSpliced(1, 0, video) : [...startQueue, video])
  const moved = action === "next" ? [playing, "syntheticQ2", "syntheticQ1", "syntheticQ3"] : [playing, "syntheticQ1", "syntheticQ3", "syntheticQ2"]
  const expectQueue = async (what, expected) => {
    await until(what, user.queue, queue => queue.join() === expected.join())
    await wait(1200)
    assert.deepEqual(await user.queue(), expected, what)
  }
  /** A press that must change nothing and say why. A button is gone once its action is known to be lost. */
  const explained = async at => {
    const before = await user.queue()
    await user.clearToasts()
    await press(at)
    await user.expectToast("isn't working right now")
    await wait(1200)
    assert.deepEqual(await user.queue(), before, "the failed press changes nothing")
  }
  const hidden = async (at, gone) => {
    if (button)
      await until(
        `${label} is ${gone ? "hidden" : "shown"} on ${at}`,
        () => user.labelsAt(at),
        labels => labels.includes(label) !== gone
      )
    else if (gone) await explained(at)
  }
  /** Perchling looks for a lost command again at the next pointed song or key press. */
  const noticed = at => (button ? user.point(at) : user.strike(action, at))
  await rate(bench, user, feature, "Working")

  await user.take("move")
  await explained(waiting)
  await rate(bench, user, feature, "Partly working", label + " cannot move songs already in the queue")
  await hidden(waiting, true)
  await hidden("#row1", false)
  await press("#row1")
  await expectQueue("the new song went in once", inserted("syntheticR1"))
  await rate(bench, user, feature, "Partly working", label + " cannot move songs already in the queue")
  assert.deepEqual(await user.notices(), [], "half an action raises no notice")

  await user.give("move")
  await noticed(waiting)
  await rate(bench, user, feature, "Working")
  await user.resetQueue()
  await user.take("insert")
  await explained("#row2")
  await rate(bench, user, feature, "Partly working", label + " cannot add new songs to the queue")
  await hidden("#row2", true)
  await hidden(waiting, false)
  await press(waiting)
  await expectQueue("the waiting song moved once", moved)
  await rate(bench, user, feature, "Partly working", label + " cannot add new songs to the queue")
  assert.deepEqual(await user.notices(), [], "half an action raises no notice")
  await bench.expectBadge(user.page, null)

  await user.take("move")
  await user.resetQueue()
  await explained("#queued-syntheticQ1")
  await rate(bench, user, feature, "Not working")
  if (!button) await explained("#row3")
  await until(
    "one notice",
    () => user.notices(),
    notices => notices.length === 1
  )
  await bench.expectBadge(user.page, button ? "Quick actions" : "Quick-action shortcuts")

  await user.give("insert")
  await noticed("#row4")
  await rate(bench, user, feature, "Partly working", label + " cannot move songs already in the queue")
  await user.resetQueue()
  await press("#row5")
  await expectQueue("the restored half works", inserted("syntheticR5"))
}

/**
 * The picker lost for the button and for the key. Usually YouTube Music still names the playlists but nobody can say which hold the song,
 * not even an open YouTube tab. With `unreadable`, its whole answer makes no sense, and then one-click Save writes nothing and says so. With `last`, the quick-save playlist is all the account has.
 */
async function lostPicker({ bench }, { unreadable = false, last = false } = {}) {
  // The watch-page button makes Perchling run on YouTube too. YouTube Music's picker asks a YouTube tab for its check marks.
  const user = await start(bench, ["bar"], ["picker"], { youtube: true })
  await bench.open("https://www.youtube.com/watch?v=syntheticW1", { windowId: user.page.windowId, active: false })
  // The first pick from the button becomes the quick-save playlist.
  await user.bar.click()
  await user.pick("Fixture list", playing, "PL_synthetic")
  // Perchling forgets an account that has no playlist left. Another choice keeps this one known when its quick-save playlist goes.
  if (!last) await bench.destination("gather", null, "PL_spare")
  await user.play(another)
  if (unreadable) bench.server.fault = path => (path.endsWith("/get_add_to_playlist") ? { body: {} } : undefined)
  else bench.server.marks = false

  const closePicker = async () => {
    await user.page.bringToFront()
    await user.page.keyboard.press("Escape")
    await user.picker.waitFor({ state: "detached" })
  }
  // The first press finds the loss, in a picker that can't save.
  await user.point()
  await user.strike("picker")
  await user.picker.waitFor()
  await rate(bench, user, actions, "Partly working", "Perchling cannot open the playlist picker")
  await rate(bench, user, shortcuts, "Not working")
  assert.deepEqual(await user.notices(), [], "Quick actions shows no notice")
  await closePicker()
  // A key raises its feature's notice when it is pressed.
  await user.opensNothing(() => user.strike("picker"))
  await until(
    "one notice, for the shortcut",
    () => user.notices(),
    notices => notices.length === 1 && /shortcuts|Save to playlist…/.test(notices[0])
  )
  const before = user.writes()
  await user.bar.click()
  if (unreadable) {
    await user.expectToast("Couldn't save")
    await wait(1500)
  } else {
    await until("one-click Save still reaches YouTube", user.writes, count => count === before + 1)
    assert.deepEqual(bench.server.writes.at(-1), { playlist: "PL_synthetic", actions: [["add", another]] })
  }

  await bench.destination("music-save", "PL_synthetic", null)
  if (last) {
    // The account starts afresh, so a press has to find the loss again. It still can't save.
    await until(
      "the key opens the picker again",
      async () => {
        await user.strike("picker")
        await wait(1500)
        return user.picker.count()
      },
      count => count === 1
    )
    await user.row("Fixture spare").click()
    await wait(1500)
    await closePicker()
  }
  await rate(bench, user, actions, "Not working")
  await rate(bench, user, shortcuts, "Not working")
  await user.opensNothing(() => user.strike("picker"))
  await until(
    "the button that can't save is gone",
    () => user.bar.count(),
    count => count === 0
  )
  assert.equal(user.writes(), unreadable ? before : before + 1, "nothing more is written")
}

export const musicCases = {
  "08-1 player-bar Save": check => sharedSave(check, "bar"),
  "08-1 picker key": check => sharedSave(check, "picker"),

  async "08-2 lost bar position"({ bench }) {
    const user = await start(bench, ["bar", "save"], [], { lost: ["bar"] })
    await rate(bench, user, actions, "Partly working", "Save on the player bar")
    await until(
      "one notice",
      () => user.notices(),
      notices => notices.length === 1
    )
    await user.click("#row1", "Save to playlist")
    await user.pick("Fixture list", "syntheticR1", "PL_synthetic")
    await wait(3000)
    assert.equal((await user.notices()).length, 1, "the notice shows once")
    await rate(bench, user, actions, "Partly working", "Save on the player bar")
  },
  async "08-2 hidden bar"({ bench }) {
    const user = await start(bench, ["bar", "save"], [], { lost: ["hidden-bar"] })
    await wait(6000)
    await rate(bench, user, actions, "Working")
    await user.click("#row1", "Save to playlist")
    await user.pick("Fixture list", "syntheticR1", "PL_synthetic")
    assert.deepEqual(await user.toasts().then(toasts => toasts.filter(text => notice.test(text))), [])
    await bench.expectBadge(user.page, null)
  },

  async "08-3 unreadable rows"({ bench }) {
    const user = await start(bench, [], ["picker"], { lost: ["rows"] })
    await rate(bench, user, shortcuts, "Partly working", "Perchling cannot read items on the page")
    await user.opensNothing(() => user.strike("picker", "#row1"))
    await user.expectToast("Couldn't tell which")
    await user.strike("picker")
    await user.pick("Fixture list", playing, "PL_synthetic")
    await rate(bench, user, shortcuts, "Partly working", "Perchling cannot read items on the page")
  },
  async "08-3 unreadable playing song"({ bench }) {
    const user = await start(bench, [], ["picker"])
    await user.take("playing")
    await user.opensNothing(() => user.strike("picker"))
    await user.expectToast("isn't working right now")
    await rate(bench, user, shortcuts, "Partly working", "Perchling cannot read the playing song")
    await user.strike("picker", "#row1")
    await user.pick("Fixture list", "syntheticR1", "PL_synthetic")
    await rate(bench, user, shortcuts, "Partly working", "Perchling cannot read the playing song")
  },

  "08-4 lost picker": check => lostPicker(check),
  "08-4 lost picker, only playlist": check => lostPicker(check, { last: true }),
  "08-4 unreadable playlist list": check => lostPicker(check, { unreadable: true }),

  "08-5 Play next button": check => queueAction(check, "next", "button"),
  "08-5 Play next key": check => queueAction(check, "next", "key"),
  "08-5 Add to queue button": check => queueAction(check, "queue", "button"),
  "08-5 Add to queue key": check => queueAction(check, "queue", "key"),

  async "08-6 last controls"({ bench }) {
    const user = await start(bench, ["bar"], ["picker"])
    const features = [
      { feature: actions, control: "Quick actions", remove: "Save on the player bar" },
      { feature: shortcuts, control: "Quick-action shortcuts", remove: "Clear Save to playlist…" }
    ]
    for (const [index, { feature, control, remove }] of features.entries()) {
      await bench.settings("feature-" + feature, async card => {
        await card.expectOn(control, true)
        await card.press(remove)
        await card.expectOn(control, false)
      })
      // The other feature keeps its own control.
      const other = features[1 - index]
      await bench.settings("feature-" + other.feature, card => card.expectOn(other.control, index === 0))
    }
    await wait(3000)
    assert.equal(await user.bar.count(), 0, "the player bar has no button")
    await user.opensNothing(() => user.strike("picker"))
    assert.deepEqual(await user.toasts(), [], "nothing is announced")
    await bench.expectBadge(user.page, null)

    // Trying to switch an empty feature on only shows its choices.
    for (const { feature, control } of features) {
      await bench.settings("feature-" + feature, async card => {
        await card.press(control)
        await wait(1000)
        await card.expectOn(control, false)
      })
      await bench.settings("feature-" + feature, async card => {
        await card.expectOn(control, false)
        if (feature === actions) for (const label of Object.values(buttons)) await card.expectOn(label, false)
        else await card.expectKeys(recorded, [])
      })
    }

    await bench.settings("feature-" + actions, async card => {
      await card.press("Play next")
      await card.expectOn("Quick actions", true)
      for (const [name, label] of Object.entries(buttons)) await card.expectOn(label, name === "next")
    })
    await bench.settings("feature-" + shortcuts, card => card.expectOn("Quick-action shortcuts", false))
    await until(
      "the page shows only Play next",
      () => user.labelsAt("#row1"),
      labels => labels.join() === "Play next"
    )
    assert.equal(await user.bar.count(), 0, "the player bar stays without a button")
    await user.opensNothing(() => user.strike("picker"))

    await bench.settings("feature-" + actions, async card => {
      await card.press("Play next")
      await card.expectOn("Quick actions", false)
    })
    await bench.settings("feature-" + shortcuts, async card => {
      await card.record("Save to playlist…", keys.picker)
      await card.expectOn("Quick-action shortcuts", true)
    })
    await bench.settings("feature-" + shortcuts, async card => {
      await card.expectOn("Quick-action shortcuts", true)
      await card.expectKeys(recorded, ["Save to playlist…"])
    })
    await bench.settings("feature-" + actions, card => card.expectOn("Quick actions", false))
    await until(
      "the page shows no button",
      () => user.labelsAt("#row1"),
      labels => labels.length === 0
    )
    await user.point()
    await user.strike("picker")
    await user.row("Fixture list").waitFor()
    assert.deepEqual(await user.notices(), [])
    await bench.expectBadge(user.page, null)
  }
}
