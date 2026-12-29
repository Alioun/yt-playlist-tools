import { afterEach, expect, test } from "bun:test"
import { createGateway } from "./gateway"
import { wwwGateway } from "./gateway/www"
import { musicGateway } from "./gateway/music"
import { createLiveReadPort } from "./live-reads"
import { musicLiveReads } from "./live-reads/music"
import { wwwLiveReads } from "./live-reads/www"
import { defineRaw, installRawPlayer, trackNativeEvents } from "./live-read.specimens"
import {
  feedback,
  rawCastStatus,
  rawListRow,
  rawNavigation,
  rawPageHeader,
  rawPlayer,
  rawQueueItem,
  rawSong,
  rawToggle,
  syntheticIdentity,
  syntheticNextVideo,
  syntheticVideo
} from "./gateway.specimens"
import { field } from "./read-parsers"
import { readRoutes, readWatches } from "./read-port"
import { accountLabelRoute } from "./gateway/port"
import type { PlayerData } from "../shared/contracts/streams"
import type { PlaylistId, VideoId } from "../shared/model"
import { createTracker, evaluateGoals, progress, recordReading } from "../site/features/auto-add/tracker"
import { readLiveAccountMenu } from "./adapters/live-account-menu"

const siteGateways = { www: wwwGateway(), music: musicGateway() }
const siteReads = { www: wwwLiveReads, music: musicLiveReads }

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
})

function localPage(site: "www" | "music" = "www") {
  const doc = document.implementation.createHTMLDocument("Synthetic page")
  const oldUrl = window.location.href
  window.history.replaceState(null, "", `https://www.youtube.com/watch?v=${syntheticVideo}`)
  cleanups.push(() => window.history.replaceState(null, "", oldUrl))
  cleanups.push(
    defineRaw(window, "ytcfg", {
      get(key: string) {
        return key === "LOGGED_IN" ? true : key === "DATASYNC_ID" ? syntheticIdentity : undefined
      }
    })
  )
  let navigation: unknown = rawNavigation()
  const page = createLiveReadPort({ site: siteReads[site], window, document: doc, bindings: { navigation: { read: () => navigation } } })
  cleanups.push(() => page.dispose())
  const gateway = createGateway({ site: siteGateways[site], page, accountMenu: () => readLiveAccountMenu(doc), now: () => 10 })
  cleanups.push(() => gateway.dispose())
  return {
    doc,
    page,
    gateway,
    setNavigation(value: unknown) {
      navigation = value
    }
  }
}

test("counting player beats an earlier inline preview and media position comes from the content API", () => {
  const h = localPage()
  const preview = installRawPlayer(h.doc, "inline-preview-player", rawPlayer(syntheticNextVideo, { currentTime: 99 }))
  const counting = installRawPlayer(h.doc)
  const values: unknown[] = []
  const stop = h.gateway.watch("player", value => values.push(value))
  preview.video.dispatchEvent(new Event("timeupdate"))
  expect(values).toEqual([])
  counting.video.dispatchEvent(new Event("timeupdate"))
  expect(values).toEqual([
    {
      ad: false,
      at: 10,
      player: "watch",
      videoId: syntheticVideo,
      pos: 15,
      len: 120,
      listedLength: 120,
      rate: 1.25,
      playing: true,
      seeking: false,
      content: "video",
      isPostLiveDvr: false,
      isLive: false,
      isUpcoming: false,
      isLiveContent: false
    }
  ])
  expect(preview.calls).toEqual([])
  stop()
})

test("the miniplayer read follows where YouTube puts its player", () => {
  const h = localPage(),
    player = installRawPlayer(h.doc)
  const mini = () => field(h.page.read("watchPlayer"), "miniplayer")
  expect(mini()).toBe(false)
  const miniplayer = h.doc.createElement("ytd-miniplayer")
  h.doc.body.append(miniplayer)
  miniplayer.append(player.root)
  expect(mini()).toBe(true)
  miniplayer.remove()
})

test("exact native listener counts stay shared and all release once on the last watcher", () => {
  const h = localPage(),
    player = installRawPlayer(h.doc)
  const docEvents = trackNativeEvents(h.doc),
    rootEvents = trackNativeEvents(player.root),
    videoEvents = trackNativeEvents(player.video)
  cleanups.push(docEvents.restore, rootEvents.restore, videoEvents.restore)
  expect(docEvents.active() + rootEvents.active() + videoEvents.active()).toBe(0)
  const a = h.gateway.watch("player", () => {}),
    b = h.gateway.watch("player", () => {})
  expect([docEvents.active(), rootEvents.active(), videoEvents.active()]).toEqual([2, 3, 9])
  expect(docEvents.records.filter(record => record.active).map(record => record.type)).toEqual(["yt-navigate-finish", "yt-player-updated"])
  a()
  a()
  expect([docEvents.active(), rootEvents.active(), videoEvents.active()]).toEqual([2, 3, 9])
  b()
  b()
  expect([docEvents.active(), rootEvents.active(), videoEvents.active()]).toEqual([0, 0, 0])
  expect([...docEvents.records, ...rootEvents.records, ...videoEvents.records].map(record => record.removals).every(count => count === 1)).toBe(true)
})

