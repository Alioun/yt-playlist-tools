import { once } from "node:events"
import assert from "node:assert/strict"
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"
import { chromium, firefox } from "playwright"
import { unexpectedMotion } from "../installed-accessibility/motion.mjs"

const html = await readFile(new URL("site.html", import.meta.url), "utf8")
const { values: options } = parseArgs({
  options: { accessibility: { type: "boolean" }, engine: { type: "string" }, mode: { type: "string" }, channel: { type: "string" } }
})
const accessibility = options.accessibility ?? false
// A channel names a stock browser that is already installed, such as chrome, msedge or moz-firefox.
const { channel } = options
const sites = {
  www: { host: "pp-watch-button", video: "synthetic01" },
  music: { host: "pp-music-actions[data-kind=bar]", video: "synthetic02" }
}

// Runs in the installed extension's onboarding tab. Only the disposable profile sees these settings.
async function configure(mode, blankFirst = false) {
  const api = globalThis.browser ?? chrome
  // The onboarding page can open while the store is still initializing a fresh profile.
  const build = api.runtime.getManifest().version + "-production"
  const ready = await api.runtime.sendMessage({ v: 1, build, id: crypto.randomUUID(), kind: "ui.heldAgree", payload: { action: "read" } })
  if (ready?.result?.kind !== "not-held") throw Error("Profile not ready")
  const picker = { code: "KeyP", char: "p", ctrl: false, alt: true, shift: false, meta: false }
  const data = {
    shortcuts: { preset: true, music: true, picker },
    musicKeys: { preset: true, keys: { picker } },
    musicActions: { preset: true, buttons: { bar: true, ...(mode === "accessibility" ? { next: true } : {}) } }
  }
  await api.storage.local.set({ "doc:settings": { v: 1, gen: "seed", by: "fixture", at: 1, data } })
  const selected = mode === "disabled" ? ["queue-button"] : ["watch-button", ...(mode === "accessibility" ? ["queue-button"] : []), "shortcuts", "music-actions", "music-keys"]
  const change = { kind: "first-run-agree", displayedVersion: 1, selected, syncOn: false, attempt: 1 }
  const answer = await api.runtime.sendMessage({ v: 1, build, id: crypto.randomUUID(), kind: "ui.change", payload: { change } })
  if (answer?.result?.outcome?.kind !== "agreed") throw Error("Agreement failed")
  const expected = mode === "disabled" || mode === "www" ? 2 : 4
  let scripts = await api.scripting.getRegisteredContentScripts()
  for (let i = 0; i < 100 && scripts.length !== expected; i++) {
    await new Promise(resolve => setTimeout(resolve, 30))
    scripts = await api.scripting.getRegisteredContentScripts()
  }
  if (scripts.length !== expected) throw Error("Registration failed")
  if (mode === "missing") {
    const changes = ["pp-www", "pp-music"].map(id => {
      const { js } = scripts.find(script => script.id === id)
      const keep = js.filter(file => !file.includes("feature-"))
      if (keep.length < 2 || keep.length === js.length) throw Error("Missing file setup failed")
      return { id, js: keep }
    })
    await api.scripting.updateContentScripts(changes)
  }
  // An ordinary tab exposes just the message counts. Firefox excludes extension pages from automation.
  let starts = 0,
    recoveries = 0,
    loads = 0
  const status = () => ({ url: "https://setup.invalid/ready#" + [starts, recoveries, loads].join(",") })
  const marker = await api.tabs.create(blankFirst ? {} : status())
  if (blankFirst) {
    await new Promise(resolve => setTimeout(resolve, 500))
    await api.tabs.update(marker.id, status())
  }
  api.runtime.onMessage.addListener(message => {
    if (message.kind === "tab.hello") {
      if (message.payload.recovery) recoveries++
      else starts++
    } else if (message.kind === "tab.need" && message.payload.features) loads++
    else return
    void api.tabs.update(marker.id, status())
  })
}

// A separate script in the extension's isolated world observes the binding without issuing a command.
function observeKey() {
  document.addEventListener("fixture:sample", () => {
    const core = globalThis.__pp?.core
    const view = core?.link.view
    if (!view || core.disposed || !core.link.confirmed || core.page.state.kind !== "ready") return
    const picker = view.features.find(feature => feature.id === (view.site === "music" ? "music-keys" : "shortcuts"))?.options
    const binding = view.site === "music" ? picker?.keys.picker : picker?.picker
    if (binding?.code === "KeyP" && binding.alt && !core.keys.missing(view)) document.dispatchEvent(new Event("fixture:key-bound"))
  })
}

