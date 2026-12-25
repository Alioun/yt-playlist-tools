import assert from "node:assert/strict"
import { once } from "node:events"
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { chromium, firefox } from "playwright"

const html = await readFile(new URL("site.html", import.meta.url), "utf8")
const [engines = "chromium,firefox", shots, only] = process.argv.slice(2)
const testAccount = "synthetic-test-account"
const foreign = "PLsomebodyelseslist0"
const confirm = "This is my test account"
const channel = "UC" + "a".repeat(22)
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

const lockup = (contentId, title) => ({
  contentId,
  contentType: "LOCKUP_CONTENT_TYPE_PLAYLIST",
  metadata: { lockupMetadataViewModel: { title: { content: title }, menuButton: { deletePlaylistEndpoint: { playlistId: contentId } } } }
})

/** YouTube's half that outlives a page: the account, its playlists and every write that arrived. */
function fakeYouTube() {
  let serial = 0
  const next = prefix => prefix + String(++serial).padStart(12, "0")
  const kept = [{ videoId: "synthkeep01", setVideoId: "KEEP" }]
  const site = {
    account: testAccount,
    playlists: new Map([[foreign, { title: "Somebody else's list", entries: [...kept] }]]),
    writes: [],
    watched: [],
    created: [],
    /** Runs once a playlist exists, before its answer leaves. */
    onCreate: () => {}
  }
  function edit({ playlistId, actions }) {
    const list = site.playlists.get(playlistId)
    if (!list) return { status: "STATUS_PLAYLIST_NOT_FOUND" }
    const results = []
    for (const { action, addedVideoId, setVideoId, removedVideoId } of actions) {
      if (action === "ACTION_ADD_VIDEO") {
        if (addedVideoId === "XqZsoesa55w") return { status: "STATUS_VIDEO_UNAVAILABLE" }
        if (list.entries.some(entry => entry.videoId === addedVideoId)) return { status: "STATUS_VIDEO_ALREADY_IN_PLAYLIST" }
        const entry = { videoId: addedVideoId, setVideoId: next("SET") }
        list.entries.push(entry)
        results.push({ playlistEditVideoAddedResultData: entry })
      } else {
        list.entries = list.entries.filter(entry => entry.setVideoId !== setVideoId && entry.videoId !== removedVideoId)
        results.push({ playlistEditVideoRemovedResultData: { setVideoId } })
      }
    }
    return { status: "STATUS_SUCCEEDED", playlistEditResults: results }
  }
  function answer(path, body) {
    const rows = [...site.playlists]
    switch (path) {
      case "account/account_menu":
        return { accountHeaderRenderer: { accountName: "Synthetic tester", channelHandle: "@synthetic-tester" } }
      case "playlist/get_add_to_playlist":
        return {
          contents: [
            {
              addToPlaylistRenderer: {
                playlists: [["WL", { title: "Watch later", entries: [] }], ...rows].map(([playlistId, { title, entries }]) => ({
                  playlistAddToOptionRenderer: {
                    playlistId,
                    title: { simpleText: title },
                    privacy: "PRIVATE",
                    containsSelectedVideos: entries.some(entry => entry.videoId === body.videoIds[0]) ? "ALL" : "NONE"
                  }
                }))
              }
            }
          ]
        }
      case "browse":
        if (body.browseId === channel) return { metadata: { channelMetadataRenderer: { title: "Test channel", externalId: channel } } }
        return {
          contents: {
            twoColumnBrowseResultsRenderer: {
              tabs: [{ tabRenderer: { content: { richGridRenderer: { contents: rows.map(([id, { title }]) => ({ richItemRenderer: { content: { lockupViewModel: lockup(id, title) } } })) } } } }]
            }
          }
        }
      case "navigation/resolve_url":
        return { endpoint: { browseEndpoint: { browseId: channel }, commandMetadata: { webCommandMetadata: { webPageType: "WEB_PAGE_TYPE_CHANNEL" } } } }
      case "next":
        return { videoOwnerRenderer: { title: { simpleText: "Test channel" }, navigationEndpoint: { browseEndpoint: { browseId: channel } } } }
      case "playlist/create": {
        const playlistId = next("PLsynthetic")
        site.playlists.set(playlistId, { title: body.title, entries: [] })
        site.created.push(playlistId)
        return { status: "STATUS_SUCCEEDED", playlistId }
      }
      case "playlist/delete":
        return { status: site.playlists.delete(body.playlistId) ? "STATUS_SUCCEEDED" : "STATUS_PLAYLIST_NOT_FOUND" }
      case "browse/edit_playlist":
        return edit(body)
      default:
        return { error: { code: 404 } }
    }
  }
  return Object.assign(site, {
    async route(route) {
      const request = route.request()
      const url = new URL(request.url())
      if (!["www.youtube.com", "music.youtube.com"].includes(url.hostname)) return route.abort()
      if (request.isNavigationRequest() && url.pathname !== "/") site.watched.push(url.pathname)
      if (request.isNavigationRequest()) return route.fulfill({ contentType: "text/html", body: html.replace("{{session}}", JSON.stringify({ account: site.account }).replaceAll('"', '\\"')) })
      if (!url.pathname.startsWith("/youtubei/v1/")) return route.abort()
      const path = url.pathname.slice("/youtubei/v1/".length)
      const { context: _context, ...body } = request.postDataJSON()
      if (/create|delete|edit/.test(path)) site.writes.push({ path, ...body })
      const account = site.account
      const data = answer(path, body)
      if (path === "playlist/create") site.onCreate()
      return route.fulfill({ json: { responseContext: { mainAppWebResponseContext: { datasyncId: account } }, ...data } })
    },
    /** What holds after every scenario: writes hit only this run's private playlists, and each was deleted once. */
    assertSafe() {
      for (const write of site.writes) {
        if (write.path === "playlist/create") {
          assert.equal(write.privacyStatus, "PRIVATE")
          assert.match(write.title, /^Perchling live check [0-9a-f]{8}, safe to delete$/)
        } else assert.ok(site.created.includes(write.playlistId), "a write left the run's playlists")
      }
      assert.deepEqual(site.playlists.get(foreign)?.entries, kept)
      const deletes = site.writes.filter(write => write.path === "playlist/delete").map(write => write.playlistId)
      assert.equal(new Set(deletes).size, deletes.length, "a delete was sent twice")
    }
  })
}

