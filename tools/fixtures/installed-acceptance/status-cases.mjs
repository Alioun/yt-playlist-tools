import assert from "node:assert/strict"
import { gate, knownGap, until, wait } from "./bench.mjs"
import * as music from "./music-page.mjs"
import * as youtube from "./www-page.mjs"

// Tickets 04 and 05, .scratch/feature-health/issues/04-feature-status.md and 05-recovery.md. Each case below is one of their acceptance cases.
const { actions, buttons, rate, shortcuts } = music
const { cardKeys, watchButton } = youtube
const uncertain = "Couldn't tell which"
const lostMarks = "can't show where a video is already saved"
const notice = /(isn't|aren't) working right now because YouTube/
/** A waiting song in the queue. Song rows get no Like button, because YouTube Music gives them its own. */
const waiting = "#queued-syntheticQ1"
const add = (playlist, video) => ({ playlist, actions: [["add", video]] })

/** Nothing was announced, and the toolbar icon is as usual. */
async function calm(bench, user) {
  assert.deepEqual(
    (await user.toasts()).filter(text => notice.test(text)),
    [],
    "no notice shows"
  )
  await bench.expectBadge(user.page, null)
}
const signals = async (bench, words) => (await bench.report()).signals.filter(line => line.includes(words))
/** Waits for a write beyond the first `count`, and for one too many. */
async function expectWrites(bench, expected) {
  await until(
    "the writes reach YouTube",
    () => bench.server.writes.length,
    count => count >= expected.length
  )
  await wait(1200)
  assert.deepEqual(bench.server.writes, expected)
}

/** YouTube stops saying which playlists hold a video, and the picker key finds that out. */
async function loseMarks(bench, user) {
  const mark = page => page.row("Fixture list").getAttribute("aria-checked")
  async function openPicker() {
    await user.page.bringToFront()
    await user.page.keyboard.press("Escape")
    await user.picker.waitFor({ state: "detached" })
    await user.point()
    await user.strike("picker")
    await user.row("Fixture list").waitFor()
    await wait(1500)
  }
  async function still() {
    for (const feature of [cardKeys, watchButton]) await rate(bench, user, feature, "Partly working", lostMarks)
    await calm(bench, user)
  }
  bench.server.marks = false
  await openPicker()
  assert.equal(await mark(user), "mixed", "the rows show no marks")
  await user.page.keyboard.press("Escape")
  await still()
  return { still, openPicker, mark }
}

/** One page of a site that Perchling can't start on, because the page's configuration has another name, beside a healthy page. */
async function lostSite({ bench }, site) {
  const onMusic = site === "music"
  const features = onMusic ? [actions, shortcuts] : [cardKeys, watchButton]
  const healthy = onMusic ? await music.start(bench, ["next"], ["next"]) : await youtube.start(bench)
  for (const feature of features) await rate(bench, healthy, feature, "Working")
  bench.server.lost = ["config"]
  const page = await bench.open(onMusic ? music.address("syntheticP1") : youtube.address("syntheticV1"))
  await wait(9000)
  const seen = await bench.popup(page.windowId, onMusic ? "YouTube Music" : "YouTube", popup => popup.text(), { known: false })
  assert.ok(/not working|isn't working|aren't working/i.test(seen), "the popup tells that nothing works: " + seen.slice(0, 160))
  for (const feature of features) await bench.expectRating(feature, site, "Not working")
  await bench.expectBadge(page, "2 features aren't working in this tab")
  await bench.expectBadge(healthy.page, null)
}

/** A site that couldn't start and then does. Only the failed start is over. A command or a mark that was missing before still is. */
async function restarted({ bench }, site) {
  const onMusic = site === "music"
  const features = onMusic ? [actions, shortcuts] : [cardKeys, watchButton]
  const user = onMusic ? await music.start(bench, ["queue", "like"], ["queue", "like"], { lost: ["like"] }) : await youtube.start(bench)
  const older = onMusic ? "Like" : lostMarks
  if (onMusic) {
    await user.strike("like", waiting)
    await user.expectToast("Like isn't working right now")
  } else await loseMarks(bench, user)
  const usual = bench.server.lost
  for (const feature of features) await rate(bench, user, feature, "Partly working", older)

  bench.server.lost = [...usual, "config"]
  await user.page.reload()
  for (const feature of features) await bench.expectRating(feature, site, "Not working")
  await bench.expectBadge(user.page, "2 features aren't working in this tab")

  bench.server.lost = usual
  await user.page.reload()
  await (onMusic ? music : youtube).settled(user.page)
  for (const feature of features) await rate(bench, user, feature, "Partly working", older)
  await bench.expectBadge(user.page, null)
}

