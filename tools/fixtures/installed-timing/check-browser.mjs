// Measures the built Chromium extension against the time budgets of spec 07 §7.6.5, §7.6.6 and §7.6.8. See README.md.
import assert from "node:assert/strict"
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { cpus, tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { chromium } from "playwright"

const parts = process.argv.slice(2).filter(name => !name.startsWith("--"))
const wanted = name => parts.length === 0 || parts.includes(name)
const slack = process.argv.includes("--soft") ? 1.5 : 1
// The release branch still shows the first disclosure.
const consent = Number(process.argv.find(name => name.startsWith("--consent="))?.split("=")[1] ?? 2)
const html = await readFile(new URL("../installed-recovery/site.html", import.meta.url), "utf8")
const everything = ["auto-add", "shortcuts", "quick-save", "queue-button", "watch-button", "card-menu", "music-actions", "music-keys"]
const videos = { www: "synthetic01", music: "synthetic02" }
const wait = ms => new Promise(done => setTimeout(done, ms))
const median = values => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]

const rows = []
/** One line of the result. A budget of null is recorded for information. */
function record(name, values, budget, unit = "ms") {
  const list = [values].flat()
  const value = Math.round(median(list) * 100) / 100
  const over = budget !== null && value > budget * (unit === "ms" || unit === "KB" ? slack : 1)
  rows.push({ name, value, unit, budget, runs: list.length, max: Math.round(Math.max(...list) * 100) / 100, over })
  console.log(over ? "OVER" : budget === null ? "info" : "ok  ", name, value, unit, budget === null ? "" : "of " + budget, "max", rows.at(-1).max, "runs", list.length)
  if (over) process.exitCode = 1
}