test("replacement counting players drop old listeners and stale callbacks publish nothing", () => {
  const h = localPage(),
    old = installRawPlayer(h.doc)
  const oldRoot = trackNativeEvents(old.root),
    oldVideo = trackNativeEvents(old.video)
  cleanups.push(oldRoot.restore, oldVideo.restore)
  const values: unknown[] = [],
    stop = h.gateway.watch("player", value => values.push(value))
  old.root.remove()
  const next = installRawPlayer(h.doc, "movie_player", rawPlayer(syntheticNextVideo))
  h.setNavigation(rawNavigation("watch", syntheticNextVideo))
  window.history.replaceState(null, "", `https://www.youtube.com/watch?v=${syntheticNextVideo}`)
  next.root.dispatchEvent(new CustomEvent("yt-player-updated", { bubbles: true }))
  expect(oldRoot.active() + oldVideo.active()).toBe(0)
  const atReplacement = values.length
  old.video.dispatchEvent(new Event("timeupdate"))
  oldVideo.stale("timeupdate", new Event("timeupdate"))
  oldRoot.stale("onVideoDataChange", new Event("onVideoDataChange"))
  expect(values.length).toBe(atReplacement)
  next.video.dispatchEvent(new Event("timeupdate"))
  expect(values.length).toBe(atReplacement + 1)
  const last = values.at(-1)
  expect(last).toEqual({
    ad: false,
    at: 10,
    player: "watch",
    videoId: syntheticNextVideo,
    pos: 15,
    len: 120,
    listedLength: 120,
    rate: 1.25,
    playing: true,
    seeking: false,
    content: "video",
    isPostLiveDvr: false,
    isLive: false,
    isUpcoming: false,
    isLiveContent: false
  })
  stop()
  h.gateway.dispose()
  next.video.dispatchEvent(new Event("timeupdate"))
  expect(values.length).toBe(atReplacement + 1)
})

test("the raw event cache exists only while navigation is watched and nav streams own no timeupdate listener", () => {
  const doc = document.implementation.createHTMLDocument("Synthetic navigation"),
    player = installRawPlayer(doc)
  const page = createLiveReadPort({ site: wwwLiveReads, window, document: doc }),
    gateway = createGateway({ site: wwwGateway(), page })
  const tracked = trackNativeEvents(player.video)
  cleanups.push(
    tracked.restore,
    () => page.dispose(),
    () => gateway.dispose()
  )
  const values: unknown[] = [],
    stop = gateway.watch("nav", value => values.push(value))
  expect(tracked.active()).toBe(0)
  doc.dispatchEvent(new CustomEvent("yt-navigate-finish", { detail: rawNavigation(), bubbles: true }))
  expect(values).toHaveLength(1)
  expect(values[0]).toHaveProperty("navigation", { kind: "watch", videoId: syntheticVideo })
  expect(page.has(readWatches.navigation)).toBe(true)
  stop()
  expect(page.has(readWatches.navigation)).toBe(false)
})

test("a tab whose navigation event has passed reports its video to every new watcher", () => {
  const doc = document.implementation.createHTMLDocument("Synthetic open tab"),
    oldUrl = window.location.href
  let state = "loading"
  Object.defineProperty(doc, "readyState", { get: () => state })
  window.history.replaceState(null, "", `https://www.youtube.com/watch?v=${syntheticVideo}`)
  const page = createLiveReadPort({ site: wwwLiveReads, window, document: doc }),
    signals: unknown[] = [],
    gateway = createGateway({ site: wwwGateway(), page, now: () => 10, signals: value => signals.push(value.job) })
  cleanups.push(
    () => window.history.replaceState(null, "", oldUrl),
    () => page.dispose(),
    () => gateway.dispose()
  )
  const early: unknown[] = [],
    late: unknown[] = [],
    playing: unknown[] = []
  gateway.watch("nav", value => early.push(value))
  expect(early).toEqual([])
  state = "complete"
  // A page that loads before its player exists reports nothing, and no missing player either.
  window.dispatchEvent(new Event("load"))
  expect(early).toEqual([])
  const empty = doc.body.appendChild(doc.createElement("div"))
  empty.id = "movie_player"
  window.dispatchEvent(new Event("load"))
  expect(early).toEqual([])
  empty.remove()
  const player = installRawPlayer(doc)
  installRawPlayer(doc, "shorts-player")
  window.dispatchEvent(new Event("load"))
  expect(early).toMatchObject([{ navigation: { kind: "watch", videoId: syntheticVideo }, video: { videoId: syntheticVideo } }])
  gateway.watch("nav", value => late.push(value))
  expect(late).toMatchObject([{ navigation: { kind: "watch", videoId: syntheticVideo }, video: { videoId: syntheticVideo } }])
  expect(early).toHaveLength(1)
  gateway.watch("player", value => playing.push(value))
  player.video.dispatchEvent(new Event("timeupdate"))
  expect(playing).toMatchObject([{ ad: false, videoId: syntheticVideo }])
  for (const [path, navigation] of [
    [`/shorts/${syntheticNextVideo}`, { kind: "shorts", videoId: syntheticNextVideo }],
    ["/watch", undefined],
    ["/", undefined]
  ] as const) {
    window.history.replaceState(null, "", "https://www.youtube.com" + path)
    const values: { navigation: unknown }[] = []
    gateway.watch("nav", value => values.push(value))()
    expect(values.map(value => value.navigation)).toEqual(navigation ? [navigation] : [])
  }
  expect(signals).not.toContain("videoInfo")
})

