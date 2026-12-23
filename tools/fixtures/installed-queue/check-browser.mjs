import { once } from "node:events"
import assert from "node:assert/strict"
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { chromium, firefox } from "playwright"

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

const html = await readFile(new URL("site.html", import.meta.url), "utf8")
const first = "https://www.youtube.com/watch?v=synthetic01&list=TLPQsyntheticA"
const second = "https://www.youtube.com/watch?v=synthetic02&list=TLPQsyntheticB"
const setup = "https://setup.invalid/"

async function status(context, name) {
  // Chromium can open the marker before launchPersistentContext returns.
  const deadline = AbortSignal.timeout(8000)
  while (!deadline.aborted) {
    const page = context.pages().find(p => p.url().startsWith(setup))
    if (page) {
      if (name === "erased" && page.url() === setup + "erased-with-activity") {
        console.warn("Queue activity reached the extension after disable, storage stayed empty")
        return page
      }
      assert.equal(page.url(), setup + name)
      return page
    }
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  throw Error("Missing extension status " + name)
}

async function addToSecond(source) {
  await source.bringToFront()
  const confirmation = source.getByText("Added to queue", { exact: true })
  await confirmation.waitFor({ state: "hidden" })
  await source.locator("pp-watch-button button").click()
  const menu = source.locator("pp-watch-menu")
  await menu.getByRole("menuitem", { name: "Add to playing queue", exact: true }).click()
  await menu.getByRole("menuitem", { name: /First track · Playing/ }).waitFor()
  await menu.getByRole("menuitem", { name: /Second track · Playing/ }).click()
  await confirmation.waitFor()
}

async function exercise(context, marker) {
  const source = await context.newPage()
  const destination = await context.newPage()
  await source.goto(first)
  await destination.goto(second)
  await destination.locator("pp-watch-button button").waitFor()
  await addToSecond(source)
  const unchanged = { playback: [], index: 0, time: 15, paused: false }
  assert.equal(source.url(), first)
  assert.equal(destination.url(), second)
  assert.deepEqual(await source.evaluate(() => window.snapshot()), { ...unchanged, commands: [], order: ["synthetic01"] })
  assert.deepEqual(await destination.evaluate(() => window.snapshot()), {
    ...unchanged,
    commands: [{ playlistId: "TLPQsyntheticB", actions: [{ action: "ACTION_ADD_VIDEO", addedVideoId: "synthetic01" }] }],
    order: ["synthetic02", "synthetic01"]
  })
  await marker.close()
  const off = await status(context, "off")
  console.log("PASS: chose second queue, appended once, playback unchanged, saving off")
  await off.close()
  const enabled = await status(context, "enabled")
  await destination.evaluate(() => window.prepareQueue())
  await addToSecond(source)
  await enabled.close()
  const saved = await status(context, "saved")
  await destination.evaluate(() => window.mediaEvent("pause", 29))
  await saved.close()
  const paused = await status(context, "paused")
  await destination.evaluate(() => window.mediaEvent("seeked", 63.25))
  await paused.close()
  const seeked = await status(context, "seeked")
  await source.bringToFront()
  await source.evaluate(() => window.prepareNativeEdit())
  await source.getByRole("button", { name: "Add to queue", exact: true }).click()
  await seeked.close()
  const edited = await status(context, "edited")
  assert.deepEqual(await source.evaluate(() => window.snapshot()), { commands: [], playback: [], index: 0, time: 41, paused: true, order: ["synthetic01", "synthetic04"] })
  await source.evaluate(() => sessionStorage.setItem("reopen", "paused"))
  await source.reload()
  await source.locator("pp-watch-button button").waitFor()
  await edited.close()
  const reopened = await status(context, "reopened")
  // A second passive position read must not claim the new document either.
  await source.evaluate(() => document.dispatchEvent(new Event("yt-playlist-data-updated")))
  await source.waitForTimeout(500)
  assert.deepEqual(await source.evaluate(() => window.snapshot()), { commands: [], playback: [], index: 0, time: 0, paused: true, order: ["synthetic01", "synthetic04"] })
  await reopened.close()
  const disabled = await status(context, "disabled")
  await source.evaluate(() => window.mediaEvent("timeupdate", 42))
  const snapshot = await destination.evaluate(() => window.snapshot())
  assert.equal(snapshot.commands.length, 2)
  assert.equal(snapshot.paused, true)
  assert.deepEqual(snapshot.playback, [])

  await destination.evaluate(() => {
    window.mediaEvent("seeked", 71)
    window.mediaEvent("timeupdate", 78)
    window.prepareQueue()
  })
  await addToSecond(source)
  await disabled.close()
  await status(context, "erased")
}

async function run(engine) {
  const temp = await mkdtemp(join(process.platform === "linux" ? "/tmp" : tmpdir(), "q-"))
  let context
  try {
    const path = join(temp, "extension")
    const profile = join(temp, "profile")
    await cp(resolve(".output/" + (engine === firefox ? "firefox" : "chrome") + "-mv3"), path, { recursive: true })
    const manifest = JSON.parse(await readFile(join(path, "manifest.json")))
    await cp(new URL("setup.js", import.meta.url), join(path, "setup.js"))
    for (const page of ["onboarding.html", "options.html"]) await writeFile(join(path, page), '<script src="setup.js"></script>')
    context = await engine.launchPersistentContext(profile, {
      headless: true,
      ...(engine === firefox
        ? {
            args: ["--remote-debugging-port=0"],
            firefoxUserPrefs: { "network.dns.localDomains": "www.youtube.com,setup.invalid" }
          }
        : {
            channel: "chromium",
            env: { ...process.env, TMPDIR: temp },
            args: ["--disable-extensions-except=" + path, "--load-extension=" + path, "--host-resolver-rules=MAP * ~NOTFOUND"]
          })
    })
    context.setDefaultTimeout(8000)
    await context.route(/^https?:/, route => {
      const url = route.request().url()
      if (url === first || url === second) return route.fulfill({ contentType: "text/html", body: html })
      if (url.startsWith(setup)) return route.fulfill({ contentType: "text/html", body: "ready" })
      return route.abort()
    })
    console.log(engine.name(), context.browser()?.version(), manifest.version)
    if (engine === firefox) await installFirefox(profile, path)
    const marker = await status(context, "ready")
    await exercise(context, marker)
    console.log("PASS: both open tabs opted in without reload, saved paused seek and native edit, disabled and stayed erased")
  } finally {
    await context?.close()
    await rm(temp, { recursive: true, force: true })
  }
}

for (const engine of [chromium, firefox]) {
  try {
    await run(engine)
  } catch (error) {
    console.error(engine.name(), error.stack?.split("\n").slice(0, 17).join("\n"))
    process.exitCode = 1
  }
}
