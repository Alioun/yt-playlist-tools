import type { JobOf, SetVideoId } from "../shared/contracts"
import type { PlaylistId, VideoId } from "../shared/model/validation"
import { field } from "../page/read-parsers"
import { failure, Miss, Skip, video } from "./run"
import type { Run } from "./run"

// Public videos by the Blender Foundation. Each write check uses its own, so no check repeats a write that another left unconfirmed.
const film = video("aqz-KE-bpKQ")
const other = video("eRsGyueVLvQ")
const singles = ["R6MlUcmOul8", "TLkA0RELQ1g", "Y-rmzh0PI3c", "WhWc3b3KhnY", "UXqq0ZvbOnk"].map(video)
const pairs = ["_cMxraX_5RE", "SkVqJ1SGeL0", "mN0zPOpADL4", "u9lj-c29dxI", "lqiN98z6Dak", "eRsGyueVLvQ"].map(video)
const twice = video("jNQXAC9IVRw")
const forKids = video("XqZsoesa55w")
const channel = "@BlenderOfficial"

const watch = (id: string) => `https://www.youtube.com/watch?v=${id}`
export const wwwStart = watch(film)
/** An ad can run first, and the player says nothing about the video until it ends. */
const adBreak = 120_000
/** A new playlist takes a while to show up in YouTube's lists. */
const listed = 45_000

type Added = { videoId: VideoId; setVideoId: SetVideoId | null }

