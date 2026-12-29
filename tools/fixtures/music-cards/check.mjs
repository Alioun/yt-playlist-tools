import { spawn } from "node:child_process"
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

const [build, reader] = process.argv.slice(2)
const extensionId = "{cc70cd21-2cc6-444b-bd89-496909346091}"
const wait = ms => new Promise(done => setTimeout(done, ms))
async function until(read, ms = 10_000) {
  const end = Date.now() + ms
  for (;;) {
    const value = await read()
    if (value) return value
    if (Date.now() > end) return undefined
    await wait(200)
  }
}

/** Runs in the page before YouTube Music's own code. It writes down every attempt to leave and every navigation. */
function record() {
  const note = fact => sessionStorage.setItem("fixture", JSON.stringify([...JSON.parse(sessionStorage.getItem("fixture") ?? "[]"), fact]))
  window.fixtureToken = Math.random()
  note({ kind: "load" })
  addEventListener("beforeunload", event => {
    setTimeout(() => note({ kind: "stayed" }))
    note({ kind: "leave", asked: event.defaultPrevented || !!event.returnValue })
  })
  new PerformanceObserver(list => {
    const seen = JSON.parse(sessionStorage.getItem("fixtureNet") ?? "{}")
    for (const { name, responseStatus } of list.getEntries()) {
      const path = /\/youtubei\/v1\/([\w/]+)/.exec(name)?.[1]
      if (path) seen[`${path} ${responseStatus}`] = (seen[`${path} ${responseStatus}`] ?? 0) + 1
    }
    sessionStorage.setItem("fixtureNet", JSON.stringify(seen))
  }).observe({ type: "resource", buffered: true })
  window.navigation?.addEventListener("navigate", event => note({ kind: "navigate", type: event.navigationType, same: event.destination.sameDocument }))
}

/** Replaces the setup page. It agrees to the disclosure as the real page does, with every Music button and two keys on. */
async function setUp() {
  const api = browser
  const build = api.runtime.getManifest().version + "-production"
  const send = (kind, payload) => api.runtime.sendMessage({ v: 1, build, id: crypto.randomUUID(), kind, payload }).catch(() => undefined)
  const until = async read => {
    for (let i = 0; i < 100; i++) {
      if (await read()) return
      await new Promise(done => setTimeout(done, 100))
    }
    throw Error("timeout at " + read)
  }
  try {
    await until(async () => (await send("ui.heldAgree", { action: "read" }))?.result?.kind === "not-held")
    const key = code => ({ code, char: code.at(-1).toLowerCase(), ctrl: false, alt: true, shift: false, meta: false })
    const buttons = Object.fromEntries(["next", "queue", "save", "like", "remove", "library", "mix", "album", "artist", "bar"].map(name => [name, true]))
    const data = { musicKeys: { preset: true, keys: { next: key("KeyN"), queue: key("KeyJ") } }, musicActions: { preset: true, buttons } }
    await api.storage.local.set({ "doc:settings": { v: 1, gen: "seed", by: "fixture", at: 1, data } })
    const change = { kind: "first-run-agree", displayedVersion: 1, selected: ["music-actions", "music-keys"], syncOn: false, attempt: 1 }
    const answer = await send("ui.change", { change })
    if (answer?.result?.outcome?.kind !== "agreed") throw Error("not agreed " + JSON.stringify(answer?.result?.outcome))
    await until(async () => (await api.scripting.getRegisteredContentScripts()).some(({ id }) => id.startsWith("pp-music")))
    document.title = "setup done"
  } catch (error) {
    document.title = "setup failed: " + error.message
  }
}

const folder = await mkdtemp(join(tmpdir(), "music-cards-"))
const extension = join(folder, "extension")
await cp(resolve(build), extension, { recursive: true })
const manifestFile = join(extension, "manifest.json")
const manifest = JSON.parse(await readFile(manifestFile, "utf8"))
// No script can answer Firefox's own permission prompt, so Music's access counts as given.
manifest.host_permissions.push(...(manifest.optional_host_permissions ?? []))
delete manifest.optional_host_permissions
manifest.content_scripts = [...(manifest.content_scripts ?? []), { matches: ["https://music.youtube.com/*"], js: ["fixture-record.js"], run_at: "document_start", world: "MAIN" }]
await writeFile(manifestFile, JSON.stringify(manifest))
await writeFile(join(extension, "fixture-record.js"), `(${record})();\nwindow.fixtureReader = () => {\n${await readFile(reader, "utf8")}\n}`)
await writeFile(join(extension, "onboarding.html"), '<!doctype html><title>setup</title><script src="fixture-setup.js"></script>')
await writeFile(join(extension, "fixture-setup.js"), `void (${setUp})()`)