test("ad classes and native ad events suppress content API reads and resume after onAdEnd", () => {
  const h = localPage(),
    player = installRawPlayer(h.doc),
    values: unknown[] = []
  h.gateway.watch("player", value => values.push(value))
  player.root.classList.add("ad-showing")
  player.video.dispatchEvent(new Event("timeupdate"))
  expect(values).toEqual([{ ad: true, at: 10, player: "watch" }])
  expect(player.calls).toEqual([])
  player.root.classList.remove("ad-showing")
  player.root.dispatchEvent(new Event("onAdStart"))
  player.video.dispatchEvent(new Event("timeupdate"))
  expect(values).toEqual(Array.from({ length: 3 }, () => ({ ad: true, at: 10, player: "watch" })))
  expect(player.calls).toEqual([])
  player.root.dispatchEvent(new Event("onAdEnd"))
  expect(values.at(-1)).toHaveProperty("ad", false)
})

test("live targeted row data comes from the closest actual renderer and sets no attributes", async () => {
  const h = localPage("music"),
    row = h.doc.createElement("ytmusic-responsive-list-item-renderer"),
    button = h.doc.createElement("button")
  row.append(button)
  h.doc.body.append(row)
  defineRaw(row, "data", rawListRow())
  expect(await h.gateway.run({ kind: "itemInfo" }, { target: button })).toHaveProperty("ok", true)
  expect(row.attributes.length + button.attributes.length).toBe(0)
  const unrelated = h.doc.createElement("div")
  defineRaw(unrelated, "data", rawListRow())
  expect(await h.gateway.run({ kind: "itemInfo" }, { target: unrelated })).toEqual({ ok: false, reason: "unavailable" })
})

test("a list row's song comes from its title column, with its queue and library actions", async () => {
  const h = localPage("music"),
    row = h.doc.createElement("ytmusic-responsive-list-item-renderer")
  h.doc.body.append(row)
  defineRaw(row, "data", rawListRow())
  const read = await h.gateway.run({ kind: "itemInfo" }, { target: row })
  expect(read).toMatchObject({ ok: true, data: { kind: "song", title: "Synthetic song", videoId: syntheticVideo, endpoints: { library: { inLibrary: false } } } })
  expect(read.ok && Object.keys(read.data.endpoints).sort()).toEqual(["end", "library", "next"])
  // Signed out, the library toggle opens a sign-in prompt: the row keeps its other actions.
  defineRaw(row, "data", rawListRow(syntheticVideo, { modalEndpoint: {} }))
  const signedOut = await h.gateway.run({ kind: "itemInfo" }, { target: row })
  expect(signedOut).toMatchObject({ ok: true, data: { kind: "song", videoId: syntheticVideo } })
  expect(signedOut.ok && signedOut.data.endpoints.library).toBeUndefined()
})

test("a row's library toggle is the one with a library icon, whatever else its menu toggles", async () => {
  const h = localPage("music"),
    row = h.doc.createElement("ytmusic-responsive-list-item-renderer")
  h.doc.body.append(row)
  const library = async (...toggles: unknown[]) => {
    const raw = rawListRow()
    raw.menu.menuRenderer.items.splice(3, 1, ...(toggles as typeof raw.menu.menuRenderer.items))
    defineRaw(row, "data", raw)
    const read = await h.gateway.run({ kind: "itemInfo" }, { target: row })
    return read.ok ? read.data.endpoints.library : "unreadable"
  }
  const pin = rawToggle("KEEP", "KEEP_OFF", feedback("pin"), feedback("unpin"))
  const save = (isToggled?: boolean) => rawToggle("BOOKMARK_BORDER", "BOOKMARK", feedback("save"), feedback("forget"), isToggled)
  expect(await library(save(), pin)).toEqual<unknown>({ inLibrary: false, endpoint: feedback("save") })
  expect(await library(pin, save(true))).toEqual<unknown>({ inLibrary: true, endpoint: feedback("forget") })
  // A toggle that starts from the saved state reads the other way round.
  expect(await library(rawToggle("BOOKMARK", "BOOKMARK_BORDER", feedback("forget"), feedback("save")), pin)).toEqual<unknown>({ inLibrary: true, endpoint: feedback("forget") })
  expect(await library(pin)).toBeUndefined()
})

