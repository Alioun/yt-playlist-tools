import type { Job } from "../shared/contracts"
import { createLiveMusicPage, createLiveMusicRequests } from "../page/adapters/live-music"
import { createLiveMusicReads } from "../page/adapters/live-music-reads"
import { createLiveWwwRequests } from "../page/adapters/live-www"
import { createLiveWwwQueue } from "../page/adapters/live-www-queue"
import { createLiveWwwReads } from "../page/adapters/live-www-reads"
import { readLiveAccountMenu } from "../page/adapters/live-account-menu"
import { createWwwResolver } from "../page/adapters/www-resolver"
import { composeGateway } from "../page/compose"
import { createAccountGuard } from "../page/gateway/account"
import { musicGateway } from "../page/gateway/music"
import { accountLabelRoute } from "../page/gateway/port"
import type { GatewayRequestPort } from "../page/gateway/port"
import { queueList } from "../page/gateway/requests"
import { wwwGateway } from "../page/gateway/www"
import { createJobsGateway } from "../page/jobs-gateway"
import { targetRenderers } from "../page/live-reads"
import { parseQueueSnapshot } from "../page/parsers/music-queue"
import { answerFailure } from "../page/parsers/playlists"
import { field } from "../page/read-parsers"
import { musicRoutes } from "../page/routes/music"
import { wwwRoutes } from "../page/routes/www"
import type { Platform } from "../shared/platform"
import type { Answers, Ask, Envelope, LikeStatus, Reply, Song } from "./command"
import { askEvent } from "./command"
import { gateMusicPage, gateRequests, gateWwwQueue } from "./gate"
import type { Turn } from "./gate"
import { songItem, songLike } from "./song"

const accountButtons = "#avatar-btn, ytmusic-settings-button button, ytmusic-settings-button tp-yt-paper-icon-button"
const popups =
  "ytd-popup-container > *, ytmusic-popup-container > *, yt-notification-action-renderer, ytmusic-notification-action-renderer, ytmusic-notification-text-renderer, tp-yt-paper-toast, snackbar-container > *"
/**
 * These open a menu, or show YouTube Music's own toast, which stands in for ours (YM-LIKE-7, YM-MORE-3).
 * A page read sends nothing, and the check opens YouTube's account menu itself for one.
 */
const noisyJobs: readonly Job["kind"][] = ["openCardMenu", "like", "library"]
/** A toast can follow the answer, and stays for seconds. */
const noiseTail = 1_000
const noiseStep = 200
const answerLimit = 15_000

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
const invoke = (receiver: unknown, name: string): unknown => {
  const method = field(receiver, name)
  return typeof method === "function" ? Reflect.apply(method, receiver, []) : undefined
}

function createLive(win: Window, doc: Document, browser: Platform["browser"]) {
  const music = win.location.hostname === "music.youtube.com"
  const reads = (music ? createLiveMusicReads : createLiveWwwReads)({ window: win, document: doc, browser })
  const { account, page } = reads.gateway
  // YouTube writes its config while the page loads. Until it names the account, the page isn't ready.
  if (!account) {
    reads.dispose()
    return undefined
  }
  const turn: Turn = { job: null, route: null, grant: { playlists: [], title: null, song: null }, sent: false }
  const resolver = createWwwResolver(win)
  const musicPage = createLiveMusicPage({ window: win, document: doc })
  const original = new Set<string>()
  const table = music ? musicRoutes : wwwRoutes
  const requests: GatewayRequestPort = gateRequests(
    music ? createLiveMusicRequests({ window: win, document: doc }) : createLiveWwwRequests({ window: win, document: doc, page, resolver }),
    table,
    () => turn
  )
  const wwwQueue = gateWwwQueue(createLiveWwwQueue({ window: win, document: doc, resolver }))
  const site = music ? musicGateway(gateMusicPage(musicPage, musicRoutes, () => turn, original)) : wwwGateway(wwwQueue)
  const jobs = createJobsGateway({
    site,
    reads: reads.gateway,
    requests,
    accountMenu: () => (turn.route && turn.route !== accountLabelRoute.id ? undefined : readLiveAccountMenu(doc))
  })
  const live = { music, account, page, turn, requests, musicPage, wwwQueue, original, gateway: composeGateway(reads.gateway, jobs), player: undefined as unknown }
  // The stream only follows YouTube's events, so it runs from the start of the page.
  if (!music)
    live.gateway.watch("player", data => {
      live.player = data
    })
  return live
}
type Live = NonNullable<ReturnType<typeof createLive>>

