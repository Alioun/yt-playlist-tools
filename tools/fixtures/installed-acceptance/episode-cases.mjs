import assert from "node:assert/strict"
import { until, wait } from "./bench.mjs"
import { actions, buttons, notice, playing, rate, shortcuts, start, startQueue } from "./music-page.mjs"

// Ticket 03, .scratch/feature-health/issues/03-music-recognition.md. Each case below is one of its acceptance cases, in order.
const next = "INSERT_AFTER_CURRENT_VIDEO"
const end = "INSERT_AT_END"
const both = [buttons.next, buttons.queue]
const page = video => "/browse/MPED" + video
const watch = video => "/watch?v=" + video
const first = "syntheticE1"
const other = "syntheticE2"
const uncertain = "Couldn't tell which"
/** An episode whose title opens its page, as in the reproduced search row. */
const episode = (id, video, rest) => ({ id, name: "Fixture episode", video, titled: video, links: [page(video)], ...rest })
const command = (position, target = first, start = target) => ({ position, target, start })

async function open(bench, items) {
  bench.server.items = items
  const user = await start(bench, ["next", "queue"], ["next", "queue"])
  const queued = (position, video) => (position === next ? startQueue.toSpliced(1, 0, video) : [...startQueue, video])
  return Object.assign(user, {
    async expectQueue(what, expected) {
      await until(what, user.queue, queue => queue.join() === expected.join())
      await wait(1200)
      assert.deepEqual(await user.queue(), expected, what)
      await user.expectPlaying()
    },
    async expectPlaying() {
      assert.equal(await user.page.evaluate(() => window.fixture.counts.playback), 0, "playback goes on")
      assert.equal((await user.queue())[0], playing, "the same song plays")
    },
    /** A press that puts this one video into the queue. The queue is as it was afterwards. */
    async queues(position, video, press) {
      await press()
      await user.expectQueue(video + " went in once", queued(position, video))
      await user.resetQueue()
    },
    /** A press that must leave the queue alone and say why. */
    async refuses(words, press) {
      await user.clearToasts()
      await press()
      await user.expectToast(words)
      await wait(1000)
      await user.expectQueue("the failed press changes nothing", startQueue)
    },
    expectLabels: (at, expected) =>
      until(
        `${at} offers ${expected.join(" and ") || "nothing"}`,
        () => user.labels(at),
        labels => labels.join() === expected.join()
      ),
    /** Moves the keyboard focus to an item, with the mouse on nothing. */
    async focus(at) {
      await user.page.mouse.move(2, 2)
      await user.page.keyboard.press("Shift")
      await user.page.locator(at).locator("a").first().focus()
      await wait(400)
    }
  })
}