async function exercise(page, site, stage, cycle, { lostReply = false } = {}) {
  let observation
  try {
    if (lostReply) {
      await page.waitForFunction(() => window.fixture.hellos.length === 1)
      await page.keyboard.press("Alt+p")
    }
    await page.waitForFunction(host => window.fixture.sample(host), sites[site].host)
    await checkInputs(page, site, stage, cycle, lostReply)
  } finally {
    observation = await page.evaluate(() => {
      const { timing, counts, hellos } = window.fixture
      return { timing, counts, helloMs: hellos.map(time => time - timing.startMs) }
    })
    const report = { ...observation, helloMs: observation.helloMs.filter(ms => ms >= 0) }
    console.log(
      site,
      stage,
      JSON.stringify(report, (_, value) => (typeof value === "number" ? Math.ceil(value) : value))
    )
  }
  for (const input of ["button", "key"]) {
    const { readyMs, inputMs, playlistMs } = observation.timing[input]
    assert.ok(readyMs <= inputMs && inputMs <= playlistMs)
    if (playlistMs > 5000) {
      console.error("Missed deadline", site, stage, input, playlistMs, "ms")
      process.exitCode = 1
    }
  }
  if (lostReply) {
    const [first, second] = observation.helloMs
    assert.ok(first <= observation.timing.earlyKeyMs && observation.timing.earlyKeyMs < second)
  }
  return observation.helloMs
}

async function checkInputs(page, site, stage, cycle, select) {
  const button = page.locator(sites[site].host).locator("button")
  const picker = page.locator("pp-picker")
  const row = picker.getByText("Fixture list", { exact: true })
  const counts = () => page.evaluate(() => window.fixture.counts)
  const expected = { menus: site === "www" ? cycle : 0, pickers: cycle * 2, writes: 0, adds: 0, wrongItem: 0, playback: 0, membership: cycle * 2 }
  assert.deepEqual(await counts(), expected, "recovery left the document unchanged")
  for (const input of ["button", "key"]) {
    if (input === "button") {
      await button.click()
      if (site === "www") {
        await page
          .locator("pp-watch-menu")
          .getByRole("menuitem", { name: /^Save to…/ })
          .click()
        expected.menus++
      }
    } else {
      await page.mouse.move(5, 5)
      await page.keyboard.press("Alt+p")
    }
    try {
      await page.waitForFunction(input => window.fixture.timing[input].playlistMs !== undefined, input)
    } catch (error) {
      const state = await page.evaluate(() => {
        const picker = document.querySelector("pp-picker")?.shadowRoot
        const row = picker?.querySelector('button[data-picker-row="PL_synthetic"]')
        return {
          visible: !document.hidden,
          picker: !!picker,
          rows: picker?.querySelectorAll("button[data-picker-row]").length ?? 0,
          target: !!row,
          layout: !!row?.getClientRects().length,
          requests: window.fixture.requests
        }
      })
      console.error("Playlist timeout", site, stage, input, JSON.stringify(state))
      throw error
    }
    await row.waitFor()
    if (select && input === "key") {
      await row.click()
      await page.waitForFunction(() => window.fixture.counts.writes || window.fixture.counts.wrongItem)
      await page.waitForTimeout(300)
      expected.membership++
      expected.adds++
      expected.writes++
    }
    await page.keyboard.press("Escape")
    await picker.waitFor({ state: "detached" })
    expected.pickers++
    expected.membership++
    assert.deepEqual(await counts(), expected, stage + " " + input)
  }
}

function messages(marker) {
  const [starts, recoveries, loads] = new URL(marker.url()).hash.slice(1).split(",").map(Number)
  return { starts, recoveries, loads }
}