/** Runs in the live-check page. Presses the named button, or just reads the page. */
function act(name) {
  const named = [...document.querySelectorAll("button")].filter(button => !button.disabled)
  if (name) named.find(button => button.textContent.trim() === name).click()
  return {
    text: document.querySelector("#app").innerText,
    buttons: named.map(button => button.textContent.trim()),
    rows: Object.fromEntries([...document.querySelectorAll("[data-check]")].map(row => [row.dataset.check, row.dataset.status]))
  }
}

/** Playwright can't automate Firefox's extension pages, so a script in the installed copy asks this server what to press. */
async function remoteControl(path) {
  const calls = []
  let waiting
  let settle
  const pump = () => {
    if (!waiting || !calls.length) return
    const { name, done } = calls.shift()
    settle = done
    waiting.end(JSON.stringify({ name }))
    waiting = undefined
  }
  const server = createServer(async (request, response) => {
    let body = ""
    for await (const chunk of request) body += chunk
    response.setHeader("Access-Control-Allow-Origin", "*")
    if (body) settle(JSON.parse(body))
    waiting = response
    pump()
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const manifestFile = join(path, "manifest.json")
  const manifest = JSON.parse(await readFile(manifestFile, "utf8"))
  // Firefox's default policy would turn the address of this server into an https one.
  Object.assign(manifest, { background: { scripts: ["fixture-open.js"] }, content_security_policy: { extension_pages: "script-src 'self'" } })
  await writeFile(manifestFile, JSON.stringify(manifest))
  await writeFile(join(path, "fixture-open.js"), 'browser.tabs.create({ url: "livecheck.html" })')
  const page = join(path, "livecheck.html")
  await writeFile(page, (await readFile(page, "utf8")).replace("</body>", '<script defer src="fixture.js"></script></body>'))
  await writeFile(
    join(path, "fixture.js"),
    `const act = ${act.toString()}
    // A scripted press isn't a person's, and Firefox answers the access request only for those.
    browser.permissions.request = async () => browser.permissions.contains({ origins: ["https://www.youtube.com/*", "https://music.youtube.com/*"] })
    ;(async () => {
      let body
      for (;;) {
        const { name } = await (await fetch("http://127.0.0.1:${server.address().port}/", { method: "POST", body })).json()
        body = JSON.stringify(act(name))
      }
    })()`
  )
  return {
    call: name =>
      new Promise((done, fail) => {
        const timer = setTimeout(() => fail(new Error("The page in Firefox stopped answering")), 20_000)
        calls.push({ name, done: value => (clearTimeout(timer), done(value)) })
        pump()
      }),
    close: () => {
      server.closeAllConnections()
      server.close()
    }
  }
}

async function installFirefox(profile, path) {
  const { ws_port: port } = JSON.parse(await readFile(join(profile, "WebDriverBiDiServer.json"), "utf8"))
  const socket = new WebSocket("ws://127.0.0.1:" + port + "/session")
  const signal = AbortSignal.timeout(10_000)
  async function command(id, method, params) {
    socket.send(JSON.stringify({ id, method, params }))
    const [event] = await once(socket, "message", { signal })
    assert.equal(JSON.parse(event.data).type, "success", method)
  }
  try {
    await once(socket, "open", { signal })
    await command(1, "session.new", { capabilities: {} })
    await command(2, "webExtension.install", { extensionData: { type: "path", path } })
  } finally {
    socket.close()
  }
}

/** Installs the built live check in a fresh profile and hands `work` its page. */
async function withPage(engine, site, work) {
  // Chromium needs room for its socket filename under the profile path.
  const temp = await mkdtemp(join(process.platform === "linux" ? "/tmp" : tmpdir(), "live-check-"))
  const path = join(temp, "extension")
  const profile = join(temp, "profile")
  await cp(resolve(".output/" + (engine === firefox ? "firefox" : "chrome") + "-mv3-livecheck"), path, { recursive: true })
  let context
  let remote
  try {
    if (engine === firefox) {
      remote = await remoteControl(path)
      context = await firefox.launchPersistentContext(profile, {
        headless: true,
        args: ["--remote-debugging-port=0"],
        firefoxUserPrefs: { "network.dns.localDomains": "www.youtube.com,music.youtube.com" }
      })
      await context.route("https://**/*", site.route)
      await installFirefox(profile, path)
      return await work({ press: remote.call, read: () => remote.call(), version: context.browser()?.version() })
    }
    context = await chromium.launchPersistentContext(profile, {
      channel: "chromium",
      env: { ...process.env, TMPDIR: temp },
      headless: true,
      args: ["--disable-extensions-except=" + path, "--load-extension=" + path, "--host-resolver-rules=MAP * ~NOTFOUND"]
    })
    await context.route("https://**/*", site.route)
    // The build has no background, so the browser's own extension page names the ID.
    const page = await context.newPage()
    await page.goto("chrome://extensions")
    const id = await page.evaluate(async () => (await chrome.developerPrivate.getExtensionsInfo()).find(({ name }) => name === "Perchling live check").id)
    await page.goto("chrome-extension://" + id + "/livecheck.html")
    const read = () => page.evaluate(act)
    return await work({
      read,
      async press(name) {
        await page.getByRole("button", { name, exact: true }).click()
        return read()
      },
      version: context.browser()?.version(),
      shot: name => (shots ? page.screenshot({ path: join(shots, name + ".png"), fullPage: true }) : undefined),
      agents: () => page.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts()).length)
    })
  } finally {
    await context?.close()
    remote?.close()
    await rm(temp, { recursive: true, force: true })
  }
}