/**
 * A save that YouTube refused. Pointing at more items may bring the way to save back, but writes nothing. An unreadable item stays blocked, and so does an account that changed.
 * Only a confirmed save clears the warning. YouTube has two ways to send a save. With `both` the first one goes missing after its failure, so the second one fails too.
 */
async function failedSave({ bench }, site, { switched = false, both = false } = {}) {
  const onMusic = site === "music"
  const [bad, one, two] = onMusic ? ["#conflicting", "#row1", "#row2"] : ["#damaged", "#card1", "#card2"]
  const [videoOne, videoTwo] = onMusic ? ["syntheticR1", "syntheticR2"] : ["syntheticC1", "syntheticC2"]
  bench.server.items = onMusic
    ? [{ id: "conflicting", name: "Fixture episode", video: "syntheticE1", titled: "syntheticE1", links: ["/browse/MPEDsyntheticE2"] }]
    : [
        { id: "damaged", video: "syntheticB1", opens: "syntheticX1" },
        { id: "card1", video: videoOne },
        { id: "card2", video: videoTwo }
      ]
  const user = onMusic ? await music.start(bench, [], ["save"]) : await youtube.start(bench, { pressed: ["one"], button: false })
  await bench.destination(onMusic ? "music-save" : youtube.first, undefined, "PL_synthetic")
  const [feature, name, job] = onMusic ? [shortcuts, "save", "job=save"] : [cardKeys, "one", "job=add"]
  await rate(bench, user, feature, "Working")
  bench.server.fault = path => (path.endsWith("/edit_playlist") ? { status: 400 } : undefined)
  for (const way of both ? ["command", "signed"] : ["command"]) {
    if (way === "signed") await user.take()
    await user.clearToasts()
    await user.strike(name, one)
    await user.expectToast("Couldn't save")
  }
  await rate(bench, user, feature, "Not working")
  await bench.expectBadge(user.page, onMusic ? "Quick-action shortcuts" : "Playlist shortcuts")
  const refused = user.writes()
  assert.ok(refused > 0)

  bench.server.fault = () => undefined
  if (both) await user.give()
  await user.page.bringToFront()
  for (const at of [one, two, bad]) await user.point(at)
  await wait(6000)
  assert.equal(user.writes(), refused, "looking for the command again writes nothing")
  await rate(bench, user, feature, "Not working")
  await user.page.bringToFront()
  if (both) {
    // YouTube looks for a missing command at the next key press, and that press still gets the old answer.
    await user.strike(name, bad)
    await wait(1500)
  }
  await user.clearToasts()
  await user.strike(name, bad)
  await user.expectToast(uncertain)
  if (switched) {
    bench.server.switched = "another-account"
    await user.clearToasts()
    await user.strike(name, two)
    await user.expectToast("account")
    // The popup can't tell whose page this is any more.
    user.known = false
  }
  await wait(1500)
  assert.equal(user.writes(), refused, "a blocked press writes nothing")
  await rate(bench, user, feature, "Not working")
  if (switched) return

  await user.page.bringToFront()
  await user.strike(name, two)
  await expectWrites(bench, [...bench.server.writes.slice(0, refused), add("PL_synthetic", videoTwo)])
  await rate(bench, user, feature, "Working")
  await bench.expectBadge(user.page, null)
  const history = await signals(bench, job)
  assert.ok(history.length && history.every(line => line.includes("cleared")), "the report keeps the failure as cleared: " + history)
  assert.deepEqual(
    bench.server.playlists.get("PL_synthetic").entries.map(entry => entry.videoId),
    [videoTwo]
  )
}

/**
 * The YouTube page goes on to another video while a playlist read is under way, and the answer that arrives late makes no sense.
 * One YouTube page sends its playlist requests one after another, so two of them never cross.
 */