async function check(context, site, marker, mode) {
  const initial = messages(marker)
  const page = await context.newPage()
  const url = "https://" + site + ".youtube.com/watch?v=" + sites[site].video
  let documents = 0
  await page.route("**/*", route => {
    const request = route.request()
    if (request.method() === "GET" && [url, url + "&stall=1", url + "&stall=2", url + "&signedout"].includes(request.url()) && request.isNavigationRequest()) {
      documents++
      return route.fulfill({ contentType: "text/html", body: html })
    }
    return route.abort()
  })
  try {
    if (accessibility) {
      await page.emulateMedia({ reducedMotion: "reduce" })
      await page.addInitScript(`(${observeMotion.toString()})(${unexpectedMotion.toString()})`)
    }
    await page.goto(url)
    if (accessibility) return await checkControls(page, site, sites[site].host)
    if (mode === "disabled" || (mode === "www" && site === "music")) {
      await page.waitForTimeout(1000)
      await page.evaluate(() => window.dispatchEvent(new Event("focus")))
      await page.keyboard.press("Alt+p")
      await page.waitForTimeout(1200)
      assert.equal(await page.locator(sites[site].host).count(), 0)
      if (site === "music") assert.deepEqual(await page.evaluate(() => window.fixture.hellos), [])
      assert.equal(await page.evaluate(() => Object.values(window.fixture.counts).reduce((a, b) => a + b)), 0)
      console.log(site, mode === "disabled" ? "disabled" : "no Music access", "no controls")
      return
    }
    if (mode === "missing") {
      await exercise(page, site, "missing feature scripts", 0)
      assert.deepEqual(messages(marker), { starts: initial.starts + 1, recoveries: 0, loads: initial.loads + 1 })
      assert.equal(documents, 1)
      return
    }
    await exercise(page, site, "baseline", 0)
    assert.deepEqual(messages(marker), { starts: 1, recoveries: 0, loads: 0 })
    const other = await context.newPage()
    // Headless Chromium can keep both tabs visible. Also send focus so every cycle reaches the return listener.
    for (let i = 0; i < 10; i++) {
      await other.bringToFront()
      if (i === 9) await page.evaluate(() => window.fixture.start())
      await page.bringToFront()
      await page.evaluate(() => window.dispatchEvent(new Event("focus")))
    }
    await exercise(page, site, "ten returns", 1)
    await other.bringToFront()
    await page.evaluate(() => {
      window.fixture.replace()
      window.fixture.start()
    })
    await page.bringToFront()
    await page.evaluate(() => window.dispatchEvent(new Event("focus")))
    await exercise(page, site, "row replacement", 2)
    assert.deepEqual(messages(marker), { starts: 1, recoveries: 0, loads: 0 })
    await other.close()
    if (context.browser().browserType() === chromium) {
      const worker = context.serviceWorkers()[0]
      const before = await worker.evaluate(() => performance.timeOrigin)
      const session = await context.newCDPSession(page)
      await session.send("ServiceWorker.enable")
      await session.send("ServiceWorker.stopAllWorkers")
      await session.detach()
      await page.waitForTimeout(300)
      await page.evaluate(() => window.fixture.start())
      await exercise(page, site, "worker restart", 3)
      assert.notEqual(before, await context.serviceWorkers()[0].evaluate(() => performance.timeOrigin))
    }
    assert.equal(documents, 1, "recovery must preserve the document")
    await page.goto(url + "&stall=1")
    const hellos = await exercise(page, site, "first reply withheld", 0, { lostReply: true })
    assert.deepEqual(messages(marker), { starts: 1, recoveries: 1, loads: 0 })
    console.log("reply delay", Math.round(hellos[1] - hellos[0]))
    assert.equal(hellos.length, 2)
    assert.ok(hellos[1] - hellos[0] >= 2900 && hellos[1] <= 5000)
    await page.goto(url + "&stall=2")
    await page.waitForFunction(() => window.fixture.hellos.length === 2)
    // The second two-second probe and another retry delay must both expire without a third attempt.
    await page.waitForTimeout(3300)
    assert.equal(await page.evaluate(() => window.fixture.hellos.length), 2)
    assert.equal(await page.locator(sites[site].host).count(), 0)
    await page.evaluate(() => {
      window.fixture.start()
      window.dispatchEvent(new Event("focus"))
    })
    await exercise(page, site, "fresh return after two lost replies", 0)
    assert.deepEqual(messages(marker), { starts: 1, recoveries: 2, loads: 0 })
    const before = await page.evaluate(() => {
      window.ytcfg.get = key => ({ LOGGED_IN: true, DATASYNC_ID: "another-fixture" })[key]
      return { ...window.fixture.counts, requests: window.fixture.requests }
    })
    await page.keyboard.press("Alt+p")
    await page.locator(sites[site].host).waitFor({ state: "detached" })
    // A previous picker can still be refreshing its list when the shortcut asks for membership.
    await page.locator("pp-picker").waitFor({ state: "detached" })
    const blocked = await page.evaluate(() => ({ ...window.fixture.counts, requests: window.fixture.requests }))
    const rejected = await page.evaluate(() => window.fixture.blocked)
    assert.equal(rejected.length, 1)
    assert.ok(rejected[0] === "membership" || (site === "www" && rejected[0] === "playlists"))
    assert.ok(blocked.pickers === before.pickers || blocked.pickers === before.pickers + 1)
    assert.deepEqual(blocked, { ...before, pickers: blocked.pickers, membership: before.membership + Number(rejected[0] === "membership") })
    await page.evaluate(() => window.dispatchEvent(new Event("focus")))
    await page.keyboard.press("Alt+p")
    await page.waitForTimeout(1200)
    assert.equal(await page.locator(sites[site].host).count(), 0)
    assert.deepEqual(await page.evaluate(() => ({ ...window.fixture.counts, requests: window.fixture.requests })), blocked)
    assert.equal(await page.locator("pp-picker").count(), 0)
    assert.equal(documents, 3)
    assert.deepEqual(await page.evaluate(() => window.fixture.blocked), rejected)
    console.log(site, "account change disarmed controls on", rejected[0])
    if (context.browser().browserType() === chromium) {
      const setup = context.pages().find(p => p.url().endsWith("/onboarding.html"))
      await setup.evaluate(site => chrome.scripting.unregisterContentScripts({ ids: ["pp-" + site, "pp-" + site + "-page"] }), site)
      await page.goto(url)
      await page.reload()
      await page.waitForTimeout(400)
      assert.deepEqual(await page.evaluate(() => window.fixture.hellos), [])
      await page.evaluate(() => window.fixture.start())
      await setup.evaluate(() => chrome.action.openPopup())
      await exercise(page, site, "popup", 0)
      assert.equal(documents, 5)
      const repaired = await setup.evaluate(async site => (await chrome.scripting.getRegisteredContentScripts({ ids: ["pp-" + site, "pp-" + site + "-page"] })).length, site)
      assert.equal(repaired, 2)
    }
  } finally {
    await page.close()
  }
}
async function installFirefox(profile, path) {
  const { ws_port: port } = JSON.parse(await readFile(join(profile, "WebDriverBiDiServer.json"), "utf8"))
  const socket = new WebSocket("ws://127.0.0.1:" + port + "/session")
  const signal = AbortSignal.timeout(10000)
  try {
    await once(socket, "open", { signal })
    async function command(id, method, params) {
      socket.send(JSON.stringify({ id, method, params }))
      const [event] = await once(socket, "message", { signal })
      const reply = JSON.parse(event.data)
      assert.equal(reply.id, id)
      assert.equal(reply.type, "success", method)
    }
    await command(1, "session.new", { capabilities: {} })
    await command(2, "webExtension.install", { extensionData: { type: "path", path } })
  } finally {
    socket.close()
  }
}