test("an album or playlist page header reads as its page, with the queue actions from its own ⋮ (YM-QA-9)", async () => {
  const h = localPage("music"),
    header = h.doc.createElement("ytmusic-responsive-header-renderer")
  h.doc.body.append(header)
  defineRaw(header, "data", rawPageHeader())
  const album = await h.gateway.run({ kind: "itemInfo" }, { target: header })
  expect(album).toMatchObject({ ok: true, data: { kind: "album", type: { kind: "browse", pageType: "MUSIC_PAGE_TYPE_ALBUM" }, title: "Synthetic album" } })
  expect(album.ok && Object.keys(album.data.endpoints).sort()).toEqual(["end", "mix", "next"])
  defineRaw(header, "data", rawPageHeader("PLsynthetic"))
  expect(await h.gateway.run({ kind: "itemInfo" }, { target: header })).toMatchObject({ ok: true, data: { kind: "playlist", type: { pageType: "MUSIC_PAGE_TYPE_PLAYLIST" } } })
  // A ⋮ that queues two different playlists names no single page.
  const mixed = rawPageHeader()
  const items = mixed.buttons[2]?.menuRenderer?.items
  items?.push({
    menuServiceItemRenderer: {
      text: { runs: [{ text: "Play next" }] },
      serviceEndpoint: { queueAddEndpoint: { queueTarget: { playlistId: "PLother", onEmptyQueue: { watchEndpoint: { playlistId: "PLother" } } }, queueInsertPosition: "INSERT_AT_END" } }
    }
  })
  defineRaw(header, "data", mixed)
  expect(await h.gateway.run({ kind: "itemInfo" }, { target: header })).toEqual({ ok: false, reason: "unavailable" })
})

test("account labels read YouTube's active account header instead of inventing a name", async () => {
  const h = localPage()
  const header = h.doc.createElement("ytd-active-account-header-renderer")
  defineRaw(header, "data", { accountName: { simpleText: "Ceph" }, channelHandle: { simpleText: "@cephalos_" } })
  h.doc.body.append(header)
  expect(await h.gateway.run({ kind: "accountLabel" })).toEqual({ ok: true, data: { name: "Ceph", handle: "@cephalos_" }, route: accountLabelRoute.id })
  header.remove()
  expect(await h.gateway.run({ kind: "accountLabel" })).toEqual({ ok: false, reason: "unavailable" })
})

for (const data of [undefined, {}, { accountName: { simpleText: " " } }]) {
  test(`the active header's displayed name is readable with incomplete Polymer data ${JSON.stringify(data)}`, async () => {
    const h = localPage()
    const header = h.doc.createElement("ytd-active-account-header-renderer")
    defineRaw(header, "data", data)
    const name = h.doc.createElement("span"),
      handle = h.doc.createElement("span")
    name.id = "account-name"
    name.textContent = " Ceph "
    handle.id = "channel-handle"
    handle.textContent = " @cephalos_ "
    header.append(name, handle)
    h.doc.body.append(header)
    expect(await h.gateway.run({ kind: "accountLabel" })).toHaveProperty("data", { name: "Ceph", handle: "@cephalos_" })
  })
}

test("Music live metadata and explicit raw state bindings work without a player bar", async () => {
  const doc = document.implementation.createHTMLDocument("Synthetic Music"),
    player = installRawPlayer(doc)
  player.update(rawPlayer(syntheticVideo, { video: { currentTime: 12, duration: 180, playbackRate: 1, paused: false, seeking: false } }))
  const app = doc.createElement("ytmusic-app")
  defineRaw(app, "queue", { getItems: () => [] })
  doc.body.append(app)
  cleanups.push(defineRaw(window.navigator, "mediaSession", { metadata: { title: "Song", artist: "Artist", artwork: [] } }))
  const page = createLiveReadPort({
    site: musicLiveReads,
    window,
    document: doc,
    bindings: {
      musicState: {
        read: () => {
          throw new Error(syntheticIdentity)
        }
      },
      castPlayer: { read: () => false }
    }
  })
  const gateway = createGateway({ site: musicGateway(), page })
  cleanups.push(
    () => page.dispose(),
    () => gateway.dispose()
  )
  expect(await gateway.run({ kind: "nowPlaying" })).toEqual<unknown>({ ok: true, route: readRoutes.nowPlaying, data: { videoId: syntheticVideo, title: "Song", artist: "Artist", pos: 12, len: 180 } })
  expect(await gateway.run({ kind: "castState" })).toEqual({ ok: true, route: readRoutes.castState, data: { casting: false } })
  expect(doc.querySelector("ytmusic-player-bar")).toBe(null)
})

