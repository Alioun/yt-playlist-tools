import type { ItemInfo, QueueItemId } from "../shared/contracts"
import { isNavigationEndpoint } from "../shared/contracts"
import { likeOf, Miss, probes, Skip } from "./run"
import type { Run } from "./run"
import { checkAccountLabel } from "./www"

const song = probes.music
export const musicStart = `https://music.youtube.com/watch?v=${song}`
const listed = 45_000

export async function checkMusic(run: Run, name: string): Promise<void> {
  const { ask, check, data, each, until } = run

  await each("account", async route => {
    const account = await data({ kind: "account" }, route)
    if (!account.signedIn || account.datasyncId !== run.account) throw new Miss("The page names another account.")
  })
  await checkAccountLabel(run, name)
  await each("nowPlaying", async route => {
    await until(
      async () => {
        await ask({ do: "play" })
        // An ad answers with a failure of its own.
        const { result } = await run.send({ kind: "nowPlaying" }, route)
        return result.ok && result.route === route && result.data?.videoId === song
      },
      120_000,
      "The player doesn't name the song."
    )
  })
  await each("castState", async route => {
    await data({ kind: "castState" }, route)
  })

  let row: ItemInfo | undefined
  await each("itemInfo", async route => {
    await until(() => ask({ do: "choose", videoId: song }), 30_000, "The song's queue row isn't on the page.")
    row = await data({ kind: "itemInfo" }, route, true)
    if (row.videoId !== song) throw new Miss("The row names another song.")
  })

  const added: QueueItemId[] = []
  const inQueue = async (id: QueueItemId) => (await ask({ do: "queue" }))?.ids.includes(id) === true
  await each("queueInsert", async route => {
    const endpoint = row?.endpoints.end
    if (!endpoint) throw new Skip("The song's row has no queue command.")
    const { ids } = await data({ kind: "queueInsert", endpoint, position: "end" }, route)
    added.push(...ids)
  })
  await each("queueMove", async route => {
    const id = added.at(-1)
    if (id === undefined || added.length < 2) throw new Skip("The run has fewer than two queue entries of its own.")
    const { moved } = await data({ kind: "queueMove", id, to: "next" }, route)
    if (!moved) throw new Miss("The entry didn't move.")
  })
  await each("queueRemove", async route => {
    const id = added.pop()
    if (id === undefined) throw new Skip("The run has no queue entry of its own.")
    await data({ kind: "queueRemove", id }, route)
    if (await inQueue(id)) throw new Miss("The entry is still in the queue.")
  })
  await each("queueReinsert", async route => {
    const queue = await ask({ do: "queue" })
    if (!queue) throw new Miss("The queue couldn't be read.")
    const { id } = await data({ kind: "queueReinsert", videoId: song, index: queue.current + 1 }, route)
    added.push(id)
  })
  await each("queueRemoveIds", async route => {
    if (!added.length) throw new Skip("The run has no queue entry of its own.")
    const ids = added.splice(0)
    const { removed } = await data({ kind: "queueRemoveIds", ids }, route)
    if (removed !== ids.length) throw new Miss("Not every entry was removed.")
  })

  await each("like", async route => {
    const before = await run.borrow(song)
    const like = before.like === "LIKE" ? "INDIFFERENT" : "LIKE"
    await data({ kind: "like", endpoint: likeOf(song, like) }, route)
    await run.songIs(song, { like })
    await run.restoreSong()
  })
  await each("library", async route => {
    const before = await run.borrow(song)
    await until(() => ask({ do: "choose", videoId: song }), 30_000, "The song's queue row isn't on the page.")
    const { endpoints } = await data({ kind: "itemInfo" }, undefined, true)
    if (!endpoints.library || endpoints.library.inLibrary !== before.inLibrary) throw new Miss("The row's library state differs from YouTube Music's.")
    const { inLibrary } = await data({ kind: "library", endpoint: endpoints.library.endpoint }, route, true)
    if (inLibrary === before.inLibrary) throw new Miss("The library state didn't change.")
    await run.songIs(song, { inLibrary })
    await run.restoreSong()
  })

  let list: Awaited<ReturnType<typeof run.create>> | undefined
  const scratch = () => {
    if (!list) throw new Skip("No scratch playlist was created.")
    return list.id
  }
  await each("create", async route => {
    const made = await run.create(route)
    list ??= made
  })
  await each("membership", async route => {
    const id = scratch()
    await until(async () => (await data({ kind: "membership", videoId: song }, route)).some(found => found.id === id), listed, "The scratch playlist didn't appear.")
  })
  await check("scratch-playlist", async () => {
    const id = scratch()
    const found = await until(async () => (await run.rows(song))?.find(entry => entry.id === id), listed, "The scratch playlist didn't appear.")
    // YouTube Music's list doesn't always name the privacy, which the create request pinned to private.
    if (found.title !== list?.title || (found.privacy ?? "PRIVATE") !== "PRIVATE") throw new Miss("The scratch playlist isn't private, or has another name.")
  })
  let entry: Awaited<ReturnType<typeof saved>> | undefined
  const saved = async (route: Parameters<Parameters<typeof each>[1]>[0]) => data({ kind: "save", playlistId: scratch(), videoId: song }, route)
  await each("save", async route => {
    entry = await saved(route)
  })
  await each("unsave", async route => {
    if (!entry) throw new Skip("No song was saved.")
    await data({ kind: "unsave", playlistId: scratch(), ...(entry.setVideoId ? { setVideoId: entry.setVideoId } : { videoId: song }) }, route)
  })
  await each("navigate", async route => {
    const endpoint: unknown = { browseEndpoint: { browseId: "FEmusic_home" } }
    if (isNavigationEndpoint(endpoint)) await data({ kind: "navigate", endpoint }, route)
  })
}