const gecko = spawn("geckodriver", ["--port", "4478", "--allow-system-access"], { stdio: "ignore" })
let session
async function call(method, path, body) {
  const answer = await fetch(`http://127.0.0.1:4478${session ? `/session/${session}` : ""}${path}`, { method, headers: { "content-type": "application/json" }, body: method === "POST" ? JSON.stringify(body ?? {}) : undefined })
  const { value } = await answer.json()
  if (!answer.ok) throw Object.assign(Error(`${value.error}: ${value.message}`.slice(0, 300)), { code: value.error })
  return value
}
const run = (script, ...args) => call("POST", "/execute/sync", { script, args })
const results = []
let refused = false
const say = (name, result, detail = "") => {
  if (refused && result === "fail") [result, detail] = ["inconclusive", `YouTube refused its own requests on this machine, ${detail}`]
  results.push({ name, result, detail })
  console.log(`${result.toUpperCase().padEnd(12)} ${name}${detail && `  (${detail})`}`)
}

const read = `const page = window, plain = value => value ?? null;`
const state = () =>
  run(`${read}
    const queue = plain(page.pageCheck.queue()), video = document.querySelector("video")
    return { token: page.fixtureToken, facts: JSON.parse(sessionStorage.getItem("fixture") ?? "[]"), queue: queue ?? null, playing: !!video && !video.paused && video.currentTime > 0, path: location.pathname + location.search,
      open: !!document.querySelector("ytmusic-app-layout[player-page-open]") }`)

/** YouTube turns some hosts away and answers its own player with 403. Nothing plays or queues there, with or without Perchling. */
async function noteRefusal() {
  refused ||= await run(`return Object.keys(JSON.parse(sessionStorage.getItem("fixtureNet") ?? "{}")).some(entry => /^(player|next) 403$/.test(entry))`)
}
async function open(path) {
  // The page leaves by itself, because geckodriver's own command would wait out its limit behind the page's question.
  await run("setTimeout(() => location.assign('about:blank'), 50)")
  await until(async () => {
    if (await call("GET", "/alert/text").catch(() => undefined)) await call("POST", "/alert/accept").catch(() => {})
    return run("return location.href === 'about:blank'").catch(() => false)
  })
  await call("POST", "/url", { url: `https://music.youtube.com${path}` })
  const shown = await until(() => run(`return [...document.querySelectorAll("ytmusic-two-row-item-renderer")].some(card => card.getClientRects().length)`), 25_000)
  if (!shown) {
    const where = await run("return location.hostname + ' ' + document.title.slice(0, 40)")
    throw Error(`No cover showed at ${where}`)
  }
  await wait(1500)
  await noteRefusal()
  await run("sessionStorage.removeItem('fixture'); window.fixtureReader()")
}
/** The covers of one kind, as their places in the page. A cover that links to a video holds one song, any other holds many. */
const covers = kind =>
  run(
    `return [...document.querySelectorAll("ytmusic-two-row-item-renderer")].flatMap((card, index) => {
      const link = card.querySelector("a.image-wrapper, a[href]"), href = link?.getAttribute("href") ?? ""
      const video = /watch\\?v=([\\w-]+)/.exec(href)?.[1] ?? null
      const found = /[?&]list=/.test(href) && !video ? "list" : video ? "video" : /browse|playlist|channel/.test(href) ? "list" : "other"
      return card.getClientRects().length && found === arguments[0] ? [{ index, video }] : []
    })`,
    kind
  )
/** The nth cover of one kind. The page can show other covers first, so this waits for it. */
async function coverAt(kind, place = 0) {
  const found = await until(async () => (await covers(kind))[place], 15_000)
  if (!found) throw Error(`No ${kind} cover number ${place + 1} showed`)
  return found
}
const point = (x, y) => ({ type: "pointerMove", duration: 60, x: Math.round(x), y: Math.round(y) })
const pointer = actions => call("POST", "/actions", { actions: [{ type: "pointer", id: "mouse", parameters: { pointerType: "mouse" }, actions }] })
const press = [{ type: "pointerDown", button: 0 }, { type: "pause", duration: 40 }, { type: "pointerUp", button: 0 }]

