import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"
import { chromium, type BrowserContext, type Locator, type Page } from "playwright"
import { feature } from "./needles"
import { finish, report, wall, type Check, type Site } from "./outcome"
import type {} from "./page"
import { refusal, type NeedsVideo } from "./refusal"

/**
 * Installs one built Chromium extension in a fresh profile and uses it on live YouTube and YouTube Music, signed out.
 * `--build` names the build's folder and `--source` the source it was built from, so the same watch tests the development
 * build and a release candidate. The checks that read a page directly run that source's own page code.
 */
const { values } = parseArgs({ options: { build: { type: "string", default: ".output/chrome-mv3" }, source: { type: "string", default: "src" }, json: { type: "string" } } })

/** Raised when YouTube stops the watch from looking, which says nothing about the product. */
class Blocked extends Error {}
/**
 * One thing to look at. `look` answers with the miss in plain words, or undefined when all is well. A step that `needsVideo`
 * may miss once YouTube refuses to play the video at this address, which then says nothing about the product.
 */
type Step = {
  readonly id: string
  readonly what: string
  readonly breaks: readonly string[]
  readonly needsVideo?: NeedsVideo
  look(page: Page): Promise<string | undefined>
}
/** One page and what the watch does there, in order. */
type Stage = { readonly site: Site; readonly url: string; readonly ready: string; readonly steps: readonly Step[] }

const patience = 10_000

/** Asks again until there is an answer, and gives up with undefined. */
async function until<T>(ask: () => Promise<T | undefined>, limit = patience): Promise<T | undefined> {
  const end = Date.now() + limit
  for (;;) {
    const value = await ask()
    if (value !== undefined || Date.now() > end) return value
    await new Promise<void>(done => setTimeout(done, 250))
  }
}
const firstLine = (error: unknown) => String(error instanceof Error ? error.message : error).split("\n")[0]!

/** What stands between the watch and the page now, if anything. */
async function blockade(page: Page, status = 200): Promise<string | undefined> {
  const body = page.locator("body")
  const seen = wall({ url: page.url(), status, text: await body.innerText({ timeout: 2_000 }).catch(() => "") })
  if (seen) return seen
  if (await page.locator("ytd-consent-bump-v2-lightbox:visible").count()) return "YouTube's cookie banner covers the page"
  return undefined
}
async function open(page: Page, { url, ready }: Stage, script: string): Promise<void> {
  const answer = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 20_000 }).catch(() => undefined)
  const why = answer ? await blockade(page, answer.status()) : "The page didn't load"
  if (why) throw new Blocked(why)
  const shown = await until(async () => ((await page.locator(ready).filter({ visible: true }).count()) ? true : undefined), 20_000)
  if (!shown) throw Error(`The page never showed ${ready}`)
  await page.evaluate(script)
}

async function attempt(context: BrowserContext, stage: Stage, script: string): Promise<Check[]> {
  const page = await context.newPage()
  const checks: Check[] = []
  let opened: { outcome: Check["outcome"]; detail: string } | undefined
  const judge = async (error: unknown, needsVideo?: NeedsVideo) => {
    let why = error instanceof Blocked ? error.message : await blockade(page).catch(() => undefined)
    if (!why && needsVideo) why = await refusal(page, needsVideo).catch(() => undefined)
    return { outcome: why ? ("inconclusive" as const) : ("red" as const), detail: why ?? firstLine(error).replace(/\.$/, "") }
  }
  try {
    try {
      await open(page, stage, script)
    } catch (error) {
      opened = await judge(error)
    }
    for (const { id, what, breaks, needsVideo, look } of stage.steps) {
      let result = opened
      const start = Date.now()
      try {
        if (!result) {
          const miss = await look(page)
          result = miss === undefined ? { outcome: "green", detail: "Worked" } : await judge(miss, needsVideo)
        }
      } catch (error) {
        result = await judge(error, needsVideo)
      }
      checks.push({ id, site: stage.site, what, breaks, ...result })
      console.error(`${((Date.now() - start) / 1000).toFixed(1).padStart(5)} s  ${result.outcome}  ${id}${result.outcome === "green" ? "" : `: ${result.detail}`}`)
    }
  } finally {
    await page.close()
  }
  return checks
}
/** One slow page is no change at YouTube, so a stage with a miss runs once more. A real change misses twice. */
async function run(context: BrowserContext, stage: Stage, script: string): Promise<{ checks: Check[]; notes: string[] }> {
  const before = await attempt(context, stage, script)
  if (!before.some(check => check.outcome === "red")) return { checks: before, notes: [] }
  const checks = await attempt(context, stage, script)
  const recovered = before.filter((check, index) => check.outcome === "red" && checks[index]!.outcome === "green")
  return { checks, notes: recovered.map(check => `Worked only on the second try: ${check.site}: ${check.what} [${check.id}]. First try: ${check.detail}`) }
}