export async function checkWww(run: Run, name: string): Promise<void> {
  const { ask, check, data, each, until } = run
  let list: { id: PlaylistId; title: string } | undefined
  const scratch = () => {
    if (!list) throw new Skip("No scratch playlist was created.")
    return list.id
  }
  const missingList = "The scratch playlist didn't appear."
  const holds = (videoId: VideoId, expected: boolean) =>
    until(async () => (await run.rows(videoId))?.some(row => row.id === list?.id && row.contains === expected), listed, "YouTube's playlist list doesn't show the change.")

  /** The player plays, its methods answer and its position moves. */
  async function plays(where: "watch" | "shorts", videoIds?: readonly string[]): Promise<void> {
    let before: number | undefined
    await until(
      async () => {
        await ask({ do: "play" })
        const { data: seen, methods } = await ask({ do: "player" })
        const pos = field(seen, "pos")
        const videoId = field(seen, "videoId")
        if (field(seen, "ad") !== false || field(seen, "player") !== where || typeof pos !== "number") return false
        const moved = before !== undefined && pos > before
        before = pos
        return methods && moved && field(seen, "playing") === true && typeof field(seen, "len") === "number" && typeof videoId === "string" && (!videoIds || videoIds.includes(videoId))
      },
      adBreak,
      "The player's readings didn't arrive."
    )
  }

  await check("watch-player", () => plays("watch", [film]))
  await each("account", async route => {
    const account = await data({ kind: "account" }, route)
    if (!account.signedIn || account.datasyncId !== run.account) throw new Miss("The page names another account.")
  })
  await checkAccountLabel(run, name)

  await each("videoInfo", async route => {
    const card = await until(() => ask({ do: "choose" }), 30_000, "No video card is on the page.")
    const info = await data({ kind: "videoInfo" }, route, true)
    if (info.videoId !== field(card.data, "videoId")) throw new Miss("The card names another video.")
  })
  await each("openCardMenu", async route => {
    const card = await until(() => ask({ do: "choose" }), 30_000, "No video card is on the page.")
    await data({ kind: "openCardMenu", videoId: video(String(field(card.data, "videoId"))), at: card.at }, route, true)
    await ask({ do: "press", what: "close" })
  })
  await each("channelOf", async route => {
    // The page knows only the playing video's channel, so the request route asks about another video.
    const { channelId } = await data({ kind: "channelOf", videoId: route.startsWith("page-read.") ? film : other }, route)
    if (!channelId) throw new Miss("No channel came back.")
  })
  await each("resolveChannel", async route => {
    await data({ kind: "resolveChannel", input: channel }, route)
  })

  await each("create", async route => {
    const made = await run.create(route)
    list ??= made
  })
  await check("scratch-playlist", async () => {
    const id = scratch()
    const row = await until(async () => (await run.rows(film))?.find(found => found.id === id), listed, missingList)
    if (row.title !== list?.title || row.privacy !== "PRIVATE") throw new Miss("The scratch playlist isn't private, or has another name.")
  })
  await each("membership", async route => {
    const id = scratch()
    await until(async () => (await data({ kind: "membership", videoId: film }, route)).some(row => row.id === id && row.contains === false), listed, missingList)
  })
  await each("playlists", async route => {
    const id = scratch()
    await until(async () => (await data({ kind: "playlists" }, route)).some(row => row.id === id), listed, missingList)
  })
  await each("ownedPlaylists", async route => {
    const id = scratch()
    await until(async () => (await data({ kind: "ownedPlaylists" }, route)).includes(id), listed, missingList)
  })

  const spare = [...singles]
  const added: Added[] = []
  await each("add", async route => {
    const videoId = take(spare)
    const { setVideoId } = await data({ kind: "add", playlistId: scratch(), videoId }, route)
    added.push({ videoId, setVideoId })
    await holds(videoId, true)
  })
  await each("remove", async route => {
    const { videoId, setVideoId } = take(added)
    await data({ kind: "remove", playlistId: scratch(), ...(setVideoId ? { setVideoId } : { videoId }) }, route)
    await holds(videoId, false)
  })
  const sparePairs = [...pairs]
  const batches: { videoId: VideoId; setVideoId: SetVideoId }[][] = []
  await each("addBatch", async route => {
    const videoIds = [take(sparePairs), take(sparePairs)]
    const { results } = await data({ kind: "addBatch", playlistId: scratch(), videoIds }, route)
    const entries = results.flatMap(({ videoId, setVideoId }) => (setVideoId ? [{ videoId, setVideoId }] : []))
    if (entries.length === videoIds.length) batches.push(entries)
    if (results.some(entry => entry.failure)) throw new Miss("YouTube refused one of the videos.")
    for (const videoId of videoIds) await holds(videoId, true)
  })
  await each("removeBatch", async route => {
    const batch = take(batches)
    const { removed } = await data({ kind: "removeBatch", playlistId: scratch(), setVideoIds: batch.map(entry => entry.setVideoId) }, route)
    if (removed !== batch.length) throw new Miss("Not every video was removed.")
    for (const { videoId } of batch) await holds(videoId, false)
  })

  /** Passes when YouTube refuses with a code the product maps to its own message (`batchFailure` in the add flow). */
  async function refused(job: JobOf<"add">, codes: readonly string[]): Promise<void> {
    const { result } = await run.send(job)
    if (result.ok) throw new Miss("YouTube accepted a video it should refuse.")
    if (!codes.includes(result.status ?? "")) throw new Miss(failure(result))
  }
  await check("duplicate", async () => {
    const job = { kind: "add" as const, playlistId: scratch(), videoId: twice }
    await data(job)
    await holds(twice, true)
    const { result } = await run.send(job)
    if (!result.ok && result.status !== "STATUS_VIDEO_ALREADY_IN_PLAYLIST") throw new Miss(failure(result))
  })
  await check("deleted-playlist", async () => {
    const doomed = await run.create()
    await run.drop(doomed.id)
    await refused({ kind: "add", playlistId: doomed.id, videoId: film }, ["STATUS_PLAYLIST_NOT_FOUND"])
  })

  // Leaving the watch page for the home page keeps the page alive and opens the miniplayer, which the queue lives in.
  await ask({ do: "press", what: "home" })
  await until(async () => (await ask({ do: "status" })).path === "/", 30_000, "").catch(error => {
    if (!(error instanceof Miss)) throw error
  })
  const queued = [film, ...pairs.slice(0, 2)]
  await each("queueAddList", async route => {
    const { confirmed } = await data({ kind: "queueAddList", videoIds: queued }, route)
    if (!confirmed) throw new Miss("The queue didn't show the videos.")
  })
  await check("miniplayer", async () => {
    if ((await ask({ do: "status" })).path !== "/") throw new Skip("The home page didn't open.")
    await plays("watch")
  })
  let undo: { listId: JobOf<"queueUndo">["listId"]; setVideoId: SetVideoId } | undefined
  await each("queueAdd", async route => {
    const result = await data({ kind: "queueAdd", videoId: singles[3] ?? film }, route)
    if (!result.confirmed) throw new Miss("The queue didn't show the video.")
    undo = result.undo
  })
  await each("queueUndo", async route => {
    if (!undo) throw new Skip("No queue entry was added.")
    await data({ kind: "queueUndo", ...undo }, route)
  })
  await each("queuePlayNext", async route => {
    await data({ kind: "queuePlayNext", videoId: singles[4] ?? film }, route)
  })

  await check("made-for-kids", async () => {
    await run.go(watch(forKids))
    await until(
      async () => {
        await ask({ do: "play" })
        const { data: seen } = await ask({ do: "player" })
        return field(seen, "videoId") === forKids && field(seen, "content") === "made-for-kids"
      },
      adBreak,
      "The player doesn't mark the video as made for kids."
    )
    await refused({ kind: "add", playlistId: scratch(), videoId: forKids }, ["STATUS_VIDEO_UNAVAILABLE", "STATUS_VIDEO_NOT_FOUND"])
  })
  await check("shorts-player", async () => {
    await run.go("https://www.youtube.com/shorts")
    await plays("shorts")
  })
}

function take<T>(from: T[]): T {
  const next = from.shift()
  if (next === undefined) throw new Skip("An earlier check left nothing to work with.")
  return next
}

/** The page read needs YouTube's own account menu to have loaded once. */
export async function checkAccountLabel(run: Run, name: string): Promise<void> {
  await run.each("accountLabel", async route => {
    const read = route.startsWith("page-read.")
    // YouTube can show the button well after the page is ready. The press answers true once it clicked, so it clicks once.
    if (read) await run.until(() => run.ask({ do: "press", what: "account" }), 30_000, "The account button isn't on the page.")
    const label = await run
      .until(
        async () => {
          const { result } = await run.send({ kind: "accountLabel" }, route)
          return result.ok ? result.data : read ? null : Promise.reject(new Miss(failure(result)))
        },
        15_000,
        "The account menu didn't load."
      )
      .finally(() => (read ? run.ask({ do: "press", what: "close" }) : undefined))
    if (label.name !== name) throw new Miss("The route names another account.")
  })
}