/** Brings a cover into view and rests the pointer on it. The spot is its picture, away from every control. */
async function hover(index) {
  const spot = await run(
    `const card = document.querySelectorAll("ytmusic-two-row-item-renderer")[arguments[0]]; card.scrollIntoView({ block: "center", inline: "center", behavior: "instant" })
     const box = (card.querySelector("ytmusic-thumbnail-renderer") ?? card).getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height * 0.3 }`,
    index
  )
  await wait(400)
  await pointer([point(2, 2), point(spot.x, spot.y), point(spot.x + 3, spot.y + 3)])
}
/** Perchling's buttons on the cover under the pointer: their names and middles, and whether anything covers them. */
const buttons = index =>
  run(
    `const card = document.querySelectorAll("ytmusic-two-row-item-renderer")[arguments[0]], host = card.querySelector("pp-music-actions")
     const root = host && (host.openOrClosedShadowRoot ?? host.shadowRoot)
     return root ? [...root.querySelectorAll("button")].map(button => { const box = button.getBoundingClientRect(), x = box.x + box.width / 2, y = box.y + box.height / 2
       return { label: button.getAttribute("aria-label").split(":")[0], x, y, clear: button.contains(root.elementFromPoint(x, y)) } }) : []`,
    index
  )
async function buttonOn(index, label) {
  return until(async () => {
    // A song that begins late opens the player over the covers again.
    await closePlayer()
    await hover(index)
    return until(async () => (await buttons(index)).find(button => button.label.toLowerCase() === label.toLowerCase() && button.clear), 2000)
  }, 12_000)
}
/** Why the page's behaviour fails the case, if it does. */
function left(before, after) {
  const facts = after.facts.slice(before.facts.length)
  if (after.token !== before.token || facts.some(({ kind }) => kind === "load")) return "the page reloaded"
  if (facts.some(({ kind }) => kind === "leave")) return "the page tried to leave"
  return undefined
}
/** Whether the queue is the old one with the item in its place, once. */
function placed(before, after, action, video) {
  const old = before.queue?.videos ?? [], now = after.queue?.videos ?? []
  const added = now.length - old.length
  if (added < 1) return "the queue did not grow"
  const at = !old.length ? 0 : action === "next" ? before.queue.current + 1 : old.length
  const own = now.slice(at, at + added)
  if (JSON.stringify([...now.slice(0, at), ...now.slice(at + added)]) !== JSON.stringify(old)) return `the ${added} new songs are not in one place`
  if (video && (added !== 1 || own[0] !== video)) return `${added} songs came, ${own.filter(id => id === video).length} of them the intended one`
  if (added % 2 === 0 && JSON.stringify(own.slice(0, added / 2)) === JSON.stringify(own.slice(added / 2))) return "the item came twice"
  return undefined
}
const keys = { next: "n", queue: "j" }, labels = { next: "Play next", queue: "Add to queue" }

