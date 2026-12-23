// Run with remote-job -- node tools/live-checks/playing-queue.mjs after installing Playwright browsers.
import { chromium, firefox } from "playwright"
import { playWatchPage, playerState } from "./queue-watch.mjs"

browsers: for (const engine of [chromium, firefox]) {
  const browser = await engine.launch()
  try {
    for (const repeat of [false, true]) {
      const page = await browser.newPage({ locale: "en-US" })
      try {
        await page.addInitScript({ path: "tools/live-checks/restore-observer/observe.js" })
        await playWatchPage(page)
        const times = await page.evaluate(args => window.checkQueue(...args), [engine === chromium ? "chrome" : "firefox", repeat])
        await page.waitForFunction(() => window.nextInQueue(), undefined, { polling: 250, timeout: 15000 })
        console.log(engine.name(), { repeat, ...times, next: true })
      } catch (error) {
        process.exitCode = 1
        const state = await playerState(page)
        console.error(engine.name(), { repeat, error: error.message.split("\n")[0], state })
        if (!state?.watch || !state.signedOut || state.initialStatus !== "OK" || state.status === "LOGIN_REQUIRED") break browsers
      } finally {
        await page.close()
      }
    }
  } finally {
    await browser.close()
  }
}
