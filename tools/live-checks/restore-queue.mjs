// Run with remote-job -- node tools/live-checks/restore-queue.mjs after installing Playwright Chromium.
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { chromium } from "playwright"
import { playWatchPage, playerState, script } from "./queue-watch.mjs"

const profile = await mkdtemp(join(tmpdir(), "queue-restore-"))
const observer = resolve("tools/live-checks/restore-observer")
const launch = (...args) =>
  chromium.launchPersistentContext(profile, {
    channel: "chromium",
    locale: "en-US",
    args: [`--disable-extensions-except=${observer}`, `--load-extension=${observer}`, ...args]
  })

let context
let page
let stage = "prepare"
try {
  context = await launch()
  page = context.pages()[0]
  await playWatchPage(page)
  const saved = await page.evaluate(() => window.checkQueue("chrome", false, true))
  const before = await playerState(page)
  if (!before?.playbackEvents?.includes("playing") || !before.paused || saved.current.seconds <= 0) throw Error("Missing paused checkpoint or playback observer")
  console.log("Saved", { count: saved.order.length, index: saved.current.index, seconds: saved.current.seconds })
  await context.close()

  stage = "native restart"
  context = await launch("--restore-last-session")
  const watch = tab => tab.url().startsWith("https://www.youtube.com/watch?")
  page = context.pages().find(watch) ?? (await context.waitForEvent("page", { predicate: watch, timeout: 15000 }))
  stage = "read restored tab"
  await page.waitForFunction(() => window.ytInitialPlayerResponse?.playabilityStatus && document.querySelector("#movie_player")?.getPlayerState)
  await page.evaluate(script)
  await page
    .waitForFunction(saved => window.readRestoredQueue(saved).then(result => result.matches || window.playbackEvents?.length), saved, { polling: 250, timeout: 10000 })
    .catch(error => {
      if (error.name !== "TimeoutError") throw error
    })
  await page.waitForTimeout(1500)
  const restored = await page.evaluate(saved => window.readRestoredQueue(saved), saved)
  const state = await playerState(page)
  console.log("Restored", { ...restored, state })
  if (!restored.matches || context.pages().filter(watch).length !== 1 || !state?.paused || state.playbackEvents?.length !== 0 || state.seconds !== saved.current.seconds) {
    throw Error("The browser did not restore one matching paused queue without playback")
  }
} catch (error) {
  console.error(stage, error.message.split("\n")[0], page && !page.isClosed() ? await playerState(page) : null)
  process.exitCode = 1
} finally {
  await context?.close()
  await rm(profile, { recursive: true, force: true })
}