/** The fixture's own page, with the given number of home-page cards. Each replacement must still find its text. */
function site(cards) {
  const card = i =>
    `<ytd-rich-item-renderer style="display:inline-block;width:210px;height:200px"><yt-lockup-view-model style="display:block"><a class="ytLockupViewModelContentImage" style="display:block;width:200px;height:112px" href="/watch?v=card${String(i).padStart(7, "0")}">Card</a></yt-lockup-view-model></ytd-rich-item-renderer>`
  // `let` leaves the video replaceable, so a run can move to another one without a new document.
  // Ten minutes, because the button redraws at each percent of a video and two minutes would make that rate unusual.
  const page = html
    .replace("const videoId", "let videoId")
    .replaceAll('"120"', '"600"')
    .replace("getDuration: () => 120", "getDuration: () => 600")
    .replace("duration: { value: 120 }", "duration: { value: 600 }")
    // The recovery check's own observers would run inside Perchling's calls and count as its time.
    .replace('"ppt:res",', '"timing-unused",')
    .replace(".observe(document.body, { childList: true, subtree: true })", "")
    .replace(`"</ytd-app>"`, `${JSON.stringify(Array.from({ length: cards }, (_, i) => card(i)).join(""))} + "</ytd-app>"`)
  assert.ok(!/const videoId|"120"|: 120|=> 120|"ppt:res"|observe\(document\.body/.test(page) && page.includes("card0000001"), "the recovery page changed")
  return page
}

async function launch(extension, timed = true) {
  const temp = await mkdtemp(join(process.platform === "linux" ? "/tmp" : tmpdir(), "timing-"))
  const path = join(temp, "extension")
  const args = ["--host-resolver-rules=MAP * ~NOTFOUND"]
  if (extension) {
    await cp(resolve(".output/chrome-mv3"), path, { recursive: true })
    const file = join(path, "manifest.json")
    const manifest = JSON.parse(await readFile(file))
    // Headless browsers cannot accept the optional permission prompt.
    manifest.host_permissions.push("https://music.youtube.com/*")
    delete manifest.optional_host_permissions
    await writeFile(file, JSON.stringify(manifest))
    args.push("--disable-extensions-except=" + path, "--load-extension=" + path)
  }
  const context = await chromium.launchPersistentContext(join(temp, "profile"), { channel: "chromium", env: { ...process.env, TMPDIR: temp }, headless: true, args })
  context.setDefaultTimeout(10000)
  let body = site(60)
  await context.route(/^https?:/, route =>
    route.request().isNavigationRequest() && route.request().url().includes(".youtube.com/watch?v=") ? route.fulfill({ contentType: "text/html", body }) : route.abort()
  )
  await context.addInitScript(probe, timed)
  const worker = extension ? (context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker", { timeout: 60_000 }))) : null
  return {
    context,
    worker,
    cards: count => (body = site(count)),
    async close() {
      await context.close()
      await rm(temp, { recursive: true, force: true })
    }
  }
}

/** Runs in every page before anything else. It times what appears and never reads the extension's state. */
function probe(timed) {
  const times = (window.times = { longTasks: [] })
  new PerformanceObserver(list => times.longTasks.push(...list.getEntries().map(entry => entry.duration))).observe({ type: "longtask", buffered: true })
  // A change seen inside an animation frame is painted by that frame, so the message after it arrives once it is on screen.
  window.untilPainted = async test => {
    do await new Promise(requestAnimationFrame)
    while (!test())
    return new Promise(done => {
      const { port1, port2 } = new MessageChannel()
      port1.onmessage = () => done(performance.now())
      port2.postMessage(null)
    })
  }
  const shown = (window.shown = selector => {
    const host = document.querySelector(selector)
    return [...(host?.shadowRoot?.querySelectorAll("*") ?? [])].some(node => node.getClientRects().length > 0)
  })
  // Asking in every frame costs time of its own, so a measured load goes without.
  if (timed && location.protocol === "https:") {
    void window.untilPainted(() => document.body && (shown("pp-watch-button") || shown("pp-music-actions[data-kind=bar]"))).then(at => (times.drawn = at))
    window.addEventListener(
      "keydown",
      event => {
        if (event.code !== "KeyP" || !event.altKey) return
        times.picker = null
        const start = event.timeStamp
        void window.untilPainted(() => shown("pp-picker")).then(at => (times.picker = at - start))
        void window.untilPainted(() => document.querySelector("pp-picker")?.shadowRoot?.textContent.includes("Fixture list")).then(at => (times.list = at - start))
      },
      true
    )
  }
}

// Runs in the installed extension's first-run page, as a new user's choices would.
async function agree({ selected, version }) {
  const build = chrome.runtime.getManifest().version + "-production"
  const send = (kind, payload) => chrome.runtime.sendMessage({ v: 1, build, id: crypto.randomUUID(), kind, payload })
  const ready = await send("ui.heldAgree", { action: "read" })
  if (ready?.result?.kind !== "not-held") throw Error("Profile not ready")
  const picker = { code: "KeyP", char: "p", ctrl: false, alt: true, shift: false, meta: false }
  const data = {
    shortcuts: { preset: true, music: true, picker, list: [] },
    musicKeys: { preset: true, keys: { picker } },
    musicActions: { preset: true, buttons: { bar: true, next: true } },
    autoAdd: { pct: 100 }
  }
  await chrome.storage.local.set({ "doc:settings": { v: 1, gen: "seed", by: "fixture", at: 1, data } })
  const answer = await send("ui.change", { change: { kind: "first-run-agree", displayedVersion: version, selected, syncOn: false, attempt: 1 } })
  if (answer?.result?.outcome?.kind !== "agreed") throw Error("Agreement failed")
  for (let i = 0; i < 100; i++) {
    if ((await chrome.scripting.getRegisteredContentScripts()).length > 0) return
    await new Promise(done => setTimeout(done, 30))
  }
  throw Error("Registration failed")
}

async function installed(selected, timed) {
  const browser = await launch(true, timed)
  const { context } = browser
  const setup = context.pages().find(page => page.url().endsWith("/onboarding.html")) ?? (await context.waitForEvent("page"))
  await setup.waitForURL("**/onboarding.html")
  await setup.evaluate(agree, { selected, version: consent })
  // An open Perchling page reads the state again after every change.
  if (context.pages().length === 1) await context.newPage()
  await setup.close()
  return browser
}

const url = (name, video = videos[name]) => `https://${name}.youtube.com/watch?v=${video}`

async function open(browser, name, rate = 1) {
  const page = await browser.context.newPage()
  // Start on the same origin, so the measured load stays in one process.
  await page.goto(url(name, "synthetic09"))
  await page.waitForTimeout(150)
  const session = await browser.context.newCDPSession(page)
  await session.send("Performance.enable")
  await session.send("Emulation.setCPUThrottlingRate", { rate })
  return { page, session }
}
const metric = async (session, name) => (await session.send("Performance.getMetrics")).metrics.find(entry => entry.name === name).value

/** What each feature must do on the loaded page before its load counts. */
const works = {
  "watch-button": page => page.waitForFunction(() => window.shown("pp-watch-button")),
  "music-actions": page => page.waitForFunction(() => window.shown("pp-music-actions[data-kind=bar]")),
  async "queue-button"(page) {
    await page.locator("yt-lockup-view-model a").first().hover()
    await page.waitForFunction(() => [...(document.querySelector("pp-overlay")?.shadowRoot?.querySelectorAll("button") ?? [])].some(node => node.getClientRects().length > 0))
  },
  // The feature takes the right-click over once it knows the card and the card's own menu button.
  async "card-menu"(page) {
    await page.evaluate(() => {
      document.querySelector("yt-lockup-view-model").insertAdjacentHTML("beforeend", '<div class="ytLockupMetadataViewModelMenuButton"><button>More</button></div>')
      window.addEventListener("contextmenu", event => (window.taken = event.defaultPrevented))
    })
    await page.locator("yt-lockup-view-model a").first().click({ button: "right" })
    assert.equal(await page.evaluate(() => window.taken), true, "the card menu left the right-click alone")
  }
}

/** Main-thread time of one load until it has settled. */
async function load(browser, name, rate, features = []) {
  const { page, session } = await open(browser, name, rate)
  const before = await metric(session, "TaskDuration")
  await page.goto(url(name))
  await page.waitForTimeout(rate === 1 ? 500 : 900)
  const task = ((await metric(session, "TaskDuration")) - before) * 1000
  assert.ok(task > 0, "the load moved to another process")
  const times = await page.evaluate(() => window.times)
  for (const feature of features) await works[feature](page)
  await page.close()
  return { task, times }
}

async function loads() {
  const plain = await launch(false, false)
  const cases = [
    ["everything on, www", everything, "www", { 1: 18, 4: 80 }, ["watch-button", "queue-button", "card-menu"]],
    ["everything on, music", everything, "music", { 1: 18, 4: 80 }, ["music-actions"]],
    ["queue button alone", ["queue-button"], "www", { 1: 15, 4: 60 }],
    ["watch button alone", ["watch-button"], "www", { 1: 15, 4: 60 }],
    ["card menu alone", ["card-menu"], "www", { 1: 8, 4: 45 }]
  ]
  try {
    for (const [title, selected, name, budgets, features = selected] of cases) {
      const browser = await installed(selected, false)
      try {
        for (const rate of [1, 4]) {
          const net = [],
            longest = []
          for (let i = 0; i < 11; i++) {
            const empty = await load(plain, name, rate)
            const ours = await load(browser, name, rate, features)
            // The first load compiles the files. Later ones match a tab opened during normal use.
            if (i === 0) continue
            net.push(ours.task - empty.task)
            longest.push(Math.max(0, ...ours.times.longTasks))
          }
          record(`load, ${title}, ${rate}x`, net, budgets[rate])
          if (rate === 1) record(`longest task of any load, ${title}`, Math.max(...longest), 50)
        }
      } finally {
        await browser.close()
      }
    }
  } finally {
    await plain.close()
  }
}

async function pickers() {
  const browser = await installed(everything)
  try {
    for (const name of ["www", "music"])
      for (const rate of [1, 4]) {
        const drawn = [],
          first = [],
          list = [],
          again = []
        for (let i = 0; i < 11; i++) {
          const { page } = await open(browser, name, rate)
          await page.goto(url(name))
          await page.waitForFunction(() => window.times.drawn)
          await page.waitForTimeout(700)
          const press = async () => {
            await page.keyboard.press("Alt+p")
            await page.waitForFunction(() => window.times.picker && window.times.list)
            const times = await page.evaluate(() => window.times)
            await page.keyboard.press("Escape")
            await page.locator("pp-picker").waitFor({ state: "detached" })
            await page.waitForTimeout(300)
            return times
          }
          const opened = await press()
          const reopened = await press()
          await page.close()
          if (i === 0) continue
          drawn.push(opened.drawn)
          first.push(opened.picker)
          list.push(opened.list)
          again.push(reopened.picker)
        }
        record(`page start to drawn, ${name}, ${rate}x`, drawn, null)
        record(`picker's first open, ${name}, ${rate}x`, first, rate === 1 ? 60 : 240)
        record(`picker's first open with its playlists, ${name}, ${rate}x`, list, null)
        if (rate === 1) record(`picker opened again, ${name}`, again, 32)
      }
  } finally {
    await browser.close()
  }
}

const siteEvents = ["timeupdate", "yt-navigate-finish"]
/**
 * Runs an action under a trace and returns the main thread's processor time in the extension's calls. Thread time leaves
 * out what other programs used, and a trace of whole calls adds less than a sampling profiler does.
 */
async function ours(page, session, least, action) {
  const events = await trace(page, session, action)
  const spent = event => (event.tdur ?? event.dur) / 1000
  const times = calls(events).map(spent)
  // A trace that lost Perchling's calls would read as free.
  assert.ok(times.length >= least, `only ${times.length} calls in the trace, not ${least}`)
  // What the browser needs to dispatch an event that nobody hears, for as many events as the page fired itself.
  const bare = events.filter(event => event.name === "EventDispatch" && event.args?.data?.type === "timing-bare").map(spent)
  const fired = events.filter(event => event.name === "EventDispatch" && event.args?.data?.type === "timeupdate").length
  const total = times.reduce((sum, time) => sum + time, 0) - (bare.length ? median(bare) * fired : 0)
  return { total: Math.max(0, total), longest: Math.max(0, ...times) }
}

async function use() {
  const plain = await launch(false)
  const browser = await installed(everything)
  try {
    const heap = async (from, name) => {
      const { page, session } = await open(from, name)
      await page.goto(url(name))
      await page.waitForTimeout(1500)
      await session.send("HeapProfiler.collectGarbage")
      const used = await metric(session, "JSHeapUsedSize")
      await page.close()
      return used / 1024
    }
    for (const name of ["www", "music"]) {
      const net = []
      for (let i = 0; i < 5; i++) net.push((await heap(browser, name)) - (await heap(plain, name)))
      record(`heap, everything on, ${name}`, net, 1400, "KB")
    }

    const counts = []
    for (const cards of [24, 120]) {
      browser.cards(cards)
      plain.cards(cards)
      const added = []
      for (const from of [browser, plain]) {
        const { page, session } = await open(from, "www")
        await page.goto(url("www"))
        await page.waitForTimeout(1000)
        const drawn = await page.evaluate(() => {
          const within = root => [...root.querySelectorAll("*")].flatMap(node => (node.shadowRoot ? [node, ...within(node.shadowRoot)] : [node]))
          const nodes = within(document)
          return { elements: nodes.length, roots: nodes.filter(node => node.shadowRoot).length }
        })
        added.push({ ...drawn, listeners: await metric(session, "JSEventListeners") })
        await page.close()
      }
      counts.push(Object.fromEntries(Object.keys(added[0]).map(key => [key, added[0][key] - added[1][key]])))
    }
    browser.cards(60)
    for (const key of ["elements", "roots", "listeners"]) record(`added per 96 more cards, ${key}`, counts[1][key] - counts[0][key], 0, "")

    for (const name of ["www", "music"]) {
      const { page, session } = await open(browser, name)
      await page.goto(url(name))
      await page.waitForTimeout(5000)
      const keys = await ours(page, session, 100, async () => {
        for (let i = 0; i < 100; i++) await page.keyboard.press("z")
      })
      record(`a key that matches nothing, ${name}`, keys.total / 100, 0.1)
      if (name === "www") {
        const card = await page.locator("yt-lockup-view-model a").first().boundingBox()
        const near = i => [card.x + 20 + (i % 20) * 3, card.y + 20 + (i % 10) * 4]
        await page.mouse.move(...near(0))
        await page.waitForFunction(() => [...(document.querySelector("pp-overlay")?.shadowRoot?.querySelectorAll("button") ?? [])].some(node => node.getClientRects().length > 0))
        const within = await ours(page, session, 200, async () => {
          for (let i = 1; i <= 200; i++) await page.mouse.move(...near(i))
        })
        record(`a pointer move, ${name}`, within.total / 200, 0.2)
        const boxes = []
        for (const link of (await page.locator("yt-lockup-view-model a").all()).slice(0, 12)) boxes.push(await link.boundingBox())
        const onto = await ours(page, session, 100, async () => {
          for (let i = 0; i < 100; i++) {
            const { x, y } = boxes[i % boxes.length]
            await page.mouse.move(x + 20, y + 20)
          }
        })
        record("a pointer move onto another card, www", onto.total / 100, null)
        record("a pointer move onto another card, www, longest call", onto.longest, 5)
      } else {
        const moves = await ours(page, session, 1, async () => {
          for (let i = 0; i < 200; i++) await page.mouse.move(60 + (i % 40) * 14, 120 + (i % 25) * 12)
        })
        record(`a pointer move, ${name}`, moves.total / 200, 0.2)
      }
      if (name === "www") {
        // Off the cards, so the picker below is for the page's video.
        await page.mouse.move(1, 1)
        const visits = []
        for (let i = 0; i < 10; i++) {
          const visit = await ours(page, session, 1, async () => {
            await page.evaluate(
              `videoId = "synthetic1${i}"; history.pushState(null, "", "/watch?v=" + videoId); response.videoDetails.videoId = videoId; document.dispatchEvent(new CustomEvent("yt-navigate-finish", { detail: { pageType: "WATCH", endpoint: { watchEndpoint: { videoId } }, playerResponse: response } }))`
            )
            await page.waitForTimeout(600)
          })
          visits.push(visit.total)
        }
        // The picker asks for the video that Perchling took from the last visit.
        await page.keyboard.press("Alt+p")
        await page.waitForFunction(() => window.times.list)
        assert.deepEqual(await page.evaluate(() => [window.fixture.counts.membership, window.fixture.counts.wrongItem]), [1, 0], "the last visit was not recognised")
        record("an in-app navigation", visits, 2)
      }
      await page.close()
    }
  } finally {
    await browser.close()
    await plain.close()
  }
}

/** Traces a page during an action and returns its main thread's events. */
async function trace(page, session, action) {
  const events = []
  const collect = ({ value }) => events.push(...value)
  session.on("Tracing.dataCollected", collect)
  await session.send("Tracing.start", { transferMode: "ReportEvents", traceConfig: { includedCategories: ["devtools.timeline", "blink.user_timing"] } })
  await page.evaluate(() => performance.mark("timing-page"))
  await action()
  const done = new Promise(finish => session.once("Tracing.tracingComplete", finish))
  await session.send("Tracing.end")
  await done
  session.off("Tracing.dataCollected", collect)
  const main = events.find(event => event.name === "timing-page")
  return events.filter(event => event.pid === main.pid && event.tid === main.tid && event.dur !== undefined)
}

/**
 * Each outermost call into the extension's files, from any timer, event, observer or message. The trace hides a call inside
 * an event that the page fires itself. The fixture has no listener for those events, so each counts as a whole.
 */
function calls(events) {
  const own = ({ name, args }) =>
    ["FunctionCall", "EvaluateScript"].includes(name) ? args?.data?.url?.startsWith("chrome-extension://") : name === "EventDispatch" && siteEvents.includes(args?.data?.type)
  let end = 0
  return events
    .filter(own)
    .sort((a, b) => a.ts - b.ts)
    .filter(event => event.ts >= end && (end = event.ts + event.dur))
}

/** A minute of quiet and of playback. Each window has its own browser, so all four run at once. */
async function running() {
  const seconds = 60
  const watched = async (video, pct, measure, verify) => {
    const browser = await installed(everything)
    try {
      const { worker } = browser
      await worker.evaluate(async pct => {
        // The account of the fixture page. A chosen playlist gives auto-add something to count for.
        const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("synthetic-account")))
        const account = btoa(String.fromCharCode(...digest))
          .replaceAll("+", "-")
          .replaceAll("/", "_")
          .slice(0, 16)
        const { "doc:settings": settings } = await chrome.storage.local.get("doc:settings")
        settings.data.autoAdd.pct = pct
        await chrome.storage.local.set({
          "doc:settings": settings,
          ["doc:setup:" + account]: { v: 1, gen: "timing", at: 1, by: "timing", data: { autoAdd: [{ pl: "PL_synthetic", takes: "both" }] } }
        })
        globalThis.seen = []
        // Only the background writes. A call counts even when it changes nothing, which no change event reports.
        for (const area of ["local", "sync", "session"])
          for (const name of ["set", "remove", "clear"]) {
            const store = chrome.storage[area]
            const native = store[name].bind(store)
            store[name] = (...args) => {
              const keys = typeof args[0] === "string" ? [args[0]] : Array.isArray(args[0]) ? args[0] : Object.keys(args[0] ?? {})
              globalThis.seen.push(["write", area, name, ...keys].join(" "))
              return native(...args)
            }
          }
        chrome.runtime.onMessage.addListener(message => void globalThis.seen.push("message " + message.kind))
      }, pct)
      const { page, session } = await open(browser, video.site)
      await page.goto(url(video.site, video.id))
      await page.waitForFunction(() => window.times.drawn)
      // The page's own health report leaves after 5 s and is stored after 10 s.
      await page.waitForTimeout(12000)
      const reset = () => worker.evaluate(() => void (globalThis.seen = []))
      const result = { ...(await measure({ browser, page, session, reset })), seen: await worker.evaluate(() => globalThis.seen) }
      await verify?.(page, worker)
      return result
    } finally {
      await browser.close()
    }
  }
  const idle = name =>
    watched({ site: name, id: videos[name] }, 100, async ({ page, session, reset }) => {
      await reset()
      return { calls: calls(await trace(page, session, () => wait(seconds * 1000))).length }
    })
  // Leaving the page stores what auto-add counted, which must cover the measured minute.
  const counted = async (page, worker) => {
    const video = new URL(page.url()).searchParams.get("v")
    await page.goto("about:blank")
    let played = 0
    for (let i = 0; i < 50 && played === 0; i++) {
      await wait(100)
      const stored = await worker.evaluate(async () => Object.entries(await chrome.storage.local.get(null)).flatMap(([key, value]) => (key.startsWith("progress:") ? [value] : [])))
      for (const shard of stored) for (const [from, to] of shard[video]?.parts ?? []) played += to - from
    }
    assert.ok(played >= seconds, `auto-add counted ${played} s of the measured ${seconds} s`)
    // The count of writes is worth nothing unless it sees this one.
    assert.ok(await worker.evaluate(() => globalThis.seen.some(entry => entry.startsWith("write local set progress:"))), "the save after the measured minute was not seen")
  }
  const playback = (id, pct) =>
    watched(
      { site: "www", id },
      pct,
      async ({ page, session, reset }) => {
        await page.evaluate(() => {
          window.fixture.play(0)
          setTimeout(() => setInterval(() => document.querySelector("video").dispatchEvent(new Event("timing-bare")), 250), 125)
        })
        if (pct < 100) await page.waitForFunction(() => window.fixture.counts.writes === 1, null, { timeout: 60000 })
        // The add reports its own success, which is stored up to 10 s later.
        await page.waitForTimeout(pct < 100 ? 16000 : 4000)
        await reset()
        return ours(page, session, 200, () => wait(seconds * 1000))
      },
      pct < 100 ? undefined : counted
    )
  const [www, music, counting, reached] = await Promise.all([idle("www"), idle("music"), playback("synthetic21", 100), playback("synthetic22", 5)])
  const show = seen => seen.length && console.log("     ", JSON.stringify(seen))
  for (const [name, { calls: entered, seen }] of [
    ["www", www],
    ["music", music]
  ]) {
    record(`idle for ${seconds} s, ${name}, calls into our code`, entered, 0, "")
    record(`idle for ${seconds} s, ${name}, messages and writes`, seen.length, 0, "")
    show(seen)
  }
  for (const [name, { total, longest, seen }, time, count] of [
    ["counting", counting, 90, 1],
    ["goal reached", reached, 2, 0]
  ]) {
    record(`playback for ${seconds} s, ${name}, our time`, total, time)
    record(`playback for ${seconds} s, ${name}, longest stretch of our code`, longest, 5)
    for (const kind of ["message", "write"]) record(`playback for ${seconds} s, ${name}, ${kind}s`, seen.filter(entry => entry.startsWith(kind)).length, count, "")
    show(seen)
  }
}

