import type { Job, StreamDataById } from "../../src/shared/contracts"
import { createLiveMusicJobs } from "../../src/page/adapters/live-music-jobs"
import { createLiveMusicReads } from "../../src/page/adapters/live-music-reads"
import { createLiveWwwJobs } from "../../src/page/adapters/live-www-jobs"
import { createLiveWwwReads } from "../../src/page/adapters/live-www-reads"
import { composeGateway } from "../../src/page/compose"
import { createLiveMusicPage } from "../../src/page/adapters/live-music"
import { parseQueueSnapshot } from "../../src/page/parsers/music-queue"

/**
 * The browser watch bundles this file and runs it in the live page, beside the built extension. It holds the product's own page
 * code on the live page, because the extension's own copy answers only the extension.
 */
const music = location.hostname === "music.youtube.com"
const reads = (music ? createLiveMusicReads : createLiveWwwReads)({ window, document, browser: "chrome" })
const gateway = composeGateway(reads.gateway, (music ? createLiveMusicJobs : createLiveWwwJobs)({ window, document, reads: reads.gateway }))
const seen: { [S in keyof StreamDataById]: StreamDataById[S][] } = { nav: [], player: [], nowPlaying: [], queue: [] }
if (music) {
  gateway.watch("nowPlaying", data => seen.nowPlaying.push(data))
  gateway.watch("queue", data => seen.queue.push(data))
} else {
  gateway.watch("nav", data => seen.nav.push(data))
  gateway.watch("player", data => seen.player.push(data))
}
const watching = {
  account: gateway.account,
  seen,
  run: (job: Job) => gateway.run(job),
  /** What the product reads from the first visible card, beside the video that card links to. */
  card: async (selector: string) => {
    const target = [...document.querySelectorAll(selector)].find(node => node.getClientRects().length > 0)
    if (!target) return undefined
    const link = target.querySelector<HTMLAnchorElement>("a[href*='/watch?'], a[href*='/shorts/']")
    const url = link && new URL(link.href)
    const read = await gateway.run({ kind: "videoInfo" }, { target })
    return { linked: url && (url.searchParams.get("v") ?? url.pathname.split("/")[2]), video: read.ok ? read.data.videoId : undefined }
  },
  probe: async () => Object.fromEntries((await gateway.probe()).entries.map(({ id, present }) => [id, present])),
  /** YouTube Music's queue: its entries' own IDs and their videos in order, and which one plays. Undefined when the product can't read it. */
  queue: () => {
    const page = createLiveMusicPage({ window, document })
    const snapshot = parseQueueSnapshot(page.items(), page.current())
    return snapshot && { ids: snapshot.entries.map(entry => entry.id), videos: snapshot.entries.map(entry => String(entry.videoId)), current: snapshot.current }
  }
}
export type Watching = typeof watching
declare global {
  interface Window {
    pageCheck: Watching
  }
}
window.pageCheck = watching
