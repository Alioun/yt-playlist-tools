import assert from "node:assert/strict"
import { until, wait } from "./bench.mjs"

// Ticket 09, .scratch/feature-health/issues/09-gather-tabs.md. Each case below is one numbered acceptance case, or one repeat of it.
const watch = video => `https://www.youtube.com/watch?v=${video}`
const music = video => `https://music.youtube.com/watch?v=${video}`
/** A YouTube page without a video, so Gather never counts it as a source and can save from it. */
const plain = name => `https://www.youtube.com/feed/${name}`
const videos = (name, count = 2) => Array.from({ length: count }, (_, i) => `synthetic${name}${i + 1}`)
const lost = {
  player: "Partly working, because it can't gather into YouTube's player.",
  queue: "Partly working, because it can't gather into YouTube's queue.",
  undo: "it can't undo a playlist gather."
}

async function start(bench, gather) {
  // The queue button makes Perchling look at every YouTube tab, so each tab's account is known. Gather alone puts no script there.
  const off = { unvisited: false, after: "1d", background: false, count: false, n: 10 }
  await bench.setup(
    { gather: { on: true, feedback: true, to: "player", order: "left-to-right", close: true, ...gather, auto: { ...off, ...gather.auto } }, queueButton: { on: true } },
    ["gather", "queue-button"],
    2
  )
  return bench
}
const popup = (bench, windowId, use) => bench.popup(windowId, "YouTube", use)
const quiet = (bench, windowId) =>
  popup(bench, windowId, async card => {
    await card.expectQuiet("gather")
    assert.equal(await card.strip(), null)
  })
const warns = (bench, windowId, words) =>
  popup(bench, windowId, async card => {
    await until("the popup warns about Gather tabs", card.strip, text => text?.includes("Gather tabs"), 40000)
    // A gather's own result takes the place of the row's warning.
    if (words) await card.expect("gather", words)
  })
const writes = bench => bench.server.writes.map(({ playlist, actions }) => [playlist, ...actions.map(([action, id]) => `${action} ${id}`)])
/** The pages that sent a kind of request, in order. */
const reads = (bench, path) => bench.server.requests.filter(request => request.path.endsWith(path)).map(({ from }) => from)
/** Opens a window with YouTube pages that can save, the first one in front, and the videos to gather into the playlist behind them. */
async function playlistWindow(bench, pages, sources, auto) {
  await start(bench, { to: "playlist", auto })
  const windowId = await bench.window([...pages.map(plain), ...sources.map(watch)])
  await wait(2500)
  await bench.destination("gather", undefined, "PL_synthetic")
  return { windowId }
}
/** Leaves time for something that must not happen. */
const nothingFollows = () => wait(3000)

/** Presses Gather for YouTube's player in a window, and waits until YouTube got the request. */
async function askPlayer(bench, windowId, made) {
  bench.server.player = made
  const before = bench.server.lists.length
  await popup(bench, windowId, card => card.press("gather", "Gather"))
  await until(
    "a new tab asks YouTube for its list",
    () => bench.server.lists.length,
    count => count === before + 1
  )
  return bench.server.lists.at(-1).videos
}
/** One gather that YouTube makes no list for. Perchling gives the new tab 10 seconds. */
async function miss(bench, windowId) {
  const tabs = await bench.tabs(windowId)
  await askPlayer(bench, windowId, false)
  await wait(11500)
  const now = await bench.tabs(windowId)
  assert.deepEqual(now.slice(0, tabs.length), tabs, "every gathered tab stays open")
  assert.equal(now.length, tabs.length + 1, "one new tab opened")
}

// Gathers by itself once a window holds five videos behind its front tab. The other quick trigger needs a page that starts hidden, and Playwright shows every page in Chromium.
const whenFull = { count: true, n: 5 }
/** Opens a window whose front tab isn't a video and gives it these videos behind it, one after the other. */
async function fill(bench, sources) {
  const windowId = await bench.window(["about:blank"])
  for (const [index, video] of sources.entries()) {
    await bench.addTab(windowId, watch(video))
    await bench.loaded(windowId, index + 2, 1)
  }
  return windowId
}
/**
 * Waits for what a gather in this window does by itself. Perchling doesn't count a video tab whose first message takes it over
 * 2 seconds to answer, which happens on a slow machine, so the last tab gets a second start and the log says so.
 */
