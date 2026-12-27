import type { Job, JobOf, SetVideoId } from "../shared/contracts"
import type { QueueReceipt, QueueView } from "../shared/contracts/playing-queue"
import type { Ask, Envelope, JobReply, PageStatus, Reply, Song } from "./command"
import { tables } from "./record"
import type { CheckSite, Status } from "./record"
import type { Deps, Journal } from "./run"

type Playlist = { title: string; privacy: "PRIVATE"; entries: { videoId: string; setVideoId: string }[] }
/** What the fake answers instead of its own result. `lose` applies the write and drops the answer. */
export type Script = (job: Job, route: string | undefined) => "lose" | "gone" | "noise" | { status: string } | undefined

export const testAccount = "SYNTHETIC-TEST-ACCOUNT||"
const foreign = "PLsomebody-elses-list"
const forKids = "XqZsoesa55w"

/** A signed-in site in memory, answering the agent's asks. Synthetic: it says nothing about the live answers. */
export function fakeSite(site: CheckSite, script: Script = () => undefined) {
  const playlists = new Map<string, Playlist>([[foreign, { title: "Somebody else's list", privacy: "PRIVATE", entries: [{ videoId: "aqz-KE-bpKQ", setVideoId: "KEEP" }] }]])
  const song: Song = { like: "INDIFFERENT", inLibrary: true }
  const queue: number[] = [1]
  let playQueue: { videoId: string; setVideoId: string }[] = []
  const playQueueId = "TLPQfake"
  const jobs: { kind: Job["kind"]; route: string | undefined; job: Job }[] = []
  const deletes: string[] = []
  const reports: { key: string; status: Status; note: string }[] = []
  let journal: Journal | null = null
  let clock = 0
  let toastsUntil = 0
  let serial = 1
  let page = 0
  let path = "/"
  let playing = { videoId: "", player: "watch" as "watch" | "shorts" }
  const next = () => ++serial

  const fake = {
    playlists,
    song,
    queue,
    jobs,
    deletes,
    reports,
    account: testAccount as string | null,
    name: "Synthetic tester",
    confirmed: [] as string[],
    visited: [] as string[],
    /** The account check refuses the next ask of this kind before it leaves. */
    refuse: undefined as "create" | "deletePlaylist" | undefined,
    /** How often the account button is still missing when the run looks for it. */
    buttonLate: 0,
    presses: 0,
    accept: true,
    stopAt: undefined as Job["kind"] | undefined,
    keepDeleted: false,
    /** Videos the play queue already holds when a watch page opens. */
    queued: [] as string[],
    /** What an edit of the play queue does wrong while it reports success. */
    queueFault: undefined as "append" | "undo" | "disturb" | undefined,
    /** How many adds and how many undos playback still interrupts. */
    stalls: { append: 0, undo: 0 },
    /** Whether YouTube shows the playing video as a row outside the queue. */
    displayRow: false,
    slowed: false,
    /** How long YouTube Music's own toasts still show or wait their turn after a song is put back. */
    toastsLast: 0,
    get journal() {
      return journal
    },
    set journal(value) {
      journal = value
    },
    foreignUntouched: () => playlists.get(foreign)?.entries.length === 1,
    deps: (): Deps => ({
      site,
      tab: { go, ask },
      journal: { read: () => structuredClone(journal), write: value => (journal = structuredClone(value)) },
      confirm({ name, handle }) {
        fake.confirmed.push(`${name} ${handle}`)
        fake.visited.push("asked")
        return Promise.resolve(fake.accept)
      },
      report: (key, status, note) => reports.push({ key, status, note }),
      stopped: () => fake.stopAt !== undefined && jobs.some(job => job.kind === fake.stopAt),
      slowed: () => fake.slowed,
      digest: account => Promise.resolve(`digest of ${account.length}`),
      title: () => `Perchling live check ${next()}`,
      now: () => clock,
      async sleep(ms) {
        clock += ms
      }
    })
  }
  const status = (): PageStatus => ({ page: String(page), path, ready: true, signedIn: fake.account !== null, acct: fake.account })
  async function go(url: string) {
    page++
    fake.visited.push(url)
    const { pathname, searchParams } = new URL(url)
    path = pathname
    playing = { videoId: searchParams.get("v") ?? "short000001", player: pathname === "/shorts" ? "shorts" : "watch" }
    // A page load ends the play queue, unless a test says otherwise.
    playQueue = fake.queued.length ? [playing.videoId, ...fake.queued].map((videoId, index) => ({ videoId, setVideoId: `OLD${index}` })) : []
    return status()
  }
  async function ask(envelope: Envelope): Promise<Reply> {
    if (envelope.ask.do !== "status" && envelope.acct !== fake.account) return { ok: false, why: "account" }
    if (fake.refuse && fake.refuse === (envelope.ask.do === "job" ? envelope.ask.job.kind : envelope.ask.do)) {
      fake.refuse = undefined
      return { ok: false, why: "account" }
    }
    const value = answer(envelope.ask, envelope)
    return value === undefined ? { ok: false, why: "error" } : { ok: true, value: value as never }
  }
  const card = { videoId: site === "music" ? "lYBUbBu4W08" : "card0000001", title: "Card", length: 10, kind: "video" }
  const row = () => ({
    kind: "song",
    type: { kind: "unclassified" },
    title: "Song",
    videoId: "lYBUbBu4W08",
    selected: false,
    autoplay: false,
    hasOwnLike: true,
    likeState: "not-liked",
    endpoints: {
      end: { queueAddEndpoint: { queueTarget: { videoId: "lYBUbBu4W08" }, queueInsertPosition: "INSERT_AT_END" } },
      library: { inLibrary: song.inLibrary, endpoint: { feedbackEndpoint: { feedbackToken: `to ${!song.inLibrary}` } } }
    }
  })
  function answer(request: Ask, envelope: Envelope): unknown {
    switch (request.do) {
      case "status":
        return status()
      case "job":
        return run(request.job, request.route, envelope)
      case "choose":
        return { data: site === "music" ? row() : card, at: { x: 1, y: 1 } }
      case "deletePlaylist":
        deletes.push(request.playlistId)
        if (!envelope.grant.playlists.includes(request.playlistId)) throw new Error("The run asked to delete a playlist it doesn't own")
        if (!fake.keepDeleted) playlists.delete(request.playlistId)
        return { sent: true, deleted: !fake.keepDeleted }
      case "press":
        if (request.what === "account") {
          if (fake.buttonLate-- > 0) return false
          fake.presses++
        }
        if (request.what === "miniplayer") path = "/"
        return true
      case "play":
        return true
      case "player":
        return {
          data: { ad: false, player: playing.player, videoId: playing.videoId, pos: next(), len: 100, playing: true, content: playing.videoId === forKids ? "made-for-kids" : "video" },
          methods: true
        }
      case "queue":
        return { ids: [...queue], current: 0 }
      case "startQueue":
        if (path !== "/watch") return false
        if (!playQueue.length && !fake.displayRow) enqueue(playing.videoId)
        enqueue(request.videoId)
        return true
      case "song":
        return { ...song }
      case "restoreLibrary":
        song.inLibrary = request.inLibrary
        toastsUntil = clock + fake.toastsLast
        return true
      case "toast":
        return clock < toastsUntil
    }
  }
  function enqueue(videoId: string) {
    const setVideoId = `QUEUE${next()}`
    playQueue.push({ videoId, setVideoId })
    return setVideoId
  }
  function playingQueue({ operation }: JobOf<"playingQueue">): QueueReceipt | string {
    if (operation.kind === "inspect") {
      const [first] = playQueue
      if (path !== "/watch" || !first) return { kind: "view", session: null, queue: null }
      const checkpoint = { order: playQueue.map(entry => entry.videoId), current: { ...(fake.displayRow ? { outside: playing.videoId } : { index: 0 }), seconds: next() } }
      const view = { listId: playQueueId, playing: true, title: "Video", videoId: playing.videoId, current: fake.displayRow ? null : first.setVideoId, entries: playQueue, complete: true, checkpoint }
      return { kind: "view", session: null, queue: structuredClone(view) as unknown as QueueView }
    }
    // Perchling creates a queue only on a signed-out page, and this site is signed in.
    if (operation.kind === "create" || operation.listId !== playQueueId) return "STATUS_FAILED"
    if (operation.kind === "append") {
      const setVideoId = enqueue(operation.videoId)
      if (fake.queueFault === "append") playQueue.pop()
      return { kind: "added", setVideoId: setVideoId as SetVideoId, undo: fake.stalls.append-- <= 0 }
    }
    if (fake.queueFault === "disturb") playQueue.splice(1, 1)
    if (fake.queueFault !== "undo") playQueue = playQueue.filter(entry => entry.setVideoId !== operation.setVideoId)
    return { kind: "removed" }
  }
  function run(job: Job, route: string | undefined, envelope: Envelope): JobReply | undefined {
    jobs.push({ kind: job.kind, route, job })
    const scripted = script(job, route)
    if (scripted === "gone") return undefined
    if (typeof scripted === "object") return { result: { ok: false, reason: "failed", status: scripted.status }, sent: true, noise: false }
    if (job.kind === "playingQueue" && job.operation.kind === "undo" && fake.stalls.undo-- > 0) return { result: { ok: false, reason: "unavailable" }, sent: false, noise: false }
    const data = work(job, envelope, route)
    const refused = typeof data === "string"
    if (scripted === "lose") return { result: { ok: false, reason: "unconfirmed" }, sent: true, noise: false }
    const result = refused ? { ok: false, reason: "failed", status: data } : { ok: true, data, route: route ?? tables[site][job.kind][0]?.id }
    return { result, sent: true, noise: scripted === "noise" || clock < toastsUntil }
  }
  /** The job's data, or YouTube's status code for a refusal. */
  function work(job: Job, { grant }: Envelope, route: string | undefined): unknown {
    const own = "playlistId" in job ? playlists.get(job.playlistId) : undefined
    if ("playlistId" in job && !grant.playlists.includes(job.playlistId)) throw new Error("The run wrote to a playlist it doesn't own")
    if ("playlistId" in job && !own) return "STATUS_PLAYLIST_NOT_FOUND"
    const insert = (videoId: string) => {
      const setVideoId = `SET${next()}`
      own?.entries.push({ videoId, setVideoId })
      return setVideoId
    }
    const remove = (match: (entry: { videoId: string; setVideoId: string }) => boolean) => {
      if (own) own.entries = own.entries.filter(entry => !match(entry))
    }
    switch (job.kind) {
      case "account":
        return { signedIn: true, datasyncId: fake.account }
      case "accountLabel":
        return route?.startsWith("page-read.") && !fake.presses ? "STATUS_FAILED" : { name: fake.name, handle: "@synthetic-tester" }
      case "membership":
        return [...playlists].map(([id, list]) => ({ id, title: list.title, privacy: list.privacy, contains: list.entries.some(entry => entry.videoId === job.videoId) }))
      case "playlists":
        return [...playlists].map(([id, { title }]) => ({ id, title }))
      case "ownedPlaylists":
        return ["WL", ...playlists.keys()]
      case "add":
      case "save":
        if (own?.entries.some(entry => entry.videoId === job.videoId)) return "STATUS_VIDEO_ALREADY_IN_PLAYLIST"
        return { setVideoId: insert(job.videoId) }
      case "remove":
      case "unsave":
        remove(entry => entry.setVideoId === job.setVideoId || entry.videoId === job.videoId)
        return null
      case "addBatch":
        return { results: job.videoIds.map(videoId => ({ videoId, setVideoId: insert(videoId) })) }
      case "removeBatch":
        remove(entry => job.setVideoIds.some(id => id === entry.setVideoId))
        return { removed: job.setVideoIds.length }
      case "create": {
        if (job.privacy !== "PRIVATE" || job.title !== grant.title) throw new Error("The run created a playlist outside its grant")
        const playlistId = `PLfake${next()}`
        playlists.set(playlistId, { title: job.title, privacy: "PRIVATE", entries: [] })
        return { playlistId }
      }
      case "channelOf":
        return { channelId: `UC${"a".repeat(22)}` }
      case "resolveChannel":
        return { channelId: `UC${"a".repeat(22)}`, title: "Channel" }
      case "videoInfo":
        return card
      case "queueAdd":
        return { confirmed: true, quiet: true, undo: { listId: playQueueId, setVideoId: "Q1" } }
      case "queuePlayNext":
        return { played: true }
      case "playingQueue":
        return playingQueue(job)
      case "queueAddList":
        return { confirmed: true, count: job.videoIds.length }
      case "itemInfo":
        return row()
      case "queueInsert":
      case "queueReinsert": {
        const id = next()
        queue.push(id)
        return job.kind === "queueInsert" ? { ids: [id] } : { id }
      }
      case "queueRemove":
        queue.splice(queue.indexOf(job.id as number), 1)
        return { index: 1 }
      case "queueRemoveIds":
        for (const id of job.ids) queue.splice(queue.indexOf(id as number), 1)
        return { removed: job.ids.length }
      case "queueMove":
        return { from: 2, moved: true }
      case "like":
        song.like = (job.endpoint as unknown as { likeEndpoint: { status: Song["like"] } }).likeEndpoint.status
        return null
      case "library":
        song.inLibrary = !song.inLibrary
        return { inLibrary: song.inLibrary }
      case "navigate":
        return { navigated: true }
      case "nowPlaying":
        return { videoId: "lYBUbBu4W08", title: "Song", artist: "Artist", pos: 1, len: 100 }
      case "castState":
        return { casting: false }
      case "queueUndo":
      case "openCardMenu":
        return null
    }
  }
  return fake
}
