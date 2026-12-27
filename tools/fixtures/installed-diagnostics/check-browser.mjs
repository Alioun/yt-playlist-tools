import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { once } from "node:events"
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { inspect } from "node:util"
import { chromium, firefox } from "playwright"

const site = await readFile(new URL("../installed-recovery/site.html", import.meta.url), "utf8")
const items = await readFile(new URL("items.js", import.meta.url), "utf8")
const reports = resolve(".output/diagnostics-reports")
/** An optional run to do alone, such as firefox-music, and an optional stage, such as reports. */
const [, , only, onlyStage] = process.argv
const policy = "https://alioun.github.io/yt-playlist-tools/privacy/"
/** A save to the list each check picks. The other list stays untouched. */
const savedTo = video => ["PL_synthetic", video]
const itemOn = video => "synthetB" + video.slice(-2) + "1"
const sites = {
  www: { name: "YouTube", video: "synthetic01", itemJob: "videoInfo", brokenJob: "playlists", reads: ["account", "accountLabel", "playlists"] },
  music: { name: "YouTube Music", video: "synthetic02", itemJob: "itemInfo", brokenJob: "nowPlaying", reads: ["account", "castState", "nowPlaying"] }
}
/** Every account, playlist, video and title on the pages contains one of these words. A report holds no address either. */
const privateText = /synthet|fixture|test track|test artist|SAPISID|:\/\/|www\.|\.com|@|PL_/i
const shortcuts = { KeyS: "Shift+S", KeyD: "Shift+D", KeyF: "Shift+F", KeyG: "Shift+G" }

// Runs in the installed extension's onboarding tab. Only the disposable profile sees these settings.
async function configure(codes) {
  const api = globalThis.browser ?? chrome
  const build = api.runtime.getManifest().version + "-production"
  const send = (kind, payload) => api.runtime.sendMessage({ v: 1, build, id: crypto.randomUUID(), kind, payload })
  const ready = await send("ui.heldAgree", { action: "read" })
  if (ready?.result?.kind !== "not-held") throw Error("Profile not ready")
  const key = (code, rest) => ({ code, char: code.at(-1).toLowerCase(), ctrl: false, alt: false, shift: false, meta: false, ...rest })
  const picker = key("KeyP", { alt: true })
  const list = codes.map((code, index) => ({ id: "save0" + index, key: key(code, { shift: true }), label: "", watchLaterOnEveryAccount: false }))
  const data = {
    shortcuts: { preset: true, music: true, picker, list },
    musicKeys: { preset: true, keys: { picker, next: key("KeyN", { alt: true }) } },
    musicActions: { preset: true, buttons: { bar: true, next: true, queue: true } }
  }
  await api.storage.local.set({ "doc:settings": { v: 1, gen: "seed", by: "fixture", at: 1, data } })
  const selected = ["watch-button", "shortcuts", "music-actions", "music-keys"]
  // The disclosure's version differs between release lines, and the background accepts only its own.
  let outcome
  for (const displayedVersion of [2, 1]) {
    outcome = (await send("ui.change", { change: { kind: "first-run-agree", displayedVersion, selected, syncOn: false, attempt: 1 } }))?.result?.outcome
    if (outcome?.kind === "agreed") break
  }
  if (outcome?.kind !== "agreed") throw Error("Agreement failed: " + JSON.stringify(outcome))
  for (let i = 0; i < 100; i++) {
    if ((await api.scripting.getRegisteredContentScripts()).length === 4) return
    await new Promise(resolve => setTimeout(resolve, 30))
  }
  throw Error("Registration failed")
}