async function until(page, holds, ms, missed) {
  for (const end = Date.now() + ms; ; await pause(300)) {
    const now = await page.read()
    if (holds(now)) return now
    if (Date.now() > end) throw new Error(missed + "\n" + now.text)
  }
}
const asked = page => until(page, now => now.buttons.includes(confirm), 60_000, "the page never asked for the test account")
const idle = (page, ms = 60_000) => until(page, now => !/Stop the check|Stopping…/.test(now.text), ms, "the run never ended")
const refusesExport = now => assert.ok(!now.buttons.some(name => name.startsWith("Export")), "the page offered an export")
const statuses = (rows, status) => Object.keys(rows).filter(key => rows[key] === status)

const scenarios = {
  async "signed out"(page, site) {
    site.account = null
    await page.press("Check YouTube")
    const now = await idle(page)
    assert.match(now.text, /Nobody is signed in/)
    assert.deepEqual(statuses(now.rows, "pass"), [])
    assert.deepEqual(site.writes, [])
    refusesExport(now)
  },
  async "stopped at the question"(page, site) {
    await page.press("Check YouTube")
    const question = await asked(page)
    assert.match(question.text, /Signed in as Synthetic tester \(@synthetic-tester\)/)
    assert.deepEqual(site.watched, [], "a video opened before the answer")
    assert.deepEqual(site.writes, [])
    await page.shot?.("question")
    await page.press("Stop the check")
    const now = await idle(page)
    assert.match(now.text, /Stopped before any write/)
    assert.deepEqual(site.writes, [])
    refusesExport(now)
  },
  async "YouTube"(page, site) {
    await page.press("Check YouTube")
    await asked(page)
    await page.press(confirm)
    const now = await idle(page, 180_000)
    await page.shot?.("youtube")
    console.log(JSON.stringify({ failed: statuses(now.rows, "fail"), notRun: statuses(now.rows, "not run") }))
    // Every route of every job, and every full check, on a site that answers them all.
    assert.ok(Object.keys(now.rows).length > 30)
    assert.deepEqual(statuses(now.rows, "pass"), Object.keys(now.rows))
    assert.deepEqual([...site.playlists.keys()], [foreign])
    refusesExport(now)
    if (page.agents) assert.equal(await page.agents(), 0, "the agent stayed registered")
  },
  async "account switch on YouTube Music"(page, site) {
    site.onCreate = () => (site.account = "another-synthetic-account")
    await page.press("Check YouTube Music")
    await asked(page)
    await page.press(confirm)
    const now = await idle(page, 90_000)
    await page.shot?.("switched")
    assert.match(now.text, /The signed-in account changed during the run/)
    assert.equal(now.rows.cleanup, "fail")
    assert.match(now.text, /Sign in to the test account again/)
    assert.equal(site.writes.length, 1, "nothing was written after the switch")
    assert.equal(site.playlists.size, 2)
    site.account = testAccount
    site.onCreate = () => {}
    await page.press("Finish cleanup")
    await asked(page)
    await page.press(confirm)
    const done = await idle(page)
    assert.match(done.text, /The cleanup is done/)
    assert.deepEqual([...site.playlists.keys()], [foreign])
    refusesExport(done)
  }
}

await Promise.all(
  [chromium, firefox]
    .filter(engine => engines.split(",").includes(engine.name()))
    .flatMap(engine =>
      Object.entries(scenarios)
        .filter(([name]) => !only || name === only)
        .map(async ([name, scenario]) => {
          // Each scenario has its own profile and its own YouTube.
          const site = fakeYouTube()
          const start = Date.now()
          try {
            await withPage(engine, site, async page => {
              await scenario(page, site)
              console.log("PASS", engine.name(), page.version, name, Math.round((Date.now() - start) / 1000) + " s")
            })
            site.assertSafe()
          } catch (error) {
            console.error("FAIL", engine.name(), name, error.message)
            process.exitCode = 1
          }
        })
    )
)