// Firefox allows one BiDi session, and Playwright holds it for a stock channel. The public API has no install command.
async function installStockFirefox(context, path) {
  const browser = context._connection.toImpl(context)._browser
  await browser._browserSession.send("webExtension.install", { extensionData: { type: "path", path } })
}

async function run(engine, mode) {
  // Chromium needs room for its socket filename under the profile path.
  const temp = await mkdtemp(join(process.platform === "linux" ? "/tmp" : tmpdir(), "recovery-"))
  let context
  try {
    const path = join(temp, "extension")
    const profile = join(temp, "profile")
    await cp(resolve(".output/" + (engine === firefox ? "firefox" : "chrome") + "-mv3"), path, { recursive: true })
    const file = join(path, "manifest.json")
    const manifest = JSON.parse(await readFile(file))
    // Pregrant only the declared Music origin. Headless browsers cannot accept the optional permission prompt.
    if (mode !== "www") {
      assert.deepEqual(manifest.optional_host_permissions, ["https://music.youtube.com/*"])
      manifest.host_permissions.push(...manifest.optional_host_permissions)
      delete manifest.optional_host_permissions
    }
    if (!accessibility && mode !== "disabled") {
      manifest.content_scripts = [...(manifest.content_scripts ?? []), { matches: manifest.host_permissions, js: ["observe-key.js"] }]
      await writeFile(join(path, "observe-key.js"), `(${observeKey.toString()})()`)
    }
    await writeFile(file, JSON.stringify(manifest))
    const route = route => (route.request().url().startsWith("https://setup.invalid/") ? route.fulfill({ contentType: "text/html", body: "ready" }) : route.abort())
    if (engine === firefox) {
      await writeFile(join(path, "onboarding.html"), '<script defer src="fixture.js"></script>')
      await writeFile(
        join(path, "fixture.js"),
        `(${configure.toString()})(${JSON.stringify(mode)}, ${Boolean(channel)}).catch(error => {
        const step = {"Profile not ready": "profile", "Agreement failed": "agreement", "Registration failed": "registration", "Missing file setup failed": "files"}[error.message]
        return browser.tabs.create({url: "https://setup.invalid/" + (step || "failed")})
      })`
      )
      context = await firefox.launchPersistentContext(profile, {
        headless: true,
        ...(channel ? { channel } : { args: ["--remote-debugging-port=0"] }),
        firefoxUserPrefs: { "network.dns.localDomains": "www.youtube.com,music.youtube.com,setup.invalid" }
      })
      await context.route("**/*", route)
      if (channel) await installStockFirefox(context, path)
      else await installFirefox(profile, path)
    } else {
      context = await chromium.launchPersistentContext(profile, {
        channel: channel ?? "chromium",
        env: { ...process.env, TMPDIR: temp },
        headless: true,
        // Stock Chrome ignores --load-extension, so stock browsers load the build over CDP.
        ...(channel ? { ignoreDefaultArgs: ["--disable-extensions"] } : {}),
        args: [...(channel ? ["--enable-unsafe-extension-debugging"] : ["--disable-extensions-except=" + path, "--load-extension=" + path]), "--host-resolver-rules=MAP * ~NOTFOUND"]
      })
      await context.route("**/*", route)
      if (channel) {
        const session = await context.browser().newBrowserCDPSession()
        await session.send("Extensions.loadUnpacked", { path })
        await session.detach()
      }
      const page = context.pages().find(p => p.url().endsWith("/onboarding.html")) ?? (await context.waitForEvent("page", { timeout: 8000 }))
      await page.waitForURL("**/onboarding.html", { timeout: 5000 })
      await page.evaluate(configure, mode)
    }
    console.log(engine.name(), context.browser()?.version(), manifest.version, mode)
    context.setDefaultTimeout(5000)
    const isMarker = p => p.url().startsWith("https://setup.invalid/")
    // Stock Firefox reports a new tab's first request before the tab, and Playwright then leaves it blocked. That tab starts blank.
    if (channel && engine === firefox) for (let i = 0; i < 80 && !context.pages().some(isMarker); i++) await new Promise(resolve => setTimeout(resolve, 100))
    const marker = context.pages().find(isMarker) ?? (await context.waitForEvent("page", { timeout: 8000 }))
    await marker.waitForURL(url => url.hostname === "setup.invalid")
    assert.equal(new URL(marker.url()).pathname, "/ready", "extension setup failed")
    assert.deepEqual(messages(marker), { starts: 0, recoveries: 0, loads: 0 })
    for (const site of mode === "music" ? [mode] : Object.keys(sites)) {
      try {
        await check(context, site, marker, mode)
      } catch (error) {
        reportFailure(engine, mode, site, error)
      }
    }
  } finally {
    await context?.close()
    await rm(temp, { recursive: true, force: true })
  }
}
function reportFailure(engine, mode, site, error) {
  const line = error.stack?.match(/check-browser\.mjs:(\d+)/)?.[1]
  console.error("FAIL", engine.name(), mode, site, error.name, "line", line)
  if (error.message === "extension setup failed" || error.expected === "/ready") console.error("Setup step", error.actual)
  process.exitCode = 1
}