/** One use of a queue action by button or key, judged by the queue and by whether the page tried to leave. */
async function use(name, { index, video }, action, way) {
  try {
    await closePlayer()
    const target = await buttonOn(index, labels[action])
    if (!target) {
      // The names of the entries in the cover's own menu say whether YouTube Music offers the action itself.
      const own = await run(`const card = document.querySelectorAll("ytmusic-two-row-item-renderer")[arguments[0]], data = (card.wrappedJSObject ?? card).data ?? {}
        const entries = data.menu?.menuRenderer?.items ?? []
        return JSON.stringify({ data: Object.keys(data), menu: entries.map(entry => Object.values(entry)[0]?.icon?.iconType ?? Object.keys(entry)[0]), hosts: document.querySelectorAll("pp-music-actions").length,
          links: [...card.querySelectorAll("a[href]")].map(link => link.getAttribute("href").replace(/[?&](?:pp|si)=[^&]*/g, "").slice(0, 80)), overlay: !!card.querySelector("ytmusic-item-thumbnail-overlay-renderer"), shown: card.getClientRects().length })`, index)
      console.log(`NOTE         the cover without the button: ${own}`)
    }
    if (!target) return say(name, "fail", `the button never appeared, offered: ${(await buttons(index)).map(({ label }) => label).join(", ") || "none"}, under the pointer: ${await run(`const box = document.querySelectorAll("ytmusic-two-row-item-renderer")[arguments[0]].getBoundingClientRect(), top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height * 0.3); return [top?.localName, top?.closest("ytmusic-player-page, ytmusic-two-row-item-renderer, tp-yt-paper-dialog, ytmusic-popup-container")?.localName, Math.round(box.y), innerHeight].join(" ")`, index)}`)
    const before = await state()
    // The cover's own link at the moment of the click says which item is meant.
    const meant = video && (await covers("video")).find(card => card.index === index)?.video
    if (video && meant !== video) return say(name, "fail", "the cover changed its video before the click")
    if (way === "button") await pointer([point(target.x, target.y), { type: "pause", duration: 150 }, ...press])
    else {
      const actions = [{ type: "keyDown", value: "\uE00A" }, { type: "keyDown", value: keys[action] }, { type: "keyUp", value: keys[action] }, { type: "keyUp", value: "\uE00A" }]
      await call("POST", "/actions", { actions: [{ type: "key", id: "keys", actions }] })
    }
    await until(async () => (await state()).queue?.videos.length > (before.queue?.videos.length ?? 0), 10_000)
    // A second insert or a late departure would come after the first.
    await wait(2500)
    const after = await state()
    const miss = left(before, after) ?? placed(before, after, action, video)
    if (miss) await noteRefusal()
    const was = `${before.queue?.videos.length ?? 0} songs before, ${after.queue?.videos.length ?? 0} after, music ${before.playing ? "playing" : "not playing"} before, ${after.playing ? "playing" : "not playing"} after`
    say(name, miss ? "fail" : "pass", miss ? `${miss}, ${was}` : was)
  } catch (error) {
    say(name, "fail", error.message)
  }
}
/** A song that starts from an empty queue opens the player over the covers. */
async function closePlayer() {
  for (let i = 0; i < 3 && (await state()).open; i++) {
    await call("POST", "/actions", { actions: [{ type: "key", id: "keys", actions: [{ type: "keyDown", value: "q" }, { type: "keyUp", value: "q" }] }] })
    if (await until(async () => !(await state()).open, 2000)) await wait(600)
  }
}