test("Music notifications have one owned binding, with exact release and no stale delivery", () => {
  const doc = document.implementation.createHTMLDocument("Synthetic Music queue"),
    app = doc.createElement("ytmusic-app")
  defineRaw(app, "queue", { getItems: () => [rawQueueItem()] })
  doc.body.append(app)
  let rawChanged: (() => void) | undefined,
    starts = 0,
    stops = 0
  const page = createLiveReadPort({
    site: musicLiveReads,
    window,
    document: doc,
    bindings: {
      queueChanges: {
        onChange(changed) {
          starts++
          rawChanged = changed
          return () => {
            stops++
          }
        }
      }
    }
  })
  const gateway = createGateway({ site: musicGateway(), page }),
    values: unknown[] = []
  cleanups.push(
    () => page.dispose(),
    () => gateway.dispose()
  )
  const a = gateway.watch("queue", value => values.push(value)),
    b = gateway.watch("queue", () => {})
  expect([starts, stops]).toEqual([1, 0])
  rawChanged?.()
  expect(values).toEqual([{ ids: [7] }])
  a()
  b()
  expect([starts, stops]).toEqual([1, 1])
  rawChanged?.()
  expect(values).toEqual([{ ids: [7] }])
  gateway.dispose()
  page.dispose()
  expect(stops).toBe(1)
})

test("a playing video is read each hundredth of its length, each second at first and near the end, and on every other event at once", () => {
  const h = localPage(),
    player = installRawPlayer(h.doc)
  const read: number[] = []
  let at = 0
  h.gateway.watch("player", () => read.push(at))
  const play = (from: number, to: number, duration: number) => {
    read.length = 0
    for (at = from; at < to; at += 0.25) {
      player.update(rawPlayer(syntheticVideo, { currentTime: at, video: { currentTime: at, duration, paused: false, seeking: false, playbackRate: 1 } }))
      player.calls.length = 0
      player.video.dispatchEvent(new Event("timeupdate"))
    }
    return [...read]
  }
  const event = (name: string) => {
    read.length = 0
    player.video.dispatchEvent(new Event(name))
    return read.length
  }
  expect(play(20, 40, 3600)).toEqual([20, 21, 22, 27, 32, 37])
  expect(player.calls).toEqual([])
  // The seconds held back since 37 come first, then the pause.
  expect(event("pause")).toBe(2)
  // The first tick after an event passes, and so does one that moved back.
  expect(play(39.75, 45, 300)).toEqual([39.75, 40.75, 41.75, 44.75])
  expect(play(5, 10, 300)).toEqual([5, 6, 7])
  expect(event("durationchange")).toBe(2)
  expect(play(20, 25, 60)).toEqual([20, 21, 22, 23, 24])
  expect(play(588, 595, 600)).toEqual([588, 590.25, 591.25, 592.25, 593.25, 594.25])
  // A two-second Short that loops is read up to its end each time. The first 0 brings what was held back before it.
  expect(play(0, 2, 2)).toEqual([0, 0, 1, 1.25, 1.5, 1.75])
  expect(play(0, 2, 2)).toEqual([0, 1, 1.25, 1.5, 1.75])
})

/** A page whose video plays, and what auto-add's own tracker counts from the readings. */
function countedPage() {
  const h = localPage(),
    player = installRawPlayer(h.doc)
  const readings: PlayerData[] = []
  let now = 0,
    counted = createTracker({
      video: syntheticVideo as VideoId,
      kind: "videos",
      facts: { content: "video", duration: 600, listedDuration: 600 },
      settings: { playlists: [{ pl: "PL-fixture" as PlaylistId, takes: "both", pct: 100 }], defaultPct: 100, paused: false, skipped: [] }
    })
  h.gateway.watch("player", raw => {
    const data = raw as PlayerData
    readings.push(data)
    const kind = data.ad ? "ad" : data.seeking ? "seeking" : "paused"
    counted = recordReading(counted, !data.ad && data.playing && !data.seeking ? { kind: "playing", video: counted.video, at: now, position: data.pos, rate: 1 } : { kind })
  })
  const show = (at: number, more: Record<string, unknown> = {}, clock = at) =>
    player.update({ ...rawPlayer(syntheticVideo, { currentTime: clock, video: { currentTime: at, duration: 600, paused: false, seeking: false, playbackRate: 1, ...more } }) })
  const fire = (name: string, on: EventTarget = player.video) => on.dispatchEvent(new Event(name))
  return {
    ...h,
    player,
    readings,
    show,
    fire,
    get tracker() {
      return counted
    },
    play(from: number, to: number, ahead = 0) {
      for (let at = from; at <= to; at += 0.25, now += 0.25) {
        show(at, {}, at + ahead)
        fire("timeupdate")
      }
    }
  }
}