export const episodeCases = {
  async "03-1 rows and headers"({ bench }) {
    const user = await open(bench, [
      episode("header", first, { header: true, links: [], titled: undefined }),
      { id: "album", name: "Fixture album", album: "OLAK5uy_synthetic", header: true },
      episode("conflicting-header", first, { header: true, links: [], titled: undefined, commands: [command(next), command(end, other)] }),
      episode("row", first),
      episode("unlinked", first, { titled: undefined, links: [watch(first)] }),
      episode("conflicting-row", first, { declared: other }),
      episode("conflicting-links", first, { links: [page(first), page(other)] })
    ])
    // Headers get their buttons without a pointer or a key.
    for (const [at, video] of Object.entries({ "#header": first, "#album": "syntheticA1" })) {
      await user.expectLabels(at, both)
      await user.queues(next, video, () => user.click(at, buttons.next))
      await user.queues(end, video, () => user.click(at, buttons.queue))
    }
    for (const at of ["#row", "#unlinked"]) {
      await user.point(at)
      await user.expectLabels(at, both)
      await user.queues(next, first, () => user.click(at, buttons.next))
      await user.queues(end, first, () => user.click(at, buttons.queue))
    }
    for (const at of ["#conflicting-header", "#conflicting-row", "#conflicting-links"]) {
      await user.point(at)
      await user.expectLabels(at, [])
      for (const name of ["next", "queue"]) await user.refuses(uncertain, () => user.strike(name, at))
    }
    await rate(bench, user, actions, "Working")
    await rate(bench, user, shortcuts, "Working")
  },

  async "03-2 other song playing"({ bench }) {
    const user = await open(bench, [episode("row", first), episode("mismatched", first, { links: [page(other)] }), episode("changing", first)])
    const changed = episode("changing", other)
    for (const reach of [user.point, user.focus]) {
      await reach("#row")
      await user.expectLabels("#row", both)
      await user.queues(next, first, () => user.page.keyboard.press("Alt+n"))
      await reach("#mismatched")
      await user.expectLabels("#mismatched", [])
      await user.refuses(uncertain, () => user.page.keyboard.press("Alt+n"))
      await user.page.evaluate(item => window.fixture.describe("changing", item), episode("changing", first))
      await user.point()
      await reach("#changing")
      await user.expectLabels("#changing", both)
      await user.page.evaluate(item => window.fixture.changeDuringRead("changing", item), changed)
      await user.refuses(uncertain, () => user.page.keyboard.press("Alt+n"))
    }
    // The same change under a button.
    await user.page.evaluate(item => window.fixture.describe("changing", item), episode("changing", first))
    await user.point("#row")
    await user.point("#changing")
    await user.expectLabels("#changing", both)
    const button = user.page.locator("#changing").getByRole("button", { name: buttons.next })
    await button.hover()
    await user.page.evaluate(item => window.fixture.changeDuringRead("changing", item), changed)
    await user.refuses(uncertain, () => user.page.mouse.down().then(() => user.page.mouse.up()))
  },

  async "03-3 one wrong ID in a command"({ bench }) {
    const wrong = {
      "next-target": [command(next, other, first), command(end)],
      "next-start": [command(next, first, other), command(end)],
      "end-target": [command(next), command(end, other, first)],
      "end-start": [command(next), command(end, first, other)]
    }
    const unlinked = { titled: undefined, links: [watch(first)] }
    const user = await open(bench, [...Object.entries(wrong).map(([id, commands]) => episode(id, first, { ...unlinked, commands })), episode("row", first, unlinked)])
    for (const id of Object.keys(wrong)) {
      await user.point("#" + id)
      await user.expectLabels("#" + id, [])
      for (const name of ["next", "queue"]) await user.refuses(uncertain, () => user.strike(name, "#" + id))
    }
    await user.queues(end, first, () => user.strike("queue", "#row"))
    await rate(bench, user, actions, "Working")
    await rate(bench, user, shortcuts, "Working")
  },

  async "03-4 one command missing"({ bench }) {
    const user = await open(bench, [episode("only-next", first, { commands: [command(next)] }), episode("only-end", first, { commands: [command(end)] })])
    await oneCommand(user)
    assert.deepEqual((await bench.report()).signals, [], "a menu that offers one action is no failure")
  },
  async "03-4 one command invalid"({ bench }) {
    const user = await open(bench, [
      episode("only-next", first, { commands: [command(next), command("INSERT_SOMEWHERE")] }),
      episode("only-end", first, { commands: [command("INSERT_SOMEWHERE"), command(end)] })
    ])
    await oneCommand(user)
    await damagedItem(bench)
    await rate(bench, user, actions, "Working")
    await rate(bench, user, shortcuts, "Working")
  },

  async "03-5 no queue commands, read twice"({ bench }) {
    const user = await open(bench, [episode("bare", first, { commands: [] }), episode("row", first)])
    await user.point("#bare")
    await user.expectLabels("#bare", [])
    // The page sends what it saw at most every 5 seconds, so each look gets a message of its own.
    await wait(6000)
    await user.point()
    await user.point("#bare")
    await user.expectLabels("#bare", [])
    await wait(6000)
    const looks = await damagedItem(bench)
    await user.point("#row")
    await user.expectLabels("#row", both)
    await user.queues(next, first, () => user.click("#row", buttons.next))
    await user.queues(end, first, () => user.strike("queue", "#row"))
    await rate(bench, user, actions, "Working")
    await rate(bench, user, shortcuts, "Working")
    assert.deepEqual(
      (await user.toasts()).filter(text => notice.test(text)),
      []
    )
    await bench.expectBadge(user.page, null)
    assert.equal(looks, 2, "the report counts both looks at the menu")
  }
}

/** Each of the two rows offers its one action. The other one's key names what is unavailable there. */
async function oneCommand(user) {
  for (const [at, works, fails, position] of [
    ["#only-next", "next", "queue", next],
    ["#only-end", "queue", "next", end]
  ]) {
    await user.point(at)
    await user.expectLabels(at, [buttons[works]])
    await user.queues(position, first, () => user.click(at, buttons[works]))
    await user.queues(position, first, () => user.strike(works, at))
    await user.refuses(buttons[fails] + " isn't available for", () => user.strike(fails, at))
  }
}

/** How often the report says that an item could not be read in full. */
async function damagedItem(bench) {
  const { signals } = await until(
    "the report names the damaged item",
    () => bench.report(),
    ({ signals }) => signals.some(line => line.includes("unrecognised job=itemInfo"))
  )
  return signals.filter(line => line.includes("unrecognised job=itemInfo")).reduce((sum, line) => sum + Number(/×(\d+)/.exec(line)[1]), 0)
}