let failed = true
try {
  if (!(await until(() => fetch("http://127.0.0.1:4478/status").then(answer => answer.ok, () => false)))) throw Error("geckodriver did not start")
  const args = process.platform === "linux" ? ["-headless"] : []
  const prefs = { "media.volume_scale": "0.0", "media.autoplay.default": 0, "intl.accept_languages": "en-US, en", "browser.shell.checkDefaultBrowser": false }
  // Without webSocketUrl, Firefox answers a page's question before it leaves on its own, and no case can see it.
  const started = await call("POST", "/session", { capabilities: { alwaysMatch: { browserName: "firefox", webSocketUrl: true, unhandledPromptBehavior: { default: "ignore", beforeUnload: "ignore" }, timeouts: { pageLoad: 45_000, script: 15_000 }, "moz:firefoxOptions": { args, prefs } } } })
  session = started.sessionId
  console.log(`Firefox ${started.capabilities.browserVersion} on ${started.capabilities.platformName} ${started.capabilities["moz:platformVersion"]}, Perchling ${manifest.version}`)
  await call("POST", "/window/rect", { width: 1500, height: 1000 })
  const [main] = await call("GET", "/window/handles")
  await call("POST", "/moz/addon/install", { path: extension, temporary: true })
  const title = await until(async () => {
    for (const handle of await call("GET", "/window/handles")) {
      await call("POST", "/window", { handle })
      const title = await call("GET", "/title")
      if (/^setup (done|failed)/.test(title)) return title
    }
  }, 20_000)
  if (title !== "setup done") throw Error(title ?? "The setup page did not open")
  await call("POST", "/window", { handle: main })
  await call("POST", "/url", { url: "https://music.youtube.com/robots.txt" })
  // The answer "Reject all" to YouTube's cookie banner.
  await call("POST", "/cookie", { cookie: { name: "SOCS", value: "CAI", domain: ".youtube.com", path: "/" } })

  const place = await until(async () => {
    for (const path of ["/explore", "/"]) {
      await open(path)
      if ((await covers("video")).length > 6) return path
    }
  }, 1)
  if (!place) throw Error("No page with enough video covers")
  const videos = await covers("video"), lists = await covers("list")
  console.log(`${videos.length} video covers and ${lists.length} album or playlist covers on ${place}`)

  // An empty queue, by button and by key.
  for (const [action, way] of [["next", "button"], ["queue", "button"], ["next", "key"], ["queue", "key"]]) {
    await open(place)
    await use(`empty queue, video cover, ${labels[action]} by ${way}`, await coverAt("video"), action, way)
  }
  // YouTube Music's Premium offer is a dialog that stays open in the corner. It shows only on some visits, so a stand-in with its markup covers the rest.
  console.log(`NOTE         YouTube Music's own offer is ${await run(`return [...document.querySelectorAll("ytmusic-mealbar-promo-renderer")].some(offer => offer.closest("[role=dialog]")?.getClientRects().length) ? "" : "not "`)}open`)
  await run(`const offer = document.createElement("div"); offer.setAttribute("role", "dialog"); offer.style.cssText = "position: fixed; left: 8px; bottom: 8px; width: 9px; height: 9px"
    offer.append(document.createElement("ytmusic-mealbar-promo-renderer")); document.body.append(offer)`)
  await use("filled queue, video cover, Play next by key beside the Premium offer", await coverAt("video", 1), "next", "key")
  // The queue now holds a song. Later uses keep adding to it.
  if (!(await until(async () => (await state()).playing, 15_000))) console.log(`NOTE         YouTube Music is not playing here, so the next cases run with a filled queue and no sound. The player says: ${await run(`const video = document.querySelector("video"), player = document.querySelector("#movie_player"); return JSON.stringify({ state: player?.getPlayerState?.(), ready: video?.readyState, paused: video?.paused, at: video?.currentTime, status: player?.getPlayerResponse?.()?.playabilityStatus?.status, reason: player?.getPlayerResponse?.()?.playabilityStatus?.reason, ad: !!player?.classList.contains("ad-showing") })`)}`)
  // The page was opened again since the first count, and YouTube Music may order its covers anew.
  const now = await covers("video")
  console.log(`NOTE         ${now.filter(({ index, video }) => videos.some(old => old.index === index && old.video !== video)).length} covers hold another video than at the first look`)
  let at = 1
  for (const [action, way] of [["next", "button"], ["queue", "button"], ["next", "key"], ["queue", "key"]]) await use(`filled queue, video cover, ${labels[action]} by ${way}`, now[at++], action, way)
  for (const path of ["/", place]) {
    await open(path)
    const found = await covers("list")
    if (!found.length) continue
    for (const [action, way] of [["next", "button"], ["queue", "button"], ["next", "key"], ["queue", "key"]]) {
      if (action === "queue" && way === "button") await open(path)
      await use(`album or playlist cover, ${labels[action]} by ${way}`, found[0], action, way)
    }
    break
  }

  // Official live performances carry a kind of their own. YouTube Music doesn't show one on every visit.
  for (const [action, way] of [["next", "button"], ["queue", "key"]]) {
    let cover
    for (let i = 0; i < 4 && !cover; i++) {
      await open(place)
      const kinds = await run(`return [...document.querySelectorAll("ytmusic-two-row-item-renderer")].map(card => ((card.wrappedJSObject ?? card).data?.navigationEndpoint?.watchEndpoint?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig?.musicVideoType) ?? null)`)
      cover = (await covers("video")).find(({ index }) => kinds[index] === "MUSIC_VIDEO_TYPE_OFFICIAL_SOURCE_MUSIC")
    }
    if (cover) await use(`official performance cover, ${labels[action]} by ${way}`, cover, action, way)
    else say(`official performance cover, ${labels[action]} by ${way}`, "inconclusive", "none on the page in four visits")
  }

  // Every other button a cover offers.
  const seen = new Set(Object.values(labels))
  for (const kind of ["video", "list"]) {
    let from = kind === "video" ? place : "/"
    await open(from)
    // The home page doesn't show albums or playlists to every visitor.
    if (from !== place && !(await until(async () => (await covers(kind)).length, 15_000))) await open((from = place))
    const card = await coverAt(kind)
    await until(async () => { await hover(card.index); return (await buttons(card.index)).length }, 10_000)
    const offered = (await buttons(card.index)).map(({ label }) => label)
    console.log(`${kind} cover offers: ${offered.join(", ")}`)
    for (const label of offered) {
      if (seen.has(label)) continue
      seen.add(label)
      await open(from)
      const card = await coverAt(kind), target = await buttonOn(card.index, label)
      if (!target) { say(`${kind} cover, ${label}`, "fail", "the button did not come back"); continue }
      const before = await state()
      await pointer([point(target.x, target.y), { type: "pause", duration: 150 }, ...press])
      await wait(6000)
      const after = await state(), miss = left(before, after)
      const moves = after.facts.slice(before.facts.length).filter(({ kind }) => kind === "navigate").length
      const did = `${after.path === before.path ? "same address" : `opened ${after.path.split(/[/?]/)[1] || "home"}`}, ${moves} navigations, ${after.queue?.videos.length ?? 0} songs in the queue`
      const nothing = after.path === before.path && !(after.queue?.videos.length > 0)
      say(`${kind} cover, ${label}`, miss ? "fail" : nothing ? "fail" : "pass", miss ? `${miss}, ${did}` : did)
    }
  }

  // YouTube Music's own Play button and the cover's link keep working.
  await open(place)
  {
    const card = await coverAt("video", 1)
    await hover(card.index)
    const play = await run(`const box = document.querySelectorAll("ytmusic-two-row-item-renderer")[arguments[0]].querySelector("ytmusic-play-button-renderer")?.getBoundingClientRect(); return box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : null`, card.index)
    const before = await state()
    if (play) await pointer([point(play.x, play.y), { type: "pause", duration: 150 }, ...press])
    const after = (await until(async () => { const now = await state(); return now.queue?.videos[now.queue.current] === card.video && now }, 10_000)) ?? (await state())
    const miss = !play ? "no Play button" : (left(before, after) ?? (after.queue?.videos[after.queue.current] === card.video ? undefined : "the song did not start"))
    say("YouTube Music's own Play button", miss ? "fail" : "pass", miss ?? "")
    // With music on, a real departure still brings up the page's own question.
    const on = await until(async () => (await state()).playing, 15_000)
    await run("setTimeout(() => location.assign('https://music.youtube.com/robots.txt'), 50)")
    await wait(3000)
    const asked = await call("GET", "/alert/text").then(() => true, () => false)
    if (asked) await call("POST", "/alert/accept")
    say("a real departure still asks", asked ? "pass" : on ? "fail" : "inconclusive", asked ? "" : on ? "no question came while music played" : "music does not play here, and the page asks only while it plays")
    // The same question from the page itself, which needs no music. Perchling must neither answer it nor hide it.
    await open(place)
    await pointer([point(2, 2), { type: "pause", duration: 50 }, ...press])
    await run("window.addEventListener('beforeunload', event => event.preventDefault()); setTimeout(() => location.assign('https://music.youtube.com/robots.txt'), 50)")
    const own = await until(() => call("GET", "/alert/text").then(() => true, () => false), 5000)
    if (own) await call("POST", "/alert/accept")
    say("a page that asks before it leaves still asks", own ? "pass" : "fail", own ? "" : "no question came")
  }
  await open("/")
  {
    const card = await coverAt("list")
    const link = await run(`const link = document.querySelectorAll("ytmusic-two-row-item-renderer")[arguments[0]].querySelector(".title a, a[href]"); link.scrollIntoView({ block: "center", inline: "center", behavior: "instant" }); const box = link.getBoundingClientRect(); return { x: box.x + Math.min(20, box.width / 2), y: box.y + box.height / 2 }`, card.index)
    await wait(400)
    const before = await state()
    await pointer([point(link.x, link.y), { type: "pause", duration: 150 }, ...press])
    const moved = await until(async () => (await state()).path !== before.path, 10_000)
    const miss = left(before, await state()) ?? (moved ? undefined : "the link opened nothing")
    say("the cover's own link", miss ? "fail" : "pass", miss ?? "")
  }
  failed = results.some(({ result }) => result === "fail")
  // Paths and answer codes only. A machine YouTube refuses shows here as codes other than 200.
  await open("/")
  console.log(`NOTE         YouTube's own requests: ${await run("return sessionStorage.getItem('fixtureNet')")}`)
} catch (error) {
  console.log(`STOPPED      ${error.message}`)
} finally {
  if (session) await call("DELETE", "").catch(() => {})
  gecko.kill()
  await rm(folder, { recursive: true, force: true }).catch(() => {})
}
console.log(`${results.filter(({ result }) => result === "pass").length} pass, ${results.filter(({ result }) => result === "fail").length} fail, ${results.filter(({ result }) => result === "inconclusive").length} inconclusive`)
process.exit(failed ? 1 : 0)