async function gathersAlone(bench, windowId, what, read, check) {
  try {
    return await until(what, read, check)
  } catch {
    console.log("NOTE Perchling missed the start of a video tab. The case loads the last one again.")
    await bench.reloadLast(windowId)
    return until(what, read, check)
  }
}
// These run in a YouTube page. They find the Undo in Perchling's message.
function focusUndo() {
  const undo = [...(document.querySelector("pp-toast-layer")?.shadowRoot?.querySelectorAll("button") ?? [])].find(node => node.textContent.trim() === "Undo")
  undo?.focus()
  return Boolean(undo)
}
function pressUndo() {
  document
    .querySelector("pp-toast-layer")
    .shadowRoot.querySelectorAll("button")
    .forEach(node => node.textContent.trim() === "Undo" && node.click())
}

/** The front tab reads the playlist and gets this answer, so nothing is sent from it. The tab beside it saves the whole batch, once. */
async function secondTabSaves({ bench }, answer) {
  const { windowId } = await playlistWindow(bench, ["first", "second"], videos("A"))
  bench.server.fault = (path, body, from) => (path.endsWith("/get_add_to_playlist") && from === plain("first") ? { body: answer } : undefined)
  await popup(bench, windowId, async card => {
    await card.press("gather", "Gather")
    await card.expect("gather", "Saved 2 videos to", "and closed their tabs.")
  })
  await nothingFollows()
  assert.equal(reads(bench, "/get_add_to_playlist")[0], plain("first"), "the front tab tried first")
  assert.deepEqual(reads(bench, "/edit_playlist"), [plain("second")])
  assert.deepEqual(writes(bench), [["PL_synthetic", "add syntheticA1", "add syntheticA2"]])
  assert.deepEqual(await bench.tabs(windowId), [plain("first"), plain("second")])
}

