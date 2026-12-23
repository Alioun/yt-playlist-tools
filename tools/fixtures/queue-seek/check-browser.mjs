import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { chromium, firefox } from "playwright"

const script = execFileSync("bun", ["build", "tools/fixtures/queue-seek/media.mjs"], { encoding: "utf8" })
const watch = "https://www.youtube.com/watch?v=queueVideoA&list=TLPQtest"
for (const engine of [firefox, chromium]) {
  const browser = await engine.launch({ headless: true })
  try {
    const context = await browser.newContext({ serviceWorkers: "block" })
    await context.route("**/*", route => {
      if (route.request().url() !== watch) return route.abort()
      return route.fulfill({
        contentType: "text/html",
        body: `<div id="movie_player"><video class="html5-main-video" preload="auto"></video></div><script>${script}</script>`
      })
    })
    for (const scenario of ["restore", "newer", "changed", "order", "grant", "navigate", "cancel", "unreachable", "autoplay"]) {
      const page = await context.newPage()
      page.setDefaultTimeout(10_000)
      await page.goto(watch + "#" + scenario)
      await page.waitForFunction(() => window.mediaOutcome)
      const result = await page.evaluate(() => window.mediaOutcome)
      const restored = scenario === "restore"
      const time = restored ? 30.125 : scenario === "newer" ? 9 : 0
      assert.deepEqual(result, { restored, time, seeks: time ? 1 : 0, paused: true, played: 0, playback: [] }, scenario)
      console.log(engine.name(), scenario, result)
      await page.close()
    }
  } finally {
    await browser.close()
  }
}