/** Whether a person could click the button: it has a size, it shows, it is enabled, and nothing covers its middle. */
async function clickable(buttons: Locator): Promise<string | undefined> {
  const button = buttons.first()
  if (!(await until(async () => ((await button.count()) ? true : undefined)))) return "The button never appeared"
  let miss = ""
  const seen = await until(async () => {
    miss = await button.evaluate(node => {
      const { x, y, width, height } = node.getBoundingClientRect()
      if (width < 16 || height < 16 || !node.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return "hidden"
      if (node.matches(":disabled, [aria-disabled='true']")) return "disabled"
      const [middleX, middleY] = [x + width / 2, y + height / 2]
      if (node.contains((node.getRootNode() as Document | ShadowRoot).elementFromPoint(middleX, middleY))) return ""
      const top = document.elementFromPoint(middleX, middleY)
      return top ? `covered by ${top.localName}${top.id && `#${top.id}`}` : "outside the window"
    })
    return miss ? undefined : true
  })
  return seen ? undefined : `The button is there, but it is ${miss}`
}
const first = (page: Page, selector: string) => page.locator(selector).filter({ visible: true }).first()

async function hooks(page: Page, ids: readonly string[]): Promise<string | undefined> {
  let missing: string[] = [...ids]
  await until(async () => {
    const found = await page.evaluate(() => window.pageCheck.probe())
    missing = ids.filter(id => !found[id])
    return missing.length === 0 ? true : undefined
  })
  return missing.length ? `Missing: ${missing.join(", ")}` : undefined
}
/** The product's reading of the first visible card has to name the video that card links to. */
async function readsVideo(page: Page, card: string): Promise<string | undefined> {
  let miss = "No card to read appeared"
  const right = await until(async () => {
    const read = await page.evaluate(card => window.pageCheck.card(card), card)
    if (read) miss = read.video ? "The product reads another video than the one the card links to" : "The product can't read which video it is"
    return read?.video && read.video === read.linked ? true : undefined
  })
  return right ? undefined : miss
}
const queueSlot = 'pp-overlay .slot[data-slot="queue"] button'
/** Perchling 2.0 leaves a thumbnail alone when YouTube shows its own queue button there. */
const ownQueueButton = "[aria-label='Add to queue' i]"
/** Moves the pointer onto the target until one of the buttons it brings up is there. The page may still be moving the first time. */
async function point(page: Page, target: Locator, buttons: Locator): Promise<void> {
  await until(async () => {
    await target.scrollIntoViewIfNeeded()
    await page.mouse.move(1, 1)
    await target.hover()
    return until(async () => ((await buttons.count()) ? true : undefined), 2_000)
  })
}
async function queueButton(page: Page, image: string): Promise<string | undefined> {
  const ours = page.locator(queueSlot)
  const theirs = page.locator(ownQueueButton).filter({ visible: true })
  await point(page, first(page, image), ours.or(theirs))
  return clickable((await ours.count()) ? ours : (await theirs.count()) ? theirs : ours)
}
/** Asks again until there is an answer, and sits through an ad first, because an ad says nothing about the video behind it. */
async function afterAds<T>(page: Page, ask: () => Promise<T | undefined>): Promise<T | undefined> {
  const end = Date.now() + 60_000
  let quiet = Date.now() + patience
  for (;;) {
    const value = await ask()
    if (value !== undefined) return value
    if (await page.locator("#movie_player.ad-showing").count()) {
      if (Date.now() > end) throw new Blocked("Ads played for a whole minute")
      quiet = Date.now() + patience
      await first(page, ".ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern")
        .click({ timeout: 500 })
        .catch(() => undefined)
    } else if (Date.now() > quiet) return undefined
    await page.waitForTimeout(250)
  }
}
async function plays(page: Page, player: "watch" | "shorts"): Promise<string | undefined> {
  const moving = await afterAds(page, () =>
    page.evaluate(player => {
      const own = window.pageCheck.seen.player.flatMap(data => (data.ad || data.player !== player ? [] : [data.pos]))
      return own.length > 1 && own.at(-1)! > own[0]! ? true : undefined
    }, player)
  )
  return moving ? undefined : "The product hears nothing from the player"
}

const card = "ytd-video-renderer"
const thumbnail = `${card} a#thumbnail`
const shortId = (url: URL) => url.pathname.split("/")[2]
const shortCard = "ytm-shorts-lockup-view-model"
const gridCard = "ytd-rich-item-renderer yt-lockup-view-model:has(a[href^='/watch'])"
const buttonRow = "ytd-watch-metadata #top-level-buttons-computed"
/** A video beside the player. A mix links to a video too, but the product leaves mixes alone. */
const suggestion = "#related yt-lockup-view-model:has(a[href^='/watch']):not(:has(a[href*='list=']))"
/** YouTube draws a playlist's videos in either of two ways. */
const playlistCard = "ytd-playlist-video-renderer, ytd-browse[page-subtype=playlist] yt-lockup-view-model:has(a[href^='/watch'])"
const songs = (page: Page) => page.locator("ytmusic-responsive-list-item-renderer").filter({ visible: true })
const queue = (page: Page) => page.evaluate(() => window.pageCheck.queue())
const playerOpen = async (page: Page) => (await page.locator("ytmusic-app-layout[player-page-open]").count()) > 0
/** A song that starts from an empty queue opens the player over the results. Not every layout of the player bar has a button to close it. */
async function closePlayer(page: Page): Promise<void> {
  const closed = () => until(async () => ((await playerOpen(page)) ? undefined : true), 1_500)
  if (await closed()) return
  await page.keyboard.press("q")
  if (await closed()) return
  await page.locator("ytmusic-player-bar").click({ position: { x: 460, y: 20 } })
  if (!(await closed())) throw Error("The player still covers the search results")
}
/** Presses one of Perchling's buttons on a song and waits for YouTube Music's queue to hold that song in its place. */
async function press(page: Page, row: number, label: "Play next" | "Add to queue"): Promise<string | undefined> {
  await closePlayer(page)
  const before = await queue(page)
  if (!before) return "The product can't read the queue"
  const song = songs(page).nth(row)
  const id = new URL((await song.locator("a[href*='watch?v=']").first().getAttribute("href")) ?? "", page.url()).searchParams.get("v")
  const button = song.locator(`pp-music-actions button[aria-label^="${label}"]`)
  await point(page, song, button)
  const hidden = await clickable(button)
  if (hidden) return hidden
  const heard = await page.evaluate(() => window.pageCheck.seen.queue.length)
  await button.click()
  const grown = await until(async () => {
    const after = await queue(page)
    if (!after || after.videos.length <= before.videos.length) return undefined
    return after
  })
  if (!grown) return `The queue still holds ${before.videos.length} songs`
  const place = label === "Play next" ? before.current + 1 : before.videos.length
  if (!id || JSON.stringify(grown.videos) !== JSON.stringify(before.videos.toSpliced(place, 0, id))) return "The queue isn't the old one with this song in its place"
  if (grown.videos[grown.current] !== (before.videos[before.current] ?? id)) return "Another song is playing now"
  const told = await until(() =>
    page.evaluate(({ heard, ids }) => (window.pageCheck.seen.queue.slice(heard).some(change => JSON.stringify(change.ids) === ids) ? true : undefined), { heard, ids: JSON.stringify(grown.ids) })
  )
  return told ? undefined : "The product heard nothing about the longer queue"
}

const thumbnails = [feature.quickSave, feature.queue, feature.keys, feature.browserMenu]
const playing = [feature.autoAdd, feature.save, feature.keys]
const music = [feature.music, feature.musicKeys]
const stages: readonly Stage[] = [
  {
    site: "YouTube",
    url: "https://www.youtube.com/results?search_query=big+buck+bunny",
    ready: thumbnail,
    steps: [
      { id: "www.search.video", what: "A search result says which video it is", breaks: thumbnails, look: page => readsVideo(page, card) },
      {
        id: "www.search.quick-save-button",
        what: "The save button shows on a thumbnail",
        breaks: [feature.quickSave],
        async look(page) {
          const buttons = page.locator('pp-overlay .slot[data-slot="quick-save"] button')
          await point(page, first(page, thumbnail), buttons)
          return clickable(buttons)
        }
      },
      { id: "www.search.queue-button", what: "The queue button, Perchling's or YouTube's own, shows on a thumbnail", breaks: [feature.queue], look: page => queueButton(page, thumbnail) },
      {
        id: "www.search.queue-add",
        what: "The queue button puts the video in YouTube's queue",
        breaks: [feature.queue],
        async look(page) {
          const image = first(page, thumbnail)
          const id = new URL((await image.getAttribute("href"))!, page.url()).searchParams.get("v")
          const queued = () =>
            page.evaluate(() => {
              const manager = document.querySelector("yt-playlist-manager") as unknown as { getPlaylistData?(): { contents?: { playlistPanelVideoRenderer?: { videoId?: string } }[] } | null } | null
              const entries = manager?.getPlaylistData?.()?.contents
              return entries?.length ? entries.map(entry => entry.playlistPanelVideoRenderer?.videoId ?? "another kind of entry") : undefined
            })
          if (await queued()) return "This new tab already had a queue"
          await point(page, image, page.locator(queueSlot))
          await page.locator(queueSlot).click()
          // From 2.1 the button first asks which tab's queue to use when no tab has one.
          const here = page.getByText("Add to queue in this tab", { exact: true })
          await until(async () => (await queued()) ?? ((await here.count()) ? true : undefined))
          if (await here.count()) await here.click()
          const now = await until(queued)
          if (!now) return "YouTube's queue stayed empty"
          return now.length === 1 && now[0] === id ? undefined : "YouTube's queue holds something other than this video"
        }
      }
    ]
  },
  {
    site: "YouTube",
    url: "https://www.youtube.com/results?search_query=big+buck+bunny",
    ready: thumbnail,
    steps: [
      {
        id: "www.watch.navigation",
        what: "Opening a video from a search result is noticed",
        breaks: playing,
        async look(page) {
          const link = first(page, `${card} a#video-title`)
          const id = new URL((await link.getAttribute("href"))!, page.url()).searchParams.get("v")
          await link.click()
          const seen = await until(() => page.evaluate(id => (window.pageCheck.seen.nav.some(({ navigation }) => navigation.kind === "watch" && navigation.videoId === id) ? true : undefined), id))
          return seen ? undefined : "The product didn't notice the new page"
        }
      },
      { id: "www.watch.player", what: "The player reports how far the video has played", breaks: playing, needsVideo: true, look: page => plays(page, "watch") },
      {
        id: "www.watch.channel",
        what: "The page says which channel the video is from",
        breaks: [feature.autoAdd],
        needsVideo: "ytd-watch-metadata ytd-channel-name a",
        async look(page) {
          const found = await until(() =>
            page.evaluate(async () => {
              const info = await window.pageCheck.run({ kind: "videoInfo" })
              if (!info.ok) return undefined
              const channel = await window.pageCheck.run({ kind: "channelOf", videoId: (info.data as unknown as { videoId: never }).videoId })
              return channel.ok ? true : undefined
            })
          )
          return found ? undefined : "The product can't read the channel"
        }
      },
      {
        id: "www.watch.button",
        what: "The save button shows in the row below the video",
        breaks: [feature.save],
        needsVideo: buttonRow,
        look: page => clickable(page.locator(`${buttonRow} > pp-watch-button button`))
      },
      {
        id: "www.watch.hooks",
        what: "YouTube's own code answers where the product calls it",
        breaks: [feature.queue, ...playing],
        look: page => hooks(page, ["read.config.identity", "read.navigation", "read.location", "read.player.watch", "gateway.www.resolver", "gateway.www.signed-request", "gateway.www.plain-request"])
      },
      {
        id: "www.watch.suggestion",
        what: "A suggested video beside the player says which video it is",
        breaks: thumbnails,
        needsVideo: suggestion,
        look: page => readsVideo(page, suggestion)
      },
      {
        id: "www.watch.suggestion-queue-button",
        what: "The queue button, Perchling's or YouTube's own, shows on a suggested video",
        breaks: [feature.queue],
        needsVideo: suggestion,
        look: page => queueButton(page, `${suggestion} a.ytLockupViewModelContentImage`)
      }
    ]
  },
  {
    site: "YouTube",
    url: "https://www.youtube.com/@YouTube/videos",
    ready: gridCard,
    steps: [
      { id: "www.grid.video", what: "A video in a channel's grid says which video it is", breaks: thumbnails, look: page => readsVideo(page, gridCard) },
      {
        id: "www.grid.quick-save-button",
        what: "The save button shows on a video in a grid",
        breaks: [feature.quickSave],
        async look(page) {
          const buttons = page.locator('pp-overlay .slot[data-slot="quick-save"] button')
          await point(page, first(page, `${gridCard} a[href^='/watch']`), buttons)
          return clickable(buttons)
        }
      }
    ]
  },
  {
    site: "YouTube",
    // Popular Music Videos, a playlist YouTube keeps itself.
    url: "https://www.youtube.com/playlist?list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI",
    ready: playlistCard,
    steps: [{ id: "www.playlist.video", what: "A video on a playlist page says which video it is", breaks: thumbnails, look: page => readsVideo(page, playlistCard) }]
  },
  {
    site: "YouTube",
    url: "https://www.youtube.com/@YouTube/shorts",
    ready: shortCard,
    steps: [
      { id: "www.shorts.video", what: "A Short on a channel page says which video it is", breaks: thumbnails, look: page => readsVideo(page, shortCard) },
      {
        id: "www.shorts.navigation",
        what: "Opening a Short is noticed",
        breaks: [feature.autoAdd, feature.shorts, feature.keys],
        async look(page) {
          const link = first(page, `${shortCard} a[href^='/shorts/']`)
          const id = shortId(new URL((await link.getAttribute("href"))!, page.url()))
          await link.click()
          const seen = await until(() => page.evaluate(id => (window.pageCheck.seen.nav.some(({ navigation }) => navigation.kind === "shorts" && navigation.videoId === id) ? true : undefined), id))
          return seen ? undefined : "The product didn't notice the Short"
        }
      },
      { id: "www.shorts.player", what: "The Shorts player reports how far the Short has played", breaks: [feature.autoAdd, feature.keys], needsVideo: true, look: page => plays(page, "shorts") },
      {
        id: "www.shorts.button",
        what: "The save button shows beside a Short, once its setting is on",
        breaks: [feature.shorts],
        look: page => clickable(page.locator("pp-watch-button[kind=shorts] button"))
      },
      {
        id: "www.shorts.next",
        what: "The save button stays beside the next Short",
        breaks: [feature.shorts],
        async look(page) {
          const before = shortId(new URL(page.url()))
          await page.keyboard.press("ArrowDown")
          // YouTube draws every Short in the same element, so the player says when the next one is in it.
          const next = await until(async () => {
            const id = shortId(new URL(page.url()))
            const playing = await page.evaluate(() => (document.querySelector("#shorts-player") as unknown as { getVideoData?(): { video_id?: string } } | null)?.getVideoData?.()?.video_id)
            return id !== before && playing === id ? true : undefined
          })
          if (!next) return "The next Short never opened"
          const button = page.locator(":is(ytd-reel-video-renderer, ytd-reel-video-renderer-cow):has(#shorts-player) pp-watch-button[kind=shorts] button")
          await page.waitForTimeout(2_000)
          return clickable(button)
        }
      }
    ]
  },
  {
    site: "YouTube Music",
    url: "https://music.youtube.com/search?q=daft+punk",
    ready: "ytmusic-responsive-list-item-renderer",
    steps: [
      {
        id: "music.search.hooks",
        what: "YouTube Music's own code answers where the product calls it",
        breaks: music,
        look: page =>
          hooks(page, [
            "read.config.identity",
            "read.music.metadata",
            "read.music.queue",
            "read.music.state",
            "read.music.queue-changes",
            "gateway.music.network-manager",
            "gateway.music.menu-item",
            "gateway.music.queue-replay",
            "gateway.music.queue",
            "gateway.music.reorder",
            "gateway.music.service-endpoint",
            "gateway.music.navigation-endpoint"
          ])
      },
      {
        id: "music.search.start",
        what: "Play next on a search result starts an empty queue",
        breaks: music,
        async look(page) {
          if ((await queue(page))?.videos.length !== 0) return "The queue wasn't empty at the start"
          const miss = await press(page, 0, "Play next")
          await until(async () => ((await playerOpen(page)) ? true : undefined), 3_000)
          return miss
        }
      },
      { id: "music.search.add-to-queue", what: "Add to queue puts a song at the end of the queue", breaks: music, look: page => press(page, 1, "Add to queue") },
      { id: "music.search.play-next", what: "Play next puts a song right after the playing one", breaks: music, look: page => press(page, 2, "Play next") },
      {
        id: "music.search.song",
        what: "The playing song and how far it has played are noticed",
        breaks: music,
        needsVideo: true,
        async look(page) {
          const { videos, current } = (await queue(page)) ?? { videos: [], current: 0 }
          const moving = await afterAds(page, () =>
            page.evaluate(id => {
              const places = window.pageCheck.seen.nowPlaying.flatMap(song => (song && song.videoId === id ? [song.pos] : []))
              return places.length > 1 && places.at(-1)! > places[0]! ? true : undefined
            }, videos[current])
          )
          return moving ? undefined : "The product hears nothing about the song that plays"
        }
      }
    ]
  },
  {
    site: "YouTube Music",
    url: "https://music.youtube.com/",
    ready: "ytmusic-two-row-item-renderer",
    steps: [
      {
        id: "music.home.card-buttons",
        what: "The quick actions show on a cover",
        breaks: [feature.music],
        async look(page) {
          const buttons = page.locator("ytmusic-item-thumbnail-overlay-renderer pp-music-actions button")
          await point(page, first(page, "ytmusic-two-row-item-renderer"), buttons)
          return clickable(buttons)
        }
      }
    ]
  }
]

/** A copy of the build with one change: YouTube Music counts as allowed, because no script can answer Chromium's own prompt. */
async function prepare(folder: string): Promise<{ extension: string; version: string }> {
  const extension = join(folder, "extension")
  await cp(resolve(values.build), extension, { recursive: true })
  const file = join(extension, "manifest.json")
  const manifest = JSON.parse(await readFile(file, "utf8"))
  manifest.host_permissions.push(...(manifest.optional_host_permissions ?? []))
  delete manifest.optional_host_permissions
  await writeFile(file, JSON.stringify(manifest))
  return { extension, version: manifest.version }
}

/** Agrees to the disclosure and turns the buttons on through the messages the setup and settings pages send. */
async function setUp(context: BrowserContext): Promise<void> {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"))
  const page = await context.newPage()
  const change = (change: unknown) =>
    page.evaluate(async change => {
      const { runtime } = (
        globalThis as unknown as { chrome: { runtime: { getManifest(): { version: string }; sendMessage(message: unknown): Promise<{ result?: { outcome?: { kind?: string } } } | undefined> } } }
      ).chrome
      const answer = await runtime.sendMessage({ v: 1, build: `${runtime.getManifest().version}-production`, id: crypto.randomUUID(), kind: "ui.change", payload: { change } })
      return answer?.result?.outcome?.kind
    }, change)
  await page.goto(new URL("/onboarding.html", worker.url()).href)
  // Each release names the disclosure it shows, and refuses an agreement to any other. This build shows one of these.
  const selected = ["watch-button", "queue-button", "quick-save", "music-actions"]
  const agreed = await until(async () => {
    for (const displayedVersion of [1, 2, 3, 4]) if ((await change({ kind: "first-run-agree", displayedVersion, selected, syncOn: false, attempt: 1 })) === "agreed") return true
    return undefined
  })
  if (!agreed) throw Error("The extension refused the agreement, so none of its buttons can show")
  await page.goto(new URL("/options.html", worker.url()).href)
  if (!(await until(async () => ((await change({ kind: "option", field: "watchButton.shorts", value: true })) === "confirmed" ? true : undefined))))
    throw Error("The extension refused to turn on its Shorts button")
  const wanted = ["pp-www", "pp-www-page", "pp-music", "pp-music-page"]
  const registered = await until(() =>
    page.evaluate(async wanted => {
      const { scripting } = (globalThis as unknown as { chrome: { scripting: { getRegisteredContentScripts(): Promise<{ id: string }[]> } } }).chrome
      const ids = (await scripting.getRegisteredContentScripts()).map(({ id }) => id)
      return wanted.every(id => ids.includes(id)) ? true : undefined
    }, wanted)
  )
  if (!registered) throw Error("The extension didn't register its scripts for both sites")
  await page.close()
}

const folder = await mkdtemp(join(tmpdir(), "youtube-watch-"))
let context: BrowserContext | undefined
try {
  const { extension, version } = await prepare(folder)
  const bundle = await Bun.build({
    entrypoints: [join(import.meta.dir, "page.ts")],
    format: "iife",
    target: "browser",
    plugins: [{ name: "source", setup: build => void build.onResolve({ filter: /^\.\.\/\.\.\/src\// }, ({ path }) => ({ path: `${resolve(values.source, path.slice("../../src/".length))}.ts` })) }]
  })
  const script = await bundle.outputs[0]!.text()
  // Headless Chromium calls itself HeadlessChrome, which YouTube treats differently.
  const browser = await chromium.launch({ channel: "chromium" })
  const major = browser.version().split(".")[0]
  await browser.close()
  context = await chromium.launchPersistentContext(join(folder, "profile"), {
    channel: "chromium",
    locale: "en-US",
    viewport: { width: 1440, height: 900 },
    userAgent: `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, "--lang=en-US", "--mute-audio"]
  })
  context.setDefaultTimeout(patience)
  // The answer "Reject all" to YouTube's cookie banner.
  await context.addCookies([{ name: "SOCS", value: "CAI", domain: ".youtube.com", path: "/" }])
  await setUp(context)
  const checks: Check[] = []
  const notes = [`Tested the build of version ${version} in Chromium ${major}`]
  for (const stage of stages) {
    const result = await run(context, stage, script)
    checks.push(...result.checks)
    notes.push(...result.notes)
  }
  await finish(report("browser", checks, notes), values.json)
} finally {
  await context?.close()
  await rm(folder, { recursive: true, force: true })
}