test.each(["ad", "seeking"] as const)("what played before %s counts whole, though the last ticks before it were held back", interruption => {
  const h = countedPage()
  h.play(0, 304.75)
  if (interruption === "ad") {
    h.show(0)
    h.fire("onVideoDataChange", h.player.root)
    h.fire("onAdStart", h.player.root)
    h.play(0, 15)
    h.show(304.75)
    h.fire("onAdEnd", h.player.root)
  } else {
    // This tick was on its way when the seek moved the player.
    h.show(10, { seeking: true })
    h.fire("timeupdate")
    h.fire("seeking")
    h.show(304.75, { seeking: true })
    h.fire("seeking")
  }
  expect(progress(h.tracker).counted).toBe(304.75)
  h.play(304.75, 600)
  expect(progress(h.tracker).counted).toBe(600)
  expect(evaluateGoals(h.tracker).due).toEqual(["PL-fixture" as PlaylistId])
})

test.each(["pause", "beforeunload", "pagehide", "yt-navigate-finish", "onVideoDataChange"])("the held-back seconds arrive as a reading of their own before %s", name => {
  const h = countedPage()
  // The player's own clock can differ from the video element's.
  h.play(0, 44.75, 30)
  expect(h.readings.at(-1)).toMatchObject({ pos: 72 })
  if (name === "pause") h.show(44.75, { paused: true }, 74.75)
  // By then the player has the next video, whose data don't match the page yet.
  else if (name.startsWith("yt-") || name.startsWith("on")) h.player.update(rawPlayer(syntheticNextVideo, { currentTime: 0 }))
  h.readings.length = 0
  h.fire(name, name === "pause" ? h.player.video : name === "onVideoDataChange" ? h.player.root : name === "yt-navigate-finish" ? h.doc : window)
  expect(h.readings[0]).toMatchObject({ videoId: syntheticVideo, pos: 74.75, playing: true })
  expect(progress(h.tracker).counted).toBe(44.75)
  // They arrive once.
  h.readings.length = 0
  h.fire("pagehide", window)
  expect(h.readings).toEqual([])
})

test.each(["beforeunload", "pagehide"])("a save at %s that was set up before the page listened still finds the held-back seconds", name => {
  const saved: number[] = []
  let page: ReturnType<typeof countedPage> | undefined
  const save = () => saved.push(page ? progress(page.tracker).counted : 0)
  window.addEventListener(name, save)
  cleanups.push(() => window.removeEventListener(name, save))
  page = countedPage()
  page.play(0, 44.75)
  page.fire(name, window)
  expect(saved).toEqual([44.75])
})

test("a replaced video that plays on adds nothing to what the player had played", () => {
  const h = countedPage()
  h.play(0, 7.25)
  const old = h.player.video
  old.replaceWith(h.doc.createElement("video"))
  h.play(7.5, 11.75)
  h.fire("yt-navigate-finish", h.doc)
  expect(progress(h.tracker).counted).toBe(7.25)
})

test("a tick whose player can't be read yet is tried again at the next one", () => {
  const h = countedPage()
  h.player.update(rawPlayer(syntheticNextVideo, { currentTime: 0 }))
  h.fire("timeupdate")
  expect(h.readings).toEqual([])
  h.play(0.25, 0.25)
  expect(h.readings).toMatchObject([{ pos: 0.25 }])
})

test("a song that keeps playing is read every five seconds, and sooner after an event, so late details show", () => {
  const h = localPage("music"),
    player = installRawPlayer(h.doc)
  const session = { metadata: { title: "Earlier song", artist: "Artist", artwork: [] } }
  cleanups.push(defineRaw(window.navigator, "mediaSession", session))
  const songs: unknown[] = []
  h.gateway.watch("nowPlaying", value => songs.push(value))
  const play = (from: number, videoId = syntheticVideo, late = 1) => {
    for (let at = from; at < from + 20; at += 0.25) {
      if (at === from + late) session.metadata = { title: `Song ${videoId}`, artist: "Artist", artwork: [] }
      player.update(rawPlayer(videoId, { currentTime: at, video: { currentTime: at, duration: 180, paused: false, seeking: false, playbackRate: 1 } }))
      player.video.dispatchEvent(new Event("timeupdate"))
    }
  }
  play(20)
  expect(songs).toHaveLength(6)
  expect(songs[1]).toMatchObject({ videoId: syntheticVideo, title: `Song ${syntheticVideo}` })
  player.calls.length = 0
  play(40)
  expect(songs).toHaveLength(10)
  player.update(rawPlayer(syntheticNextVideo))
  player.root.dispatchEvent(new Event("onVideoDataChange"))
  play(0, syntheticNextVideo, 4)
  expect(songs).toHaveLength(17)
  expect(songs.at(-4)).not.toMatchObject({ title: `Song ${syntheticNextVideo}` })
  expect(songs.at(-1)).toMatchObject({ videoId: syntheticNextVideo, title: `Song ${syntheticNextVideo}` })
})