/** Finds a button by its words or a link by its address, waits until it can be used and presses it. */
async function press({ button, href }) {
  for (let i = 0; i < 160; i++) {
    const found = href ? document.querySelector(`a[href="${href}"]`) : [...document.querySelectorAll("button:enabled")].find(node => node.textContent.trim().startsWith(button))
    if (found?.getClientRects().length && found.getAttribute("aria-disabled") !== "true") return found.click()
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  throw Error("Missing " + (button ?? href))
}

/** Waits until Check now can be pressed again, so its reads have ended. */
async function settle() {
  for (let i = 0; i < 400; i++) {
    await new Promise(resolve => setTimeout(resolve, 50))
    if ([...document.querySelectorAll("button:enabled")].some(node => node.textContent.trim() === "Check now" && node.getAttribute("aria-disabled") !== "true"))
      return { refused: [...document.querySelectorAll('[role="status"]')].some(node => node.textContent.includes("Couldn't run the check")) }
  }
  throw Error("Check now never became available")
}

/**
 * Puts the newest page at this address in front of the others, in one window. Playwright gives each Firefox page its own window,
 * where both are in front, and Check now can then pick either.
 */
async function bringNewestForward(url) {
  const api = globalThis.browser ?? chrome
  const times = async () => (await api.tabs.query({ url })).map(({ id, windowId, active, lastAccessed }) => ({ id, windowId, active, lastAccessed }))
  const before = await times()
  const [first] = before
  const newest = before.at(-1)
  if (newest.windowId !== first.windowId) await api.tabs.move(newest.id, { windowId: first.windowId, index: -1 })
  await api.tabs.update(newest.id, { active: true })
  return { before, after: await times() }
}

/** Reads the clipboard and the shown report. A browser that refuses the read answers no clipboard. */
async function readCopy() {
  const clipboard = await navigator.clipboard.readText().catch(() => null)
  const shown = document.querySelector("[data-report]").textContent
  return { clipboard, shown, lines: [...document.querySelectorAll('[role="status"] p')].map(node => node.textContent.trim()) }
}

async function chromiumExtension(context, page) {
  // Chromium refuses a grant for one extension origin.
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  return {
    call: (fn, ...args) => page.evaluate(`(${fn.toString()})(...${JSON.stringify(args)})`),
    open: file => page.goto(new URL(file, page.url()).href),
    addresses: async () => context.pages().map(tab => tab.url()),
    close: async () => {}
  }
}

async function firefoxExtension(profile, path) {
  const { ws_port: port } = JSON.parse(await readFile(join(profile, "WebDriverBiDiServer.json"), "utf8"))
  const socket = new WebSocket("ws://127.0.0.1:" + port + "/session")
  let id = 0
  async function command(method, params) {
    socket.send(JSON.stringify({ id: ++id, method, params }))
    const [event] = await once(socket, "message", { signal: AbortSignal.timeout(20000) })
    const reply = JSON.parse(event.data)
    assert.equal(reply.id, id)
    assert.equal(reply.type, "success", method + ": " + reply.message)
    return reply.result
  }
  await once(socket, "open", { signal: AbortSignal.timeout(10000) })
  await command("session.new", { capabilities: {} })
  await command("webExtension.install", { extensionData: { type: "path", path } })
  async function tab(file) {
    for (let i = 0; i < 80; i++) {
      const { contexts } = await command("browsingContext.getTree", {})
      const found = contexts.find(entry => entry.url.startsWith("moz-extension:") && entry.url.endsWith("/" + file))
      if (found) return found.context
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    throw Error("Missing Firefox tab " + file)
  }
  const context = await tab("onboarding.html")
  const evaluate = async expression => {
    // Clicks and the clipboard need the activation a person's click would bring.
    const reply = await command("script.evaluate", { expression, target: { context }, awaitPromise: true, userActivation: true })
    assert.equal(reply.type, "success", reply.exceptionDetails?.text)
    return reply.result.value === undefined ? undefined : JSON.parse(reply.result.value)
  }
  return {
    call: (fn, ...args) => evaluate(`(${fn.toString()})(...${JSON.stringify(args)}).then(value => JSON.stringify(value))`),
    open: async file => {
      await evaluate(`location.assign(${JSON.stringify("/" + file)})`)
      await tab(file)
    },
    addresses: async () => (await command("browsingContext.getTree", {})).contexts.map(tab => tab.url),
    close: async () => socket.close()
  }
}

/** Clicks Check now until it can answer, and Copy. Saves the copied report and reads it back through bun run diagnose. */
async function diagnose(extension, name, log) {
  // Check now refuses while a tab can't confirm its reports, and asks for another try.
  let refused = true
  for (let i = 0; i < 3; i++) {
    await extension.call(press, { button: "Check now" })
    refused = (await extension.call(settle)).refused
    if (!refused) break
    log(name, "Check now refused and asked for another try")
    await new Promise(resolve => setTimeout(resolve, 1500))
  }
  assert.equal(refused, false, name + ": Check now ran")
  await extension.call(press, { button: "Cop" })
  // Each read is a call of its own, because Firefox lets an activation expire after a few seconds.
  let copy
  for (let i = 0; i < 30; i++) {
    copy = await extension.call(readCopy)
    if (copy.clipboard === copy.shown) break
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  const { clipboard, shown, lines } = copy
  assert.equal(clipboard, shown, name + ": Copy matches the shown report")
  const file = join(reports, name + ".txt")
  await writeFile(file, clipboard + "\n")
  const result = spawnSync("bun", ["run", "--silent", "diagnose"], { input: clipboard, encoding: "utf8" })
  assert.equal(result.status, 0, name + ": " + result.stderr)
  await writeFile(join(reports, name + ".summary.txt"), result.stdout)
  assert.doesNotMatch(clipboard, privateText, name + ": the report is free of page data")
  assert.doesNotMatch(result.stdout, privateText, name + ": the summary is free of page data")
  log(`--- ${name}\n${clipboard}\n--- ${name}: Diagnostics\n${lines.join("\n")}\n--- ${name}: bun run diagnose\n${result.stdout.trimEnd()}`)
  const checks = Object.fromEntries([...clipboard.matchAll(/^ {2}(YouTube(?: Music)?): (.+)$/gm)].map(([, where, reads]) => [where, reads.split(", ")]))
  const signals = clipboard.split("Breakage signals:\n")[1].split("\n")
  const status = clipboard.split("Status:\n")[1].split("\nCheck now:")[0].split("\n")
  return { checks, signals, status, lines, summary: result.stdout }
}

async function openSite(context, name, query = "", video = sites[name].video) {
  const page = await context.newPage()
  const url = "https://" + name + ".youtube.com/watch?v=" + video + query
  await page.route("**/*", route => (route.request().url() === url ? route.fulfill({ contentType: "text/html", body: site + "<script>" + items + "</script>" }) : route.abort()))
  await page.goto(url)
  if (!query)
    await page
      .locator(name === "www" ? "pp-watch-button" : "pp-music-actions[data-kind=bar]")
      .locator("button")
      .first()
      .waitFor()
  await page.waitForTimeout(1000)
  return page
}

const toast = page => page.locator("pp-toast-layer")
const row = page => page.locator("pp-picker").getByRole("checkbox", { name: "Fixture list" })

/** An unreadable item runs nothing. The next readable one works in the same document. */
async function pointAtItems(page, name) {
  for (const id of ["damaged", "conflicting"]) {
    await page.locator("#" + id).hover()
    await page.waitForTimeout(400)
    if (name === "music") assert.equal(await page.locator(`#${id} pp-music-actions button`).count(), 0, id + " offers no queue buttons")
    await page.keyboard.press("Alt+p")
    await toast(page).getByText("Couldn't tell which").waitFor()
    assert.equal(await page.locator("pp-picker").count(), 0, id + " opens no picker")
  }
  assert.deepEqual(await page.evaluate(() => [window.fixture.saved, window.fixture.queued, window.fixture.counts.writes, window.fixture.counts.playback]), [[], [], 0, 0])
}
async function useReadable(page, name) {
  const item = itemOn(sites[name].video)
  await page.locator("#readable").hover()
  const expected = { saved: [savedTo(item)], queued: [] }
  if (name === "music") {
    const buttons = page.locator("#readable pp-music-actions").locator("button")
    await buttons.first().waitFor()
    assert.deepEqual(await buttons.evaluateAll(nodes => nodes.map(node => node.getAttribute("aria-label"))), ["Play next: Fixture episode", "Add to queue: Fixture episode"])
    await buttons.first().click()
    await page.waitForFunction(() => window.fixture.queued.length === 1)
    await buttons.last().click()
    await page.waitForFunction(() => window.fixture.queued.length === 2)
    await page.locator("#readable a").first().hover()
    await page.keyboard.press("Alt+n")
    await page.waitForFunction(() => window.fixture.queued.length === 3)
    expected.queued = [
      [item, "next"],
      [item, "end"],
      [item, "next"]
    ]
  }
  await page.keyboard.press("Alt+p")
  await row(page).click()
  await page.waitForFunction(() => window.fixture.saved.length > 0)
  await page.waitForTimeout(500)
  assert.deepEqual(await page.evaluate(() => ({ saved: window.fixture.saved, queued: window.fixture.queued })), expected)
  assert.equal(await page.evaluate(() => window.fixture.counts.playback), 0)
  await page.keyboard.press("Escape")
}

async function checkReports(context, extension, engine, name, log) {
  const { name: title, itemJob, brokenJob, reads } = sites[name]
  const otherTitle = name === "www" ? "YouTube Music" : "YouTube"
  const report = stage => diagnose(extension, [engine, name, stage].join("-"), log)
  const passed = reads.map(job => job + " ok")
  // A save can also leave a note that it used its second route, which is no failure.
  const misses = ({ signals }) => signals.filter(line => line.includes("unrecognised"))
  const failures = ({ signals }) => signals.filter(line => line.includes(`job=${brokenJob} `))
  const page = await openSite(context, name)
  await pointAtItems(page, name)
  await extension.open("options.html#diagnostics")

  const untested = await report("untested-item")
  assert.deepEqual(untested.checks[title], [...passed, itemJob + " skipped item"])
  assert.ok(untested.checks[otherTitle].every(read => read.endsWith(" skipped tab")))
  assert.ok(untested.lines.includes(`3 of 3 checks passed on ${title}.`))
  assert.ok(untested.lines.some(line => line.startsWith("Skipped ") && line.endsWith("These checks need a specific item.")))
  assert.ok(untested.signals.every(line => line.includes("unrecognised") && !line.includes(" cleared")))
  assert.ok(
    untested.status.filter(line => line.includes(` on ${title}:`)).every(line => line.endsWith(": Working")),
    "a missed item leaves each feature working"
  )
  assert.match(untested.summary, new RegExp(`${itemJob}: skipped \\(needs an item\\) \\| session: `))
  for (const job of reads) assert.match(untested.summary, new RegExp(`^ {2}${job}: check ok$`, "m"))

  await page.bringToFront()
  await useReadable(page, name)
  // The page reports a recovery with its next batch of signals.
  let recovered
  for (let i = 0; i < 4; i++) {
    recovered = await report("recovered-item")
    if (misses(recovered).every(line => line.includes(" cleared"))) break
    await page.waitForTimeout(1000)
  }
  assert.deepEqual(recovered.checks[title], passed)
  assert.equal(misses(recovered).length, 2)
  assert.ok(
    misses(recovered).every(line => line.includes(" cleared")),
    "a readable item clears both misses"
  )

  await page.evaluate(() => {
    window.fixture.breakReads = true
  })
  const failed = await report("failed-read")
  assert.deepEqual(
    failed.checks[title],
    reads.map(job => job + (job === brokenJob ? " failed" : " ok"))
  )
  assert.ok(failed.lines.includes(`2 of 3 checks passed on ${title}.`))
  assert.ok(failures(failed).some(line => !line.includes(" cleared")))
  const second = await openSite(context, name)
  log("Tabs", await extension.call(bringNewestForward, `https://${name}.youtube.com/*`))
  const elsewhere = await report("other-tab")
  assert.ok(elsewhere.checks[title].includes(brokenJob + " ok other-tab"))
  assert.ok(elsewhere.lines.some(line => line.endsWith("passed in another tab. The affected tab wasn't checked.")))
  assert.match(elsewhere.summary, new RegExp(`${brokenJob}: check ok in another tab \\| session: `))
  await second.close()
  await page.evaluate(() => {
    window.fixture.breakReads = false
  })
  await page.bringToFront()
  const repaired = await report("repaired-read")
  assert.deepEqual(repaired.checks[title], passed)
  assert.ok(failures(repaired).every(line => line.includes(" cleared")))
  await page.close()

  const signedOut = await openSite(context, name, "&signedout")
  const anonymous = await report("signed-out")
  assert.deepEqual(anonymous.checks[title], name === "www" ? ["account ok", "accountLabel skipped account", "playlists skipped account"] : passed)
  if (name === "www") assert.ok(anonymous.lines.some(line => line.startsWith("Sign in to check ")))
  await signedOut.close()
}

/** The words a Perchling element shows. Its own text sits in a shadow root. */
const words = host =>
  host.evaluateAll(nodes =>
    nodes.map(node =>
      [...node.shadowRoot.querySelectorAll("*")].flatMap(element =>
        element.localName === "style" ? [] : [...element.childNodes].filter(child => child.nodeType === 3 && child.data.trim()).map(child => child.data.trim())
      )
    )
  )

/**
 * Each Shift shortcut starts with no playlist, so its first press offers Choose. A later press must use what the choice left behind.
 * Every scenario has its own document and video, because Perchling remembers what it saved.
 */
async function checkPicker(context, extension, engine, name, log) {
  let failures = 0
  async function scenario(label, video, check) {
    const page = await openSite(context, name, "", video)
    const picker = page.locator("pp-picker")
    const pin = title => picker.getByRole("button", { name: `Use ${title} for one-click save` })
    const pinned = title => picker.getByRole("button", { name: `One-click save goes to ${title}` })
    const saved = () => page.evaluate(() => window.fixture.saved)
    const set = flags => page.evaluate(flags => Object.assign(window.fixture, flags), flags)
    const closed = () => picker.waitFor({ state: "detached" })
    // A press before the page's shortcuts have started does nothing.
    async function pressUntil(key, shown) {
      for (let i = 0; i < 4 && !(await shown.count()); i++) {
        await page.keyboard.press(key)
        await shown.waitFor({ state: "attached", timeout: 2000 }).catch(() => {})
      }
      await shown.waitFor({ state: "attached" })
    }
    const openPicker = () => pressUntil("Alt+p", picker)
    async function offer(key) {
      await page.mouse.move(5, 5)
      const choose = toast(page).getByRole("button", { name: "Choose" })
      await pressUntil(key, choose)
      return choose
    }
    async function choose(key) {
      await (await offer(key)).click()
      await row(page).waitFor()
    }
    async function savedOnce(expected, reason) {
      await page.waitForFunction(() => window.fixture.saved.length > 0)
      await closed()
      await page.waitForTimeout(600)
      assert.deepEqual(await saved(), [savedTo(expected)], reason)
      assert.equal(await picker.count(), 0, reason + " without a picker")
    }
    async function nextPress(key) {
      await set({ contained: [], saved: [] })
      await page.locator("#readable a").first().hover()
      await page.keyboard.press(key)
      await page.waitForTimeout(1500)
      assert.equal(await picker.count(), 0, "the next press opens no picker")
      return page.evaluate(() => window.fixture.saved)
    }
    try {
      await check({ page, picker, pin, pinned, saved, set, closed, offer, choose, savedOnce, nextPress, openPicker })
      log("PASS", engine, name, label)
    } catch (error) {
      log("FAIL", engine, name, label, error, "\nThe page showed", await words(page.locator("pp-picker, pp-toast-layer, pp-watch-menu")), await page.evaluate(() => window.fixture))
      failures++
    }
    await page.close()
  }
  const [pinOnly, pinThenPick, checkedRow] = Object.values(shortcuts)

  await scenario("pin only", "synthetic11", async ({ page, pin, pinned, saved, closed, offer, choose, savedOnce }) => {
    await choose(pinOnly)
    await pin("Fixture list").click()
    await pinned("Fixture list").waitFor()
    assert.deepEqual(await saved(), [], "a pin alone saves nothing")
    await page.keyboard.press("Escape")
    await closed()
    // The tab learns of the pin through its next view.
    await page.waitForTimeout(1500)
    // Neither label names the playlist until its title has loaded.
    if (name === "music") {
      const bar = page.locator("pp-music-actions[data-kind=bar]")
      await bar.getByRole("button", { name: /^Save to (Fixture list|playlist)(:|$)/ }).click()
    } else {
      await page.locator("pp-watch-button button").click()
      const menu = page.locator("pp-watch-menu")
      await menu.getByRole("menuitem", { name: /^Save to(…| Fixture list)$/ }).click()
    }
    await savedOnce("synthetic11", "one-click Save uses the pinned playlist")
    await page.keyboard.press("Escape")
    // The pin set one-click Save alone. This shortcut still has no playlist.
    await offer(pinOnly)
  })

  await scenario("pin then pick, then the next press", "synthetic12", async ({ page, pin, pinned, choose, savedOnce, nextPress }) => {
    await choose(pinThenPick)
    // The first scenario left the pin on Fixture list.
    if (await pinned("Fixture list").count()) {
      await pin("Fixture spare").click()
      await pinned("Fixture spare").waitFor()
    }
    await pin("Fixture list").click()
    await pinned("Fixture list").waitFor()
    await row(page).click()
    await savedOnce("synthetic12", "pin then pick saves")
    log(name, "said", await words(toast(page)))
    await toast(page).getByRole("button", { name: "Undo" }).waitFor()
    assert.deepEqual(await nextPress(pinThenPick), [savedTo(itemOn("synthetic12"))])
  })

  await scenario("checked row, then the next press", "synthetic13", async ({ page, picker, saved, set, closed, choose, nextPress }) => {
    await set({ contained: ["PL_synthetic"] })
    await choose(checkedRow)
    await picker.locator('[data-picker-row][aria-checked="true"]').first().waitFor()
    await row(page).click()
    await closed()
    await page.waitForTimeout(600)
    assert.deepEqual(await saved(), [], "a checked row changes only the destination")
    assert.equal(await toast(page).getByRole("button", { name: "Undo" }).count(), 0)
    log(name, "said", await words(toast(page)))
    assert.deepEqual(await nextPress(checkedRow), [savedTo(itemOn("synthetic13"))])
  })

  await scenario("lost add reply, then reopen", "synthetic14", async ({ page, picker, saved, set, closed, openPicker }) => {
    await set({ loseReply: true })
    await openPicker()
    await row(page).click()
    await picker.getByText("In Fixture list").waitFor()
    log(name, "said", await words(picker))
    assert.equal(await row(page).getAttribute("aria-checked"), "true", "the recheck finds the saved video")
    assert.equal(await picker.getByRole("button", { name: "Undo" }).count(), 0, "an unconfirmed add offers no Undo")
    assert.deepEqual(await saved(), [savedTo("synthetic14")], "a lost reply sends no second add")
    await page.keyboard.press("Escape")
    await closed()
    await openPicker()
    await row(page).waitFor()
    await page.waitForTimeout(1000)
    log(name, "reopened and said", await words(picker))
    assert.equal(await row(page).getAttribute("aria-checked"), "true")
    assert.equal(await picker.getByRole("button", { name: "Try again" }).count(), 0, "a reopened picker keeps no error")
  })

  // Music has one route for a save, so a single lost reply must not count as that route's end.
  if (name === "music")
    await scenario("lost add reply changes no status", "synthetic16", async ({ page, picker, set, openPicker }) => {
      await set({ loseReply: true })
      await openPicker()
      await row(page).click()
      await picker.getByText("In Fixture list").waitFor()
      // The page sends its signals at most every 5 seconds.
      await page.waitForTimeout(6000)
      await extension.open("options.html#diagnostics")
      const { status } = await diagnose(extension, [engine, name, "lost-reply"].join("-"), log)
      const affected = status.filter(line => line.includes(` on ${sites[name].name}:`))
      assert.ok(affected.length > 0 && affected.every(line => line.endsWith(": Working")), affected.join("\n"))
    })

  // On Music, no YouTube tab is open to ask for the missing marks.
  await scenario("no check marks", "synthetic15", async ({ page, picker, saved, set, openPicker }) => {
    await set({ unmarked: true })
    await openPicker()
    await row(page).waitFor()
    await page.waitForTimeout(2000)
    await row(page).click()
    await page.waitForTimeout(1500)
    const said = await words(picker)
    log(name, "said", said)
    assert.deepEqual(await saved(), [], "a row that couldn't be checked saves nothing")
    assert.ok(said[0].includes(name === "music" ? "To see where this song already is, open YouTube in another tab." : "Couldn't check where this video already is"))
    await extension.open("options.html#diagnostics")
    const { status } = await diagnose(extension, [engine, name, "without-check-marks"].join("-"), log)
    const affected = status.filter(line => line.includes(` on ${sites[name].name}:`))
    const expected = name === "music" ? "Working" : "Partly working (can't show where a video is already saved)"
    assert.ok(affected.length > 0 && affected.every(line => line.endsWith(": " + expected)), affected.join("\n"))
  })
  assert.equal(failures, 0, "picker scenarios failed")
}

async function checkPolicy(extension, log) {
  await extension.call(press, { button: "Continue" })
  await extension.call(press, { href: policy })
  let addresses
  for (let i = 0; i < 100; i++) {
    addresses = await extension.addresses()
    if (addresses.includes(policy)) return log("PASS the packaged privacy link opens", policy)
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  throw Error("No tab at the policy address: " + addresses.map(address => address.split("/")[0]).join(" "))
}

async function run(engine, name, log) {
  // Chromium needs room for its socket filename under the profile path.
  const temp = await mkdtemp(join(process.platform === "linux" ? "/tmp" : tmpdir(), "diagnostics-"))
  let context, extension
  try {
    const path = join(temp, "extension")
    const profile = join(temp, "profile")
    await cp(resolve(".output/" + (engine === firefox ? "firefox" : "chrome") + "-mv3"), path, { recursive: true })
    const file = join(path, "manifest.json")
    const manifest = JSON.parse(await readFile(file))
    // Pregrant only the declared Music origin. Headless browsers cannot accept the optional permission prompt.
    assert.deepEqual(manifest.optional_host_permissions, ["https://music.youtube.com/*"])
    manifest.host_permissions.push(...manifest.optional_host_permissions)
    delete manifest.optional_host_permissions
    await writeFile(file, JSON.stringify(manifest))
    const route = route => (route.request().url() === policy ? route.fulfill({ contentType: "text/html", body: "policy" }) : route.abort())
    if (engine === firefox) {
      context = await firefox.launchPersistentContext(profile, {
        headless: true,
        args: ["--remote-debugging-port=0"],
        env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: "1" },
        firefoxUserPrefs: { "network.dns.localDomains": "www.youtube.com,music.youtube.com,alioun.github.io", "dom.events.testing.asyncClipboard": true }
      })
      await context.route(/^https?:/, route)
      extension = await firefoxExtension(profile, path)
    } else {
      context = await chromium.launchPersistentContext(profile, {
        channel: "chromium",
        env: { ...process.env, TMPDIR: temp },
        headless: true,
        args: ["--disable-extensions-except=" + path, "--load-extension=" + path, "--host-resolver-rules=MAP * ~NOTFOUND"]
      })
      await context.route(/^https?:/, route)
      const page = context.pages().find(p => p.url().endsWith("/onboarding.html")) ?? (await context.waitForEvent("page", { timeout: 8000 }))
      await page.waitForURL("**/onboarding.html", { timeout: 5000 })
      extension = await chromiumExtension(context, page)
    }
    context.setDefaultTimeout(8000)
    log("\n=====", engine.name(), context.browser()?.version(), manifest.version, name)
    for (const [stage, check] of [
      ["policy", () => checkPolicy(extension, log)],
      ["setup", () => extension.call(configure, Object.keys(shortcuts))],
      ["reports", () => checkReports(context, extension, engine.name(), name, log)],
      ["picker", () => checkPicker(context, extension, engine.name(), name, log)]
    ]) {
      if (onlyStage && stage !== "setup" && stage !== onlyStage) continue
      try {
        await check()
        log("PASS", engine.name(), name, stage)
      } catch (error) {
        log("FAIL", engine.name(), name, stage, error)
        process.exitCode = 1
        if (stage === "setup") return
      }
    }
  } finally {
    await extension?.close()
    await context?.close()
    await rm(temp, { recursive: true, force: true })
  }
}

// Each run has its own browser and profile. Its output stays together because it prints at the end.
async function report(engine, name) {
  const lines = []
  const log = (...parts) => lines.push(parts.map(part => (typeof part === "string" ? part : inspect(part))).join(" "))
  try {
    await run(engine, name, log)
  } catch (error) {
    log("FAIL", engine.name(), name, error)
    process.exitCode = 1
  }
  console.log(lines.join("\n"))
}

await mkdir(reports, { recursive: true })
const runs = [chromium, firefox].flatMap(engine => Object.keys(sites).map(name => ({ engine, name }))).filter(({ engine, name }) => !only || only === engine.name() + "-" + name)
assert.ok(runs.length > 0, "Unknown run " + only)
assert.ok(!onlyStage || ["policy", "reports", "picker"].includes(onlyStage), "Unknown stage " + onlyStage)
await Promise.all(runs.map(({ engine, name }) => report(engine, name)))