/**
 * The live check's half inside YouTube. It holds the product's own gateway on the live adapters, behind the gate that
 * forces a route and confines writes. It does nothing until the live-check page asks.
 */
export function startAgent(win: Window, doc: Document, browser: Platform["browser"]): void {
  const id = win.crypto.randomUUID()
  let live: Live | undefined
  let chosen: Element | undefined
  const visible = (selector = popups) =>
    new Set([...doc.querySelectorAll(selector)].filter(node => node.getClientRects().length > 0 && node.checkVisibility({ opacityProperty: true, visibilityProperty: true })))

  async function listening<T>(work: () => Promise<T>): Promise<{ value: T; noise: boolean }> {
    const before = visible()
    let noise = false
    let end = Infinity
    const watcher = (async () => {
      do {
        await sleep(noiseStep)
        noise ||= [...visible()].some(node => !before.has(node))
      } while (Date.now() < end)
    })()
    // The gateway answers every failure as a value, and `reply` turns a throw into an error.
    const value = await work().finally(() => (end = Date.now() + noiseTail))
    await watcher
    return { value, noise }
  }

  function snapshot(at: Live) {
    return parseQueueSnapshot(at.musicPage.items(), at.musicPage.current())
  }
  const readItem = async (at: Live, videoId: string) => songItem(await at.musicPage.fetchQueue({ videoIds: [videoId] }), videoId)
  async function readLike(at: Live, videoId: string): Promise<LikeStatus | undefined> {
    const guard = createAccountGuard(at.page, at.account)
    const spec = { path: "next" as const, body: { videoId }, endpoint: { watchEndpoint: { videoId } } }
    const dispatch = await at.requests.send("music", spec, { check: () => guard.check(true), notice() {}, observe() {} })
    const answer = dispatch.kind === "pending" ? await Promise.race([dispatch.answer.catch(() => undefined), sleep(answerLimit)]) : undefined
    return songLike(answer ? answer.body : undefined)
  }
  async function song(at: Live, videoId: string): Promise<Song | null> {
    const [info, like] = await Promise.all([readItem(at, videoId), readLike(at, videoId)])
    return like && info?.endpoints.library ? { like, inLibrary: info.endpoints.library.inLibrary } : null
  }

  const handlers: { [K in Exclude<Ask["do"], "status">]: (at: Live, ask: Extract<Ask, { do: K }>) => Promise<Answers[K]> | Answers[K] } = {
    async job(at, { job, route, chosen: onChosen }) {
      Object.assign(at.turn, { job, route: route ?? null })
      if (at.music && !at.original.size && job.kind.startsWith("queue")) for (const entry of snapshot(at)?.entries ?? []) at.original.add(String(entry.id))
      const target = onChosen ? chosen : undefined
      const { value, noise } = await listening(() => at.gateway.run(job, target ? { target } : undefined))
      return { result: value, sent: at.turn.sent, noise: noise && !noisyJobs.includes(job.kind) && !route?.startsWith("page-read.") }
    },
    async choose(at, { videoId }) {
      for (const node of doc.querySelectorAll(targetRenderers)) {
        if (!node.getClientRects().length) continue
        const result = await at.gateway.run({ kind: at.music ? "itemInfo" : "videoInfo" }, { target: node })
        const data = result.ok ? result.data : undefined
        const found = field(data, "videoId")
        if (typeof found !== "string" || (videoId !== undefined && found !== videoId)) continue
        chosen = node
        node.scrollIntoView({ block: "center" })
        const box = node.getBoundingClientRect()
        return { data, at: { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) } }
      }
      return null
    },
    async deletePlaylist(at, { playlistId }) {
      const guard = createAccountGuard(at.page, at.account)
      const body = { playlistId }
      const spec = {
        path: "playlist/delete" as const,
        body,
        endpoint: { commandMetadata: { webCommandMetadata: { apiUrl: "/youtubei/v1/playlist/delete", sendPost: true } }, deletePlaylistEndpoint: body }
      }
      const dispatch = await at.requests.send(at.music ? "music" : "signed", spec, { check: () => guard.check(true), notice() {}, observe() {} })
      if (dispatch.kind !== "pending") return { sent: false, deleted: false }
      const answer = await Promise.race([dispatch.answer.catch(() => undefined), sleep(answerLimit)])
      return { sent: true, deleted: answer !== undefined && !answerFailure(answer.http, answer.body) }
    },
    press(_at, { what }) {
      if (what === "close") {
        for (const menu of doc.querySelectorAll("tp-yt-iron-dropdown")) if (field(menu, "opened") === true) invoke(menu, "close")
        return true
      }
      if (what === "miniplayer") {
        // YouTube's own shortcut. Its logo loads a new page now, so it no longer opens the miniplayer.
        const key = { key: "i", code: "KeyI", keyCode: 73, which: 73, bubbles: true, composed: true, cancelable: true }
        for (const type of ["keydown", "keyup"]) doc.body.dispatchEvent(new KeyboardEvent(type, key))
        return true
      }
      const button = doc.querySelector<HTMLElement>(accountButtons)
      button?.click()
      return button !== null
    },
    async play() {
      for (const video of doc.querySelectorAll("video")) {
        if (!video.currentSrc) continue
        video.muted = true
        await Promise.race([video.play().catch(() => {}), sleep(2_000)])
      }
      return true
    },
    player(at) {
      const node = doc.getElementById(field(at.player, "player") === "shorts" ? "shorts-player" : "movie_player")
      const methods =
        typeof field(invoke(node, "getVideoData"), "video_id") === "string" &&
        typeof field(invoke(node, "getPlayerResponse"), "videoDetails") === "object" &&
        ["getCurrentTime", "getDuration", "getPresentingPlayerType"].every(name => typeof invoke(node, name) === "number")
      return { data: at.player ?? null, methods }
    },
    queue(at) {
      const now = snapshot(at)
      return now ? { ids: now.entries.map(entry => entry.id), current: now.current } : null
    },
    async startQueue(at, { videoId }) {
      const guard = createAccountGuard(at.page, at.account)
      const dispatch = await at.wwwQueue.resolve(queueList([videoId], "watch").endpoint, { check: () => guard.check(true), notice() {}, observe() {} })
      if (dispatch.kind !== "pending") return false
      // YouTube may never answer a queue command, so only a quick refusal counts.
      return Promise.race([
        dispatch.answer.then(
          () => true,
          () => false
        ),
        sleep(1_000).then(() => true)
      ])
    },
    song: (at, { videoId }) => song(at, videoId),
    async restoreLibrary(at, { videoId, inLibrary }) {
      const slot = (await readItem(at, videoId))?.endpoints.library
      if (!slot || videoId !== at.turn.grant.song || createAccountGuard(at.page, at.account).check(true)) return false
      // Each toggle carries the token for the opposite state, so only a fresh one can put the old state back.
      if (slot.inLibrary !== inLibrary) at.musicPage.service(slot.endpoint)
      return true
    },
    toast: () => visible("tp-yt-paper-toast").size > 0
  }

  async function reply({ ask, acct, grant }: Envelope): Promise<Reply> {
    if (ask.do === "status") {
      const account = live?.account
      const path = win.location.pathname
      return { ok: true, value: { page: id, path, ready: live !== undefined, signedIn: account?.signedIn === true, acct: account?.datasyncId ?? null } }
    }
    if (!live) return { ok: false, why: "error" }
    // A page keeps the account it loaded with, and YouTube's config shows a switch since then.
    const current = live.page.config("LOGGED_IN") === true ? live.page.config("DATASYNC_ID") : null
    if (acct !== null && (live.account.datasyncId !== acct || current !== acct)) return { ok: false, why: "account" }
    Object.assign(live.turn, { job: null, route: null, grant, sent: false })
    const handler = handlers[ask.do] as (at: Live, ask: Ask) => Promise<Answers[typeof ask.do]> | Answers[typeof ask.do]
    return { ok: true, value: await handler(live, ask) }
  }

  async function connect() {
    for (let tries = 0; tries < 100 && !live; tries++) {
      live = createLive(win, doc, browser)
      if (!live) await sleep(100)
    }
  }
  doc.addEventListener(askEvent, event => {
    if (!(event instanceof CustomEvent)) return
    const { envelope, respond } = event.detail as { envelope: Envelope; respond(reply: Reply): void }
    reply(envelope).then(respond, () => respond({ ok: false, why: "error" }))
  })
  // YouTube's first navigation and player events come right after its scripts ran, so the reads start with the document.
  doc.addEventListener("DOMContentLoaded", () => void connect())
}