test.each([
  ["music", "nowPlaying"],
  ["www", "player"]
] as const)("on %s, whoever starts to follow %s beside others gets the very next tick", (site, stream) => {
  const h = localPage(site),
    player = installRawPlayer(h.doc)
  cleanups.push(defineRaw(window.navigator, "mediaSession", { metadata: { title: "Song", artist: "Artist", artwork: [] } }))
  const tick = (at: number) => {
    player.update(rawPlayer(syntheticVideo, { currentTime: at, video: { currentTime: at, duration: 600, paused: false, seeking: false, playbackRate: 1 } }))
    player.video.dispatchEvent(new Event("timeupdate"))
  }
  const first: { pos: number }[] = [],
    second: { pos: number }[] = []
  h.gateway.watch(stream, value => first.push(value as { pos: number }))
  for (const at of [20, 21, 22, 23, 24]) tick(at)
  const before = first.length
  h.gateway.watch(stream, value => second.push(value as { pos: number }))
  tick(24.25)
  expect(second.at(-1)).toMatchObject({ pos: 24.25 })
  expect(first.slice(before).map(value => value.pos)).toEqual(stream === "player" ? [24, 24.25] : [24.25])
})

test("an ad that ends while nobody follows the player is over for the next one who does", () => {
  const h = localPage(),
    player = installRawPlayer(h.doc)
  h.gateway.watch("nav", () => {})
  const stop = h.gateway.watch("player", () => {})
  player.root.dispatchEvent(new Event("onAdStart"))
  stop()
  player.root.dispatchEvent(new Event("onAdEnd"))
  const values: unknown[] = []
  h.gateway.watch("player", value => values.push(value))
  player.video.dispatchEvent(new Event("play"))
  expect(values).toMatchObject([{ ad: false, videoId: syntheticVideo }])
})

test("an ad event survives media listener release and reacquisition while nav remains watched", () => {
  const h = localPage(),
    player = installRawPlayer(h.doc)
  const stopNav = h.gateway.watch("nav", () => {})
  const stopPlayer = h.gateway.watch("player", () => {})
  player.root.dispatchEvent(new Event("onAdStart"))
  stopPlayer()
  const values: unknown[] = []
  const stopAgain = h.gateway.watch("player", value => values.push(value))
  player.calls.length = 0
  player.video.dispatchEvent(new Event("timeupdate"))
  expect(values).toEqual([{ ad: true, at: 10, player: "watch" }])
  expect(player.calls).toEqual([])
  player.root.dispatchEvent(new Event("onAdEnd"))
  expect(values.at(-1)).toHaveProperty("ad", false)
  stopAgain()
  stopNav()
})

test("automix membership follows the actual nested target when a queue row moves", async () => {
  const h = localPage("music"),
    automix = h.doc.createElement("div")
  automix.id = "automix-contents"
  const row = h.doc.createElement("ytmusic-player-queue-item"),
    button = h.doc.createElement("button")
  defineRaw(row, "data", rawSong())
  row.append(button)
  automix.append(row)
  h.doc.body.append(automix)
  const inside = await h.gateway.run({ kind: "itemInfo" }, { target: button })
  expect(inside).toHaveProperty("data.autoplay", true)
  h.doc.body.append(row)
  const outside = await h.gateway.run({ kind: "itemInfo" }, { target: button })
  expect(outside).toEqual<unknown>(inside.ok ? { ...inside, data: { ...inside.data, autoplay: false } } : undefined)
  expect(row.attributes.length + button.attributes.length).toBe(0)
})