function observeMotion(sample) {
  function frame() {
    window.motionProblem = sample()
    if (!window.motionProblem) requestAnimationFrame(frame)
  }
  frame()
}

async function checkControls(page, site, inline) {
  const url = page.url()
  await page.addScriptTag({ path: "node_modules/axe-core/axe.min.js" })
  async function audit(host, content) {
    await page.locator(host).locator(content).first().waitFor()
    const result = await page.locator(host).evaluate(async node => {
      const { passes, violations } = await window.axe.run(node)
      return { motion: window.motionProblem, passes: passes.length, violations: violations.map(rule => [rule.id, rule.nodes.map(n => [n.target, n.failureSummary])]) }
    })
    console.log(site, host, content, JSON.stringify(result))
    assert.ok(result.passes > 0)
    assert.equal(result.motion, null)
    if (result.violations.length) process.exitCode = 1
  }
  await audit(inline, "button")
  if (site === "www") {
    await page.evaluate(() => {
      const card = document.createElement("ytd-video-renderer")
      card.innerHTML = '<a id="thumbnail" style="display:block;width:320px;height:180px" href="/watch?v=synthetic03">Test video</a>'
      document.querySelector("ytd-app").append(card)
    })
    await page.locator("#thumbnail").hover()
    await audit("pp-overlay", "button")
  } else {
    await page.evaluate(() => {
      const card = document.createElement("ytmusic-two-row-item-renderer")
      card.innerHTML =
        '<ytmusic-item-thumbnail-overlay-renderer style="display:block;position:relative;width:200px;height:200px"></ytmusic-item-thumbnail-overlay-renderer><a class="title" href="/watch?v=synthetic03">Test track</a>'
      const videoId = "synthetic03"
      const queueAddEndpoint = { queueTarget: { videoId }, queueInsertPosition: "INSERT_AFTER_CURRENT_VIDEO" }
      card.data = {
        title: { runs: [{ text: "Test track" }] },
        musicVideoType: "MUSIC_VIDEO_TYPE_ATV",
        navigationEndpoint: { watchEndpoint: { videoId, index: 7 } },
        menu: { menuRenderer: { items: [{ menuServiceItemRenderer: { serviceEndpoint: { queueAddEndpoint } } }] } }
      }
      document.querySelector("ytmusic-app").append(card)
    })
    await page.locator("ytmusic-item-thumbnail-overlay-renderer").hover()
    const host = "pp-music-actions[data-kind=card]"
    await page.locator(host).locator("button").first().hover()
    await audit(host, "button")
  }
  await page.mouse.move(5, 5)
  await page.keyboard.press("Alt+p")
  const row = page.locator("pp-picker").getByText("Fixture list", { exact: true })
  await row.waitFor()
  await audit("pp-picker", "button")
  await page.goto(url + "&signedout")
  await page.addScriptTag({ path: "node_modules/axe-core/axe.min.js" })
  // Music hides account controls while signed out. Wait for the page handshake before pressing the key.
  await page.waitForFunction(() => window.fixture.hellos.length > 0)
  await page.waitForTimeout(500)
  await page.keyboard.press("Alt+p")
  await audit("pp-toast-layer", "[data-toast-text]")
  // Simulate a leftover control during a stalled handshake. Perchling must block it and show the settings notice.
  await page.goto(url + "&stall=2")
  await page.addScriptTag({ path: "node_modules/axe-core/axe.min.js" })
  await page.waitForFunction(() => window.fixture.hellos.length > 0)
  assert.ok(
    await page.evaluate(tag => {
      const old = document.createElement(tag)
      document.body.append(old)
      const blocked = !old.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))
      old.remove()
      return blocked
    }, inline.split("[")[0])
  )
  await audit("pp-toast-layer", "button.dismiss")
}

const engines = [chromium, firefox].filter(engine => !options.engine || engine.name() === options.engine)
const modes = (accessibility ? ["accessibility"] : ["www", "music", "missing", "disabled"]).filter(mode => !options.mode || mode === options.mode)
assert.ok(engines.length && modes.length, "unknown engine or mode")
assert.ok(!channel || options.engine, "a channel needs its engine")
for (const engine of engines) {
  for (const mode of modes) {
    try {
      await run(engine, mode)
    } catch (error) {
      reportFailure(engine, mode, "setup", error)
    }
  }
}
