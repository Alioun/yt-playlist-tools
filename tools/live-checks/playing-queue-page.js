import { createLiveWwwReads } from "../../src/page/adapters/live-www-reads"
import { createLiveWwwJobs } from "../../src/page/adapters/live-www-jobs"
import { sameCopy } from "../../src/shared/contracts/queue-copy"

function queueJobs(browser) {
  if (location.origin !== "https://www.youtube.com" || window.ytcfg?.get("LOGGED_IN") !== false) throw Error("Expected a signed-out watch page")
  const { gateway: reads } = createLiveWwwReads({ window, document, browser, bindings: { navigation: { read: () => window.lastNavigation } } })
  const jobs = createLiveWwwJobs({ window, document, reads })
  return operation => jobs.run({ kind: "playingQueue", operation })
}

window.checkQueue = async (browser, repeat, stopPaused = false) => {
  const run = queueJobs(browser)
  const before = await run({ kind: "inspect" })
  const watch = before.data?.standalone
  if (!watch) throw Error("No eligible signed-out watch player")
  const media = document.querySelector("#movie_player video")
  const player = document.querySelector("#movie_player")
  const events = []
  for (const name of ["play", "playing", "pause", "loadstart", "emptied", "ended", "seeking", "seeked", "yt-navigate-start"]) {
    window.addEventListener(name, () => events.push(name), true)
  }
  const videoId = repeat ? watch.videoId : "M7lc1UVf-VE"
  const start = media.currentTime
  const t = performance.now()
  const result = await run({ kind: "create", current: watch.videoId, player: watch.player, videoId, allow: repeat ? "now" : null })
  if (result.data?.kind !== "observed") throw Error("Missing queue readback")
  await new Promise(resolve => setTimeout(resolve, 1500))
  const elapsed = (performance.now() - t) / 1000
  const advanced = media.currentTime - start
  if (events.length || media.paused || media !== player.querySelector("video") || advanced <= 0 || Math.abs(advanced - elapsed) > 0.5) throw Error("Playback changed during queue creation")
  player.pauseVideo()
  await new Promise(resolve => setTimeout(resolve, 500))
  const inspect = async () => (await run({ kind: "inspect", checkpoint: true })).data?.queue
  const paused = await inspect()
  const copy = paused?.checkpoint
  if (
    !copy ||
    paused.playing ||
    paused.listId !== result.data.listId ||
    copy.order.length !== 2 ||
    copy.order[0] !== watch.videoId ||
    copy.order[1] !== videoId ||
    copy.current?.index !== 0 ||
    copy.current.seconds !== player.getCurrentTime() ||
    !media.paused ||
    events.join() !== "pause"
  )
    throw Error("Paused checkpoint changed")
  if (stopPaused) return copy
  player.nextVideo()
  window.nextInQueue = async () => {
    const next = await inspect()
    return next?.playing && next.listId === paused.listId && next.videoId === videoId && next.checkpoint?.current?.index === 1
  }
  return { elapsed, advanced }
}

window.readRestoredQueue = async saved => {
  const queue = (await queueJobs("chrome")({ kind: "inspect", checkpoint: true })).data?.queue
  const copy = queue?.checkpoint
  return {
    count: copy?.order.length,
    index: copy?.current?.index,
    seconds: copy?.current?.seconds,
    matches: !!copy && !queue.playing && sameCopy(copy, saved)
  }
}