async function lateFromBefore({ bench }) {
  const user = await youtube.start(bench)
  const held = gate()
  let asked = 0
  let arrived = 0
  bench.server.fault = async path => {
    if (!path.endsWith("/get_add_to_playlist")) return
    asked++
    await held.opened
    arrived++
    return { body: {} }
  }
  await user.strike("picker")
  await until(
    "a playlist read starts",
    () => asked,
    count => count > 0
  )
  await user.page.evaluate(() => window.fixture.navigate())
  await wait(1500)
  held.open()
  await until(
    "the answer arrives",
    () => arrived,
    count => count === asked
  )
  await wait(6000)
  for (const feature of [cardKeys, watchButton]) await rate(bench, user, feature, "Working")
}

/** YouTube Music asks an open YouTube tab where a song is. Two such reads go to two tabs, and the older one's answer arrives last. */
async function crossed({ bench }, late) {
  const user = await music.start(bench, ["next"], ["picker"], { youtube: true })
  const slow = await bench.open("https://www.youtube.com/watch?v=syntheticW1", { windowId: user.page.windowId })
  const fast = await bench.open("https://www.youtube.com/watch?v=syntheticW2", { windowId: user.page.windowId })
  await wait(4500)
  const names = { contents: [...bench.server.playlists].map(([playlistId, { title }]) => ({ playlistAddToOptionRenderer: { playlistId, title: { simpleText: title } } })) }
  const held = gate()
  const arrived = []
  bench.server.fault = async (path, body, from) => {
    if (!path.endsWith("/get_add_to_playlist")) return
    // YouTube Music itself only names the playlists.
    if (from.startsWith("https://music.")) return { body: names }
    const older = from.includes("syntheticW1")
    if (older) await held.opened
    arrived.push(older ? "older" : "newer")
    return older === (late === "failure") ? { body: {} } : undefined
  }
  const look = async tab => {
    // Perchling asks the YouTube tab the user looked at last.
    await tab.bringToFront()
    await wait(600)
    await user.page.bringToFront()
    await user.point()
    await user.strike("picker")
    await user.picker.waitFor()
    await wait(1500)
    await user.page.keyboard.press("Escape")
    await user.picker.waitFor({ state: "detached" })
  }
  await look(slow)
  await look(fast)
  await until(
    "the newer answer arrives",
    () => arrived.join(),
    order => order === "newer"
  )
  held.open()
  await until(
    "both answers arrive",
    () => arrived.join(),
    order => order === "newer,older"
  )
  await wait(6000)
  if (late === "failure") await rate(bench, user, shortcuts, "Working")
  // The picker is this feature's only control.
  else await rate(bench, user, shortcuts, "Not working")
}

