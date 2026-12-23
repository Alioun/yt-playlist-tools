// Run with remote-job -- node tools/live-checks/playing-queue.mjs after installing Playwright browsers.
import { execFileSync } from "node:child_process"
import { chromium, firefox } from "playwright"

const script = execFileSync("bun", ["build", "tools/live-checks/playing-queue-page.js"], { encoding: "utf8" })
for (const engine of [chromium, firefox]) {
  const browser = await engine.launch()
  try {
    for (const repeat of [false, true]) {
      const page = await browser.newPage({ locale: "en-US" })
      try {
        await page.addInitScript(() =>
          document.addEventListener(
            "yt-navigate-finish",
            e => {
              window.lastNavigation = e.detail
            },
            true
          )
        )
        await page.goto("https://www.youtube.com/watch?v=aqz-KE-bpKQ", { waitUntil: "domcontentloaded" })
        if (["www.youtube.com", "consent.youtube.com"].includes(new URL(page.url()).hostname)) {
          const reject = page.getByRole("button", { name: "Reject all", exact: true }).first()
          if (
            await reject.waitFor({ timeout: 4000 }).then(
              () => true,
              () => false
            )
          )
            await reject.click()
        }
        await page.waitForFunction(() => window.ytInitialPlayerResponse?.playabilityStatus && document.querySelector("#movie_player")?.playVideo)
        await page.evaluate(() => {
          const status = window.ytInitialPlayerResponse.playabilityStatus.status
          if (status === "LOGIN_REQUIRED") throw Error("YouTube requires sign-in before playback")
          if (status !== "OK" || window.ytcfg?.get("LOGGED_IN") !== false) throw Error("No playable signed-out video")
          const player = document.querySelector("#movie_player")
          if (player.getPlayerState() !== 1) player.playVideo()
        })
        await page.waitForFunction(() => document.querySelector("#movie_player")?.getPlayerState?.() === 1 && document.querySelector("#movie_player video")?.currentTime > 2)
        await page.evaluate(script)
        const times = await page.evaluate(args => window.checkQueue(...args), [engine === chromium ? "chrome" : "firefox", repeat])
        await page.waitForFunction(() => window.nextInQueue(), undefined, { polling: 250, timeout: 15000 })
        console.log(engine.name(), { repeat, ...times, next: true })
      } catch (error) {
        process.exitCode = 1
        const state = await page
          .evaluate(() => ({
            watch: location.pathname === "/watch",
            signedOut: window.ytcfg?.get("LOGGED_IN") === false,
            playing: document.querySelector("#movie_player")?.getPlayerState?.() === 1,
            ad: document.querySelector("#movie_player")?.classList.contains("ad-showing"),
            waitingForNext: typeof window.nextInQueue === "function"
          }))
          .catch(() => null)
        console.error(engine.name(), { repeat, error: error.message.split("\n")[0], state })
      } finally {
        await page.close()
      }
    }
  } finally {
    await browser.close()
  }
}