export const gatherCases = {
  async "09-1 two windows, one account"({ bench }) {
    await start(bench, { close: false })
    const [one, two, three] = [await bench.window(videos("A").map(watch)), await bench.window(videos("B").map(watch)), await bench.window(videos("C").map(watch))]
    await wait(2000)
    await miss(bench, one)
    await quiet(bench, one)
    await quiet(bench, two)
    await miss(bench, two)
    for (const windowId of [one, two, three]) await warns(bench, windowId, lost.player)
    await bench.expectRating("gather", "www", "Partly working", lost.player)

    // The queue still works meanwhile.
    await bench.settings("feature-gather", card => card.press("YouTube's queue"))
    await popup(bench, three, card => card.press("gather", "Gather"))
    await until(
      "the queue gets the rest of the list",
      () => bench.server.queued,
      queued => queued.length === 1
    )
    await wait(1500)
    await popup(bench, three, card => card.expect("gather", "Last gather: 2 videos into YouTube's queue"))
    assert.deepEqual(bench.server.queued, [{ sent: ["syntheticC2"], added: ["syntheticC2"] }])
    await bench.expectRating("gather", "www", "Partly working", lost.player)
    await bench.settings("feature-gather", card => card.press("YouTube's player"))

    // An older gather is still waiting for its list when a newer one is confirmed.
    await askPlayer(bench, one, false)
    await askPlayer(bench, two, true)
    await bench.expectRating("gather", "www", "Working")
    await wait(11000)
    await quiet(bench, one)
    // Had the late one counted, this next one would be the second in a row.
    await miss(bench, three)
    for (const windowId of [one, two, three]) await quiet(bench, windowId)
    await bench.expectRating("gather", "www", "Working")
  },

  async "09-1 two accounts"({ bench }) {
    await start(bench, { close: false })
    const one = await bench.window(videos("A").map(watch))
    await wait(1500)
    bench.server.account = "other-account"
    const two = await bench.window(videos("B").map(watch))
    await wait(1500)
    bench.server.account = "synthetic-account"
    await miss(bench, one)
    bench.server.account = "other-account"
    await miss(bench, two)
    await quiet(bench, one)
    await quiet(bench, two)
    await bench.expectRating("gather", "www", "Working")
    await miss(bench, two)
    await warns(bench, two, lost.player)
    await quiet(bench, one)
  },

  async "09-1 normal and private windows"({ bench }) {
    await start(bench, { close: false })
    const normal = await bench.window(videos("A").map(watch))
    const hidden = await bench.window(videos("B").map(watch), { incognito: true })
    await wait(2000)
    await miss(bench, normal)
    await miss(bench, hidden)
    await miss(bench, hidden)
    await quiet(bench, normal)
    await bench.expectRating("gather", "www", "Working")
    await miss(bench, normal)
    await warns(bench, normal, lost.player)
  },

  async "09-1 warning in a private window"({ bench }) {
    await start(bench, { close: false })
    const [one, two] = [await bench.window(videos("A").map(watch), { incognito: true }), await bench.window(videos("B").map(watch), { incognito: true })]
    await wait(2000)
    await miss(bench, one)
    await quiet(bench, one)
    await miss(bench, two)
    await warns(bench, two, lost.player)
    await warns(bench, one, lost.player)
  },

  async "09-1 two signed-out windows"({ bench }) {
    bench.server.signedIn = false
    await start(bench, { close: false })
    const [one, two] = [await bench.window(videos("A").map(watch)), await bench.window(videos("B").map(watch))]
    await wait(2000)
    await miss(bench, one)
    await miss(bench, two)
    await quiet(bench, one)
    await quiet(bench, two)
    await miss(bench, two)
    await warns(bench, two, lost.player)
    await quiet(bench, one)
  },

  async "09-2 queue in one tab"({ bench }) {
    await start(bench, { to: "queue" })
    const first = await bench.window(videos("A").map(watch))
    const partial = await bench.window(videos("B", 3).map(watch))
    // A YouTube Music tab counts as a source too.
    const complete = await bench.window([...videos("C").map(watch), music("syntheticM1")])
    await wait(2000)
    const gather = async (windowId, count) => {
      await popup(bench, windowId, card => card.press("gather", "Gather"))
      await bench.loaded(windowId, count)
      await wait(3500)
    }

    // The queue command is missing in the tab that this gather opens.
    bench.server.lost = ["commands"]
    await gather(first, 3)
    bench.server.lost = []
    assert.deepEqual(await bench.tabs(first), [...videos("A").map(watch), watch("syntheticA1")])
    assert.deepEqual(bench.server.queued, [])
    await warns(bench, first, lost.queue)
    await bench.expectRating("gather", "www", "Partly working", lost.queue)

    // YouTube adds one of the two videos that follow the first.
    bench.server.accepts = sent => sent.slice(0, 1)
    await gather(partial, 4)
    assert.deepEqual(bench.server.queued, [{ sent: ["syntheticB2", "syntheticB3"], added: ["syntheticB2"] }])
    await nothingFollows()
    assert.deepEqual(await bench.tabs(partial), [...videos("B", 3).map(watch), watch("syntheticB1")])

    bench.server.accepts = sent => sent
    await popup(bench, complete, card => card.press("gather", "Gather"))
    await until(
      "only the new tab stays open",
      () => bench.tabs(complete),
      tabs => tabs.length === 1 && tabs[0] === watch("syntheticC1")
    )
    assert.deepEqual(bench.server.queued.slice(1), [{ sent: ["syntheticC2", "syntheticM1"], added: ["syntheticC2", "syntheticM1"] }])
    await quiet(bench, complete)
    await popup(bench, complete, card => card.expect("gather", "Last gather: 3 videos into YouTube's queue"))
    await warns(bench, first)
    await bench.expectRating("gather", "www", "Partly working", lost.queue)
    assert.equal((await bench.tabs(first)).length, 3)
  },

  // The front tab's answer leaves out the chosen playlist.
  "09-3 first tab doesn't list the playlist": run =>
    secondTabSaves(run, { contents: [{ playlistAddToOptionRenderer: { playlistId: "PL_spare", title: { simpleText: "Fixture spare" }, containsSelectedVideos: "NONE" } }] }),
  "09-3 first tab changed account": run => secondTabSaves(run, { responseContext: { mainAppWebResponseContext: { datasyncId: "other-account" } } }),
  "09-3 first tab's answer is broken": run => secondTabSaves(run, {}),

  async "09-3 playlist or account changes"({ bench }) {
    const { windowId } = await playlistWindow(bench, ["first", "second"], videos("A"))
    const all = await bench.tabs(windowId)
    /** Changes something while the first read of the playlist is under way. */
    const during = async change => {
      let release
      const held = new Promise(resolve => (release = resolve))
      const before = bench.server.requests.length
      bench.server.fault = path => (path.endsWith("/get_add_to_playlist") ? held : undefined)
      await popup(bench, windowId, async card => {
        await card.press("gather", "Gather")
        await until("Perchling reads the playlist", () => bench.server.requests.slice(before).some(({ path }) => path.endsWith("/get_add_to_playlist")), Boolean)
        await change()
        release()
        await until(
          "the gather ends",
          () => card.row("gather"),
          text => /Couldn't|Last gather|stay open|Choose/.test(text ?? "")
        )
        await nothingFollows()
      })
      bench.server.fault = () => undefined
      assert.deepEqual(writes(bench), [])
      assert.deepEqual(await bench.tabs(windowId), all)
    }
    await during(() => bench.destination("gather", "PL_synthetic", "PL_spare"))
    await during(async () => (bench.server.switched = "other-account"))
  },

  async "09-3 lost reply"({ bench }) {
    const { windowId } = await playlistWindow(bench, ["first", "second"], videos("A"), whenFull)
    const all = await bench.tabs(windowId)
    bench.server.fault = path => (path.endsWith("/edit_playlist") ? "lost" : undefined)
    const review = ["YouTube didn't confirm the save to", "These tabs stay open.", "Already in the playlist: syntheticA1, syntheticA2."]
    await popup(bench, windowId, async card => {
      await card.press("gather", "Gather")
      await card.expect("gather", ...review)
    })
    const gathered = Date.now()
    bench.server.fault = () => undefined
    await wait(5000)
    await popup(bench, windowId, card => card.expect("gather", ...review))
    const sent = [["PL_synthetic", "add syntheticA1", "add syntheticA2"]]
    assert.deepEqual(writes(bench), sent)
    assert.deepEqual(await bench.tabs(windowId), all)

    // The playlist already holds both videos, and a later gather still leaves their tabs alone. A window gathers at most once a minute.
    await wait(gathered + 62000 - Date.now())
    const later = videos("B", 5)
    for (const [index, video] of later.entries()) {
      await bench.addTab(windowId, watch(video))
      await bench.loaded(windowId, all.length + index + 1)
    }
    await gathersAlone(
      bench,
      windowId,
      "Perchling gathers new videos by itself",
      () => writes(bench).length,
      count => count > 1
    )
    await nothingFollows()
    // On a slow machine the last new videos can arrive after this gather, and then they wait for the next one.
    const [first, [playlist, ...added], ...more] = writes(bench)
    assert.deepEqual([first, more], [sent[0], []])
    assert.equal(playlist, "PL_synthetic")
    const saved = later.filter(video => added.includes("add " + video))
    assert.deepEqual(
      added,
      saved.map(video => "add " + video),
      "only new videos are sent"
    )
    assert.deepEqual(await bench.tabs(windowId), [...all, ...later.filter(video => !saved.includes(video)).map(watch)])
  },

  async "09-4 rate limit"({ bench }) {
    await playlistWindow(bench, ["first"], [], whenFull)
    bench.server.fault = path => (path.endsWith("/get_add_to_playlist") ? { status: 429, body: {} } : undefined)
    const one = await fill(bench, videos("A", 5))
    await gathersAlone(
      bench,
      one,
      "Perchling gathers by itself",
      () => reads(bench, "/get_add_to_playlist").length,
      count => count > 0
    )
    const limited = Date.now()
    await wait(2000)
    bench.server.fault = () => undefined
    const count = reads(bench, "/get_add_to_playlist").length

    // Each window has its own pace, so only the account's pause can hold this one back.
    const two = await fill(bench, videos("B", 5))
    await wait(8000)
    assert.deepEqual(writes(bench), [])
    assert.equal(reads(bench, "/get_add_to_playlist").length, count, "nothing is asked during the pause")
    assert.equal((await bench.tabs(two)).length, 6)

    await wait(limited + 62000 - Date.now())
    assert.deepEqual(writes(bench), [])
    assert.equal((await bench.tabs(one)).length, 6)
    const three = await fill(bench, videos("C", 5))
    await gathersAlone(
      bench,
      three,
      "the later run saves its videos and closes their tabs",
      () => bench.tabs(three),
      tabs => tabs.length === 1
    )
    const later = writes(bench).find(write => write.includes("add syntheticC1"))
    assert.deepEqual(later, ["PL_synthetic", ...videos("C", 5).map(video => "add " + video)])
  },

  async "09-4 refused batch"({ bench }) {
    await playlistWindow(bench, ["first"], [], whenFull)
    const refuse = ({ actions }) => actions.map(({ addedVideoId }) => ({ playlistEditVideoAddedResultData: { videoId: addedVideoId, status: "STATUS_VIDEO_UNAVAILABLE" } }))
    bench.server.fault = (path, body) => (path.endsWith("/edit_playlist") ? { body: { status: "STATUS_SUCCEEDED", playlistEditResults: refuse(body) } } : undefined)
    const refused = videos("A", 5)
    const one = await fill(bench, refused)
    await gathersAlone(
      bench,
      one,
      "Perchling gathers by itself",
      () => bench.server.writes.length,
      count => count > 0
    )
    await wait(1500)
    bench.server.fault = () => undefined
    assert.deepEqual(writes(bench), [["PL_synthetic", ...refused.map(video => "add " + video)]])
    assert.equal((await bench.tabs(one)).length, 6)

    const two = await fill(bench, [...refused.slice(0, 2), ...videos("B", 5)])
    await gathersAlone(
      bench,
      two,
      "only the new videos' tabs close",
      () => bench.tabs(two),
      tabs => tabs.length === 3
    )
    await nothingFollows()
    assert.deepEqual(writes(bench).slice(1), [["PL_synthetic", ...videos("B", 5).map(video => "add " + video)]])
    assert.deepEqual((await bench.tabs(two)).slice(1), refused.slice(0, 2).map(watch))
  },

  async "09-5 Undo stops halfway"({ bench }) {
    await start(bench, { to: "playlist" })
    const saver = await bench.open(plain("saver"))
    // The blank tab in front keeps the window open once its videos are gathered.
    const one = await bench.window(["about:blank", ...videos("A").map(watch)])
    await wait(2500)
    await bench.destination("gather", undefined, "PL_synthetic")

    // The popup closes before the gather ends, so its result shows in the page that saved it. A toast stays while it has the focus.
    let release
    const held = new Promise(resolve => (release = resolve))
    bench.server.fault = path => (path.endsWith("/get_add_to_playlist") ? held : undefined)
    await popup(bench, one, card => card.press("gather", "Gather"))
    release()
    await until("the page offers Undo", () => saver.evaluate(focusUndo), Boolean)
    assert.deepEqual(await bench.tabs(one), ["about:blank"])
    assert.deepEqual(writes(bench), [["PL_synthetic", "add syntheticA1", "add syntheticA2"]])
    const list = bench.server.playlists.get("PL_synthetic")
    const [gone, left] = list.entries.map(entry => entry.setVideoId)

    // This page has lost YouTube's own command, so Undo has only a signed request left. YouTube removes one of the two entries and answers for that one alone.
    await saver.evaluate(() => window.fixture.take())
    bench.server.fault = (path, body) => {
      if (!path.endsWith("/edit_playlist") || body.actions[0].action === "ACTION_ADD_VIDEO") return undefined
      list.entries = list.entries.filter(entry => entry.setVideoId !== gone)
      return { body: { status: "STATUS_SUCCEEDED", playlistEditResults: [{ playlistEditVideoRemovedResultData: { setVideoId: gone, status: "STATUS_SUCCEEDED" } }] } }
    }
    await popup(bench, one, async card => {
      await card.press("gather", "Undo")
      await card.expect("gather", "Couldn't undo.")
    })
    assert.deepEqual(writes(bench).slice(1), [["PL_synthetic", "remove " + gone, "remove " + left]])
    assert.deepEqual(await bench.tabs(one), ["about:blank"])
    await bench.expectRating("gather", "www", "Partly working", lost.undo)
    await warns(bench, saver.windowId)
    await bench.expectBadge(saver, null)

    bench.server.fault = () => undefined
    const two = await bench.window(["about:blank", ...videos("B").map(watch)])
    await wait(2500)
    await popup(bench, two, async card => {
      await card.press("gather", "Gather")
      await card.expect("gather", "Saved 2 videos to", "and closed their tabs.")
    })
    assert.deepEqual(writes(bench).slice(2), [["PL_synthetic", "add syntheticB1", "add syntheticB2"]])
    await bench.expectRating("gather", "www", "Partly working", lost.undo)

    await saver.evaluate(pressUndo)
    await until(
      "the first gather's tabs are open again",
      () => bench.tabs(one),
      tabs => tabs.length === 3
    )
    await nothingFollows()
    assert.deepEqual(writes(bench).slice(3), [["PL_synthetic", "remove " + left]])
    assert.deepEqual((await bench.tabs(one)).sort(), ["about:blank", ...videos("A").map(watch)])
    assert.deepEqual(
      list.entries.map(entry => entry.videoId),
      videos("B")
    )
    await bench.expectRating("gather", "www", "Working")
  }
}