export const statusCases = {
  async "04-1 Music header"({ bench }) {
    const conflicting = { id: "header", name: "Fixture episode", video: "syntheticE1", header: true }
    const commands = [
      { position: "INSERT_AFTER_CURRENT_VIDEO", target: "syntheticE1", start: "syntheticE1" },
      { position: "INSERT_AT_END", target: "syntheticE2", start: "syntheticE2" }
    ]
    bench.server.items = [{ ...conflicting, commands }]
    const user = await music.start(bench, ["next", "queue"], ["next", "queue"])
    // The page reports what its own scan rejected within 5 seconds. Nobody has pointed at anything yet.
    await wait(4000)
    assert.deepEqual(await user.labels("#header"), [], "the header gets no buttons")
    assert.deepEqual(await user.toasts(), [], "the scan says nothing")
    for (const feature of [actions, shortcuts]) await rate(bench, user, feature, "Working")
    await calm(bench, user)
    assert.equal((await signals(bench, "unrecognised job=itemInfo")).length, 1, "the report keeps the miss")

    await user.click("#row1", buttons.next)
    await until("the next song goes in", user.queue, queue => queue[1] === "syntheticR1")
    await user.strike("queue", "#row2")
    await until("the next key works", user.queue, queue => queue.at(-1) === "syntheticR2")
    await wait(1000)
    assert.deepEqual(await user.queue(), [music.playing, "syntheticR1", ...music.startQueue.slice(1), "syntheticR2"])
    for (const feature of [actions, shortcuts]) await rate(bench, user, feature, "Working")
  },

  async "04-2 YouTube card"({ bench }) {
    bench.server.items = [...["a", "b", "c"].map((id, i) => ({ id, video: "syntheticB" + i, opens: "syntheticX" + i })), { id: "readable", video: "syntheticC1" }]
    const user = await youtube.start(bench)
    await bench.destination(youtube.first, undefined, "PL_synthetic")
    for (const at of ["#a", "#a", "#a", "#b", "#c"]) {
      await user.clearToasts()
      await user.strike("one", at)
      await user.expectToast(uncertain)
    }
    await wait(5500)
    assert.deepEqual(bench.server.writes, [], "an unreadable card saves nothing")
    await rate(bench, user, cardKeys, "Working")
    await calm(bench, user)
    await user.strike("one", "#readable")
    await expectWrites(bench, [add("PL_synthetic", "syntheticC1")])
    await rate(bench, user, cardKeys, "Working")
    assert.ok((await signals(bench, "item-unrecognised")).length, "the report keeps the misses")
  },

  async "04-3 saving without check marks"({ bench }) {
    const user = await youtube.start(bench)
    await bench.destination("quick-save", undefined, "PL_synthetic")
    await bench.destination(youtube.first, null, "PL_spare")
    await loseMarks(bench, user)
    await user.page.bringToFront()
    await user.saveOnce("Fixture list")
    await wait(1500)
    // The menu stays open with its result, and an open menu takes the keys.
    await user.page.keyboard.press("Escape")
    await user.point()
    await user.strike("one")
    await expectWrites(bench, [add("PL_synthetic", youtube.playing), add("PL_spare", youtube.playing)])
  },

  async "04-4 Like lost beside Add to queue"({ bench }) {
    const user = await music.start(bench, ["queue", "like"], ["queue", "like"], { lost: ["like"] })
    assert.deepEqual(await user.labelsAt(waiting), [buttons.queue, buttons.like], "nobody has missed Like yet")
    await user.strike("like", "#row1")
    await user.expectToast("Like isn't working right now")
    for (const feature of [actions, shortcuts]) await rate(bench, user, feature, "Partly working", "Like")
    await user.page.bringToFront()
    await until(
      "only Like is hidden",
      () => user.labelsAt(waiting),
      labels => labels.join() === buttons.queue
    )
    await user.strike("like", "#row1")
    await until(
      "the page announces the loss once",
      () => user.notices(),
      notices => notices.length > 0
    )
    await bench.expectBadge(user.page, null)
    await user.click("#row1", buttons.queue)
    await user.strike("queue", "#row2")
    await until("both ways to the queue work", user.queue, queue => queue.length === 6)
    assert.deepEqual(await user.queue(), [...music.startQueue, "syntheticR1", "syntheticR2"])
    assert.deepEqual(await user.page.evaluate(() => window.fixture.liked), [])
  },
  async "04-4 Like lost as the only action"({ bench }) {
    const user = await music.start(bench, ["like"], ["like"], { lost: ["like"] })
    assert.deepEqual(await user.labelsAt(waiting), [buttons.like], "nobody has missed Like yet")
    await user.strike("like", "#row1")
    await user.expectToast("Like isn't working right now")
    for (const feature of [actions, shortcuts]) await rate(bench, user, feature, "Not working")
    await user.strike("like", "#row1")
    await until(
      "the page announces the loss",
      () => user.notices(),
      notices => notices.length > 0
    )
    await bench.expectBadge(user.page, "2 features aren't working in this tab")
    await user.page.bringToFront()
    assert.deepEqual(await user.labelsAt(waiting), [])
  },

  async "05-2 check marks back"({ bench }) {
    const user = await youtube.start(bench)
    const { windowId } = user.page
    const own = from => from?.includes(youtube.playing)
    const read = path => path.endsWith("/get_add_to_playlist")
    const { still, openPicker, mark } = await loseMarks(bench, user)

    // Another tab reads every mark.
    bench.server.marks = true
    bench.server.fault = (path, _, from) => (read(path) && own(from) ? { body: {} } : undefined)
    const other = await youtube.visit(bench, "syntheticV1", { windowId })
    await other.strike("picker")
    await until(
      "the other tab shows its marks",
      () => mark(other),
      state => state === "false"
    )
    await wait(6000)
    await other.page.close()
    await still()

    // The next read here misses one mark.
    const [first, second] = [...bench.server.playlists].map(([playlistId, { title }]) => ({ playlistId, title: { simpleText: title } }))
    const contents = [{ ...first, containsSelectedVideos: "NONE" }, second].map(playlistAddToOptionRenderer => ({ playlistAddToOptionRenderer }))
    bench.server.fault = (path, _, from) => (read(path) && own(from) ? { body: { contents } } : undefined)
    await openPicker()
    assert.equal(await mark(user), "mixed")
    await wait(6000)
    await still()

    // Check now reads the account in this tab. It says how many of its reads passed.
    const { said } = await bench.report()
    assert.ok(said.includes("3 of 3 checks passed on YouTube."), said.join(" "))
    await still()

    bench.server.fault = () => undefined
    await openPicker()
    await until(
      "the marks are back",
      () => mark(user),
      state => state === "false"
    )
    for (const feature of [cardKeys, watchButton]) await rate(bench, user, feature, "Working")
    const lost = await signals(bench, "job=membership")
    assert.ok(lost.length && lost.every(line => line.includes("cleared")), "the report keeps the loss as cleared: " + lost)
    await calm(bench, user)
    assert.deepEqual(bench.server.writes, [], "no read writes anything")
  },

  async "04-5 unknown account on YouTube Music"({ bench }) {
    bench.server.named = false
    const user = await music.start(bench, ["save"], ["save"])
    await user.strike("save", "#row1")
    await wait(1500)
    assert.deepEqual(bench.server.writes, [], "nothing is saved to an account nobody can name")
    for (const feature of [actions, shortcuts]) await bench.expectRating(feature, "music", "Not working")
    await bench.expectBadge(user.page, "2 features aren't working in this tab")
  },
  async "04-5 queue actions without an account on YouTube Music"({ bench }) {
    bench.server.named = false
    const user = await music.start(bench, ["queue", "save"], ["queue", "save"])
    await knownGap("ticket 27", "the Add to queue key works without an account", async () => {
      await user.strike("queue", "#row1")
      await until("the song goes in", user.queue, queue => queue.at(-1) === "syntheticR1")
    })
    await knownGap("ticket 27", "a waiting song shows its Add to queue button without an account", async () => {
      assert.deepEqual(await user.labelsAt(waiting), [buttons.queue])
    })
    await knownGap("ticket 27", "a feature with a working queue action is Partly working without an account", async () => {
      for (const feature of [actions, shortcuts]) await bench.expectRating(feature, "music", "Partly working")
    })
    assert.deepEqual(bench.server.writes, [])
  },
  async "04-5 unknown account on YouTube"({ bench }) {
    bench.server.named = false
    const user = await youtube.start(bench)
    await user.strike("one")
    await wait(1500)
    assert.deepEqual(bench.server.writes, [], "nothing is saved to an account nobody can name")
    for (const feature of [cardKeys, watchButton]) await bench.expectRating(feature, "www", "Not working")
    await bench.expectBadge(user.page, "2 features aren't working in this tab")
  },

  "04-6 YouTube without its configuration": check => lostSite(check, "www"),
  "04-6 YouTube Music without its configuration": check => lostSite(check, "music"),

  async "05-3 both commands lost, one back at a time"({ bench }) {
    const user = await music.start(bench, ["queue", "like"], ["queue", "like"], { lost: ["like", "insert", "move"] })
    const both = [actions, shortcuts]
    const untouched = async () => {
      assert.deepEqual(await user.queue(), music.startQueue, "no check changes the queue")
      assert.deepEqual(await user.page.evaluate(() => window.fixture.liked), [], "no check likes anything")
    }
    await user.strike("like", "#row1")
    await user.expectToast("Like isn't working right now")
    // Adding a song and moving a waiting one are two commands, and each is missed at its own press.
    for (const at of ["#row1", "#queued-syntheticQ2"]) {
      await user.clearToasts()
      await user.strike("queue", at)
      await user.expectToast("Add to queue isn't working right now")
    }
    for (const feature of both) await rate(bench, user, feature, "Not working")
    await user.strike("like", "#row1")
    await until(
      "the page announces the loss",
      () => user.notices(),
      notices => notices.length > 0
    )
    await bench.expectBadge(user.page, "2 features aren't working in this tab")
    await user.page.bringToFront()
    assert.deepEqual(await user.labelsAt(waiting), [])

    await user.give("like")
    await user.clearToasts()
    await user.point("#row3")
    for (const feature of both) await rate(bench, user, feature, "Partly working", "Add to queue")
    await bench.expectBadge(user.page, null)
    await untouched()
    const showing = () => user.page.evaluate(() => window.fixture.showing())
    assert.equal((await showing()).includes("Like"), false, "no notice names Like any more")

    await user.page.bringToFront()
    assert.deepEqual(await user.labelsAt(waiting), [buttons.like], "Like has its button again")
    for (const command of ["insert", "move"]) await user.give(command)
    await user.point("#row4")
    for (const feature of both) await rate(bench, user, feature, "Working")
    await untouched()
    assert.equal(await showing(), "", "the notice is gone")
    await user.page.bringToFront()
    await user.click(waiting, buttons.like)
    await user.strike("queue", "#row6")
    await until("both work again", user.queue, queue => queue.at(-1) === "syntheticR6")
    assert.deepEqual(await user.page.evaluate(() => window.fixture.liked), [["syntheticQ1", "LIKE"]])
  },

  async "05-3 toolbar title after a recovery"({ bench }) {
    const user = await music.start(bench, ["like"], ["like"], { lost: ["like"] })
    await user.strike("like", "#row1")
    await rate(bench, user, actions, "Not working")
    const title = async () => (await bench.badge(user.page.tabId)).title
    await until("the title names the failure", title, text => text.includes("aren't working"))
    await user.page.bringToFront()
    await user.give("like")
    await user.point("#row2")
    await rate(bench, user, actions, "Working")
    await bench.expectBadge(user.page, null)
    await until("the title is the usual one", title, text => text === "Perchling")
  },

  "05-4 failed save on YouTube Music": check => failedSave(check, "music"),
  "05-4 failed save on YouTube": check => failedSave(check, "www"),
  "05-4 failed save, both ways on YouTube": check => failedSave(check, "www", { both: true }),
  "05-4 failed save, account changed on YouTube Music": check => failedSave(check, "music", { switched: true }),
  "05-4 failed save, account changed on YouTube": check => failedSave(check, "www", { switched: true, both: true }),

  async "05-5 next page and reload"({ bench }) {
    // This page alone shows songs that Perchling can't recognise. The lost Like belongs to the whole site.
    const user = await music.start(bench, ["queue", "like"], ["queue", "like"], { lost: ["rows", "like"] })
    const items = "Perchling cannot read items on the page"
    await rate(bench, user, shortcuts, "Partly working", items)
    await user.page.bringToFront()
    await user.strike("like", waiting)
    await user.expectToast("Like isn't working right now")
    await rate(bench, user, shortcuts, "Partly working", "Like")
    const only = async () => {
      for (const feature of [actions, shortcuts]) {
        await rate(bench, user, feature, "Partly working", "Like")
        assert.equal((await bench.rated(feature, "music")).includes(items), false, "the old page's warning is gone")
      }
      await user.page.bringToFront()
    }
    bench.server.lost = ["like"]
    await user.play("syntheticP1")
    await only()
    await user.page.reload()
    await music.settled(user.page)
    await only()
    assert.deepEqual(await user.labelsAt(waiting), [buttons.queue])
    bench.server.lost = []
    await user.page.reload()
    await music.settled(user.page)
    // Pointing at a song is what makes Perchling look for the command again.
    await user.point("#row1")
    for (const feature of [actions, shortcuts]) await rate(bench, user, feature, "Working")
    await user.page.bringToFront()
    await until(
      "both buttons are back",
      () => user.labelsAt(waiting),
      labels => labels.join() === [buttons.queue, buttons.like].join()
    )
    assert.deepEqual(await user.page.evaluate(() => window.fixture.liked), [])
  },

  "05-5 started after a failed start on YouTube": check => restarted(check, "www"),
  "05-5 started after a failed start on YouTube Music": check => restarted(check, "music"),

  "05-6 late failure after a newer success": check => crossed(check, "failure"),
  "05-6 late success after a newer failure": check => crossed(check, "success"),
  "05-6 late failure from the page before": lateFromBefore
}