test("an old inner video cannot publish before or after its counting root reports replacement", () => {
  const h = localPage(),
    counting = installRawPlayer(h.doc)
  const oldEvents = trackNativeEvents(counting.video)
  cleanups.push(oldEvents.restore)
  const values: unknown[] = [],
    stop = h.gateway.watch("player", value => values.push(value))
  const next = installRawPlayer(h.doc, "synthetic-replacement-holder", rawPlayer(syntheticNextVideo))
  counting.video.replaceWith(next.video)
  next.root.remove()
  counting.update(rawPlayer(syntheticNextVideo))
  h.setNavigation(rawNavigation("watch", syntheticNextVideo))
  window.history.replaceState(null, "", `https://www.youtube.com/watch?v=${syntheticNextVideo}`)
  counting.video.dispatchEvent(new Event("timeupdate"))
  expect(values).toEqual([])
  counting.root.dispatchEvent(new Event("onVideoDataChange"))
  expect(oldEvents.active()).toBe(0)
  const afterIdentity = values.length
  next.video.dispatchEvent(new Event("timeupdate"))
  expect(values.length).toBe(afterIdentity + 1)
  expect(values.at(-1)).toHaveProperty("videoId", syntheticNextVideo)
  oldEvents.stale("timeupdate", new Event("timeupdate"))
  expect(values.length).toBe(afterIdentity + 1)
  stop()
})

const allWatches = Object.keys(readWatches) as (keyof typeof readWatches)[]
function presence(page: ReturnType<typeof createLiveReadPort>) {
  return Object.fromEntries(allWatches.map(id => [id, page.has(readWatches[id])]))
}
function bothSitesFurniture(doc: Document) {
  installRawPlayer(doc)
  const app = doc.createElement("ytmusic-app")
  defineRaw(app, "queue", { getItems: () => [rawQueueItem()] })
  doc.body.append(app)
  cleanups.push(
    defineRaw(window.navigator, "mediaSession", { metadata: { title: "Song", artist: "Artist", artwork: [] } }),
    defineRaw(window, "ytcfg", { get: (key: string) => (key === "LOGGED_IN" ? false : undefined) })
  )
  return {
    musicState: { read: () => ({ castStatus: rawCastStatus() }) },
    castPlayer: { read: () => false },
    queueChanges: { onChange: () => () => {} }
  }
}

test("a YouTube page answers its own players and cards, and none of YouTube Music's reads", () => {
  const doc = document.implementation.createHTMLDocument("Synthetic YouTube"),
    bindings = bothSitesFurniture(doc)
  installRawPlayer(doc, "shorts-player")
  const lockup = doc.createElement("yt-lockup-view-model")
  defineRaw(lockup, "rawProps", { data: () => ({}) })
  doc.body.append(lockup)
  const page = createLiveReadPort({ site: wwwLiveReads, window, document: doc, bindings })
  cleanups.push(() => page.dispose())
  expect(presence(page)).toEqual({
    identity: true,
    navigation: false,
    location: true,
    watchPlayer: true,
    shortsPlayer: true,
    targetData: true,
    targetContext: false,
    mediaMetadata: false,
    musicQueue: false,
    musicState: false,
    castPlayer: false,
    queueChanges: false
  })
  expect(page.read("shortsPlayer")).toHaveProperty("videoData")
  for (const what of ["targetContext", "mediaMetadata", "musicQueue", "musicState", "castPlayer"] as const) expect(page.read(what, lockup)).toBeUndefined()
})

test("a YouTube Music page answers its own reads, and no Shorts player or modern YouTube card", () => {
  const doc = document.implementation.createHTMLDocument("Synthetic YouTube Music"),
    bindings = bothSitesFurniture(doc),
    row = doc.createElement("ytmusic-responsive-list-item-renderer")
  defineRaw(row, "data", rawListRow())
  doc.body.append(row)
  const page = createLiveReadPort({ site: musicLiveReads, window, document: doc, bindings })
  cleanups.push(() => page.dispose())
  expect(presence(page)).toEqual({
    identity: true,
    navigation: false,
    location: true,
    watchPlayer: true,
    shortsPlayer: false,
    targetData: true,
    targetContext: true,
    mediaMetadata: true,
    musicQueue: true,
    musicState: true,
    castPlayer: true,
    queueChanges: true
  })
  expect(page.read("shortsPlayer")).toBeUndefined()
  expect(page.read("targetData", row)).toEqual(rawListRow())
  expect(page.read("targetContext", row)).toEqual({ inAutomix: false })
  expect(page.read("mediaMetadata")).toEqual({ title: "Song", artist: "Artist", artwork: [] })
  expect(page.read("musicQueue")).toEqual([rawQueueItem()])
  expect(page.read("musicState")).toEqual({ castStatus: rawCastStatus() })
  expect(page.read("castPlayer")).toBe(false)
  row.remove()
  const lockup = doc.createElement("yt-lockup-view-model")
  defineRaw(lockup, "lockupViewModel", { metadata: { lockupMetadataViewModel: {} } })
  doc.body.append(lockup)
  expect(page.has(readWatches.targetData)).toBe(false)
  expect(page.read("targetData", lockup)).toBeUndefined()
  expect(page.read("targetContext", lockup)).toEqual({ inAutomix: false })
})
