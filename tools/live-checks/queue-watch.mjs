import { execFileSync } from "node:child_process"

export const script = execFileSync("bun", ["build", "tools/live-checks/playing-queue-page.js"], { encoding: "utf8" })

export async function playWatchPage(page) {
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
}

export async function playerState(page) {
  return page
    .evaluate(() => {
      const player = document.querySelector("#movie_player")
      const media = player?.querySelector("video")
      return {
        watch: location.origin === "https://www.youtube.com" && location.pathname === "/watch",
        signedOut: window.ytcfg?.get("LOGGED_IN") === false,
        initialStatus: window.ytInitialPlayerResponse?.playabilityStatus?.status,
        status: player?.getPlayerResponse?.()?.playabilityStatus?.status,
        playerState: player?.getPlayerState?.(),
        seconds: media?.currentTime,
        paused: media?.paused,
        ad: player?.classList.contains("ad-showing"),
        waitingForNext: typeof window.nextInQueue === "function",
        playbackEvents: window.playbackEvents
      }
    })
    .catch(() => null)
}