/** The popup and Settings paint from storage. Replies stand in for the background, as in tools/store/capture.mjs. */
async function pages() {
  const account = "AAAAAAAAAAAAAAAA"
  const seed = {
    "schema": 1,
    "device": { id: "timing", consent: { v: consent, at: 1 }, syncOn: false },
    "lastAccount": account,
    "doc:settings": { v: 1, gen: "g", at: 1, by: "timing", data: { quickSave: { on: true }, watchButton: { on: true }, musicActions: { on: true } } }
  }
  const stand = ({ site: name, account: acct, own }) => {
    if (location.protocol !== "chrome-extension:") return
    const replies = {
      "ui.recover": { kind: "ready" },
      "ui.accountInView": { kind: "account", source: "active", tabId: 4, signedIn: true, acct },
      "ui.accountLabel": { kind: "label", acct, label: { name: "Timing", handle: "@timing" } },
      "ui.status": { kind: "status", paused: false, tab: { kind: "site", site: name, tabId: 4, signedIn: true, acct }, health: [] },
      "ui.recentAdds": { kind: "recent", entries: [] }
    }
    chrome.permissions.contains = async () => true
    chrome.runtime.sendMessage = async ({ payload, ...envelope }) => {
      void payload
      if (!replies[envelope.kind]) throw Error("Unexpected request " + envelope.kind)
      return { ...envelope, result: replies[envelope.kind] }
    }
    // Without the consent or the site's answer the popup shows YouTube's switches everywhere, so a switch only this view has must be there.
    const label = chrome.i18n.getMessage(own)
    void window.untilPainted(() => [...document.querySelectorAll('[role="switch"]')].some(node => node.ariaLabel === label && node.getClientRects().length > 0)).then(at => (window.times.frame = at))
  }
  const cases = [
    ["popup, www", "popup.html", "www", "feature_name_5", 340, { 1: 180, 4: 750 }, { 1: 85, 4: 300 }],
    ["popup, music", "popup.html", "music", "music_sectionTitle", 340, { 1: 180, 4: 750 }, { 1: 85, 4: 300 }],
    ["settings", "options.html", "www", "feature_name_5", 1280, { 1: 180 }, {}]
  ]
  for (const [title, file, name, own, width, cold, warm] of cases)
    for (const rate of Object.keys(cold).map(Number)) {
      const firsts = [],
        later = []
      for (let i = 0; i < (rate === 1 ? 10 : 8); i++) {
        const browser = await launch(true)
        try {
          await browser.worker.evaluate(records => chrome.storage.local.set(records), seed)
          await browser.context.addInitScript(stand, { site: name, account, own })
          const view = async () => {
            const page = await browser.context.newPage()
            await page.setViewportSize({ width, height: 600 })
            const session = await browser.context.newCDPSession(page)
            await session.send("Emulation.setCPUThrottlingRate", { rate })
            await page.goto(new URL(file, browser.worker.url()).href)
            await page.waitForFunction(() => window.times.frame)
            const { frame } = await page.evaluate(() => window.times)
            await page.close()
            return frame
          }
          firsts.push(await view())
          if (warm[rate]) for (let again = 0; again < 3; again++) later.push(await view())
        } finally {
          await browser.close()
        }
      }
      record(`${title}, first frame in a fresh profile, ${rate}x`, firsts, cold[rate])
      if (later.length) record(`${title}, first frame later, ${rate}x`, later, warm[rate])
    }
}

const { version } = JSON.parse(await readFile(".output/chrome-mv3/manifest.json"))
console.log("Perchling", version, "Chromium", chromium.executablePath().match(/chromium-(\d+)/)?.[1], cpus()[0].model)
const known = { loads, pickers, use, running, pages }
assert.deepEqual(
  parts.filter(name => !Object.hasOwn(known, name)),
  [],
  "unknown part"
)
for (const [name, part] of Object.entries(known)) {
  if (!wanted(name)) continue
  const before = rows.length
  await part()
  assert.ok(rows.length > before, name + " measured nothing")
}
if (process.argv.includes("--json")) console.log(JSON.stringify(rows))
