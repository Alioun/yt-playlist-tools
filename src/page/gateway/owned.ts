import type { Answered, OwnedRead, Send } from "./answers"
import type { RequestRoute } from "./port"
import { continuationFor, playlistsPage } from "./requests"
import type { PageRows } from "../parsers/playlists"
import { ownedPlaylistIds, parseAddToOwnership, parseLibraryOwnership } from "../parsers/ownership"

/** The playlists the account owns: the add-to list and the Playlists page, each through its continuations, when both agree (ACC-35). */
export const readOwnedPlaylists: OwnedRead = async (first, send, unrecognised) => {
  const addTo = await pages(first, "playlist/get_add_to_playlist", parseAddToOwnership, send, unrecognised)
  if (addTo.kind === "failure") return addTo
  const library = await send(playlistsPage())
  if (library.kind === "failure") return library
  const owned = await pages(library, "browse", parseLibraryOwnership, send, unrecognised)
  if (owned.kind === "failure") return owned
  // Readings that disagree are no answer, so the 1.x setup stays unclaimed rather than losing a playlist.
  const ids = ownedPlaylistIds(addTo.rows, owned.rows)
  return ids ? { kind: "parsed", data: ids, route: owned.route } : { kind: "failure", failure: { ok: false, reason: "unavailable" } }
}

// Every page of one list: at most 20 answers, and each continuation token once, as the membership and playlists jobs read theirs.
async function pages<T>(
  first: Answered,
  path: "browse" | "playlist/get_add_to_playlist",
  parse: (body: unknown) => PageRows<T> | undefined,
  send: Send,
  unrecognised: (route: RequestRoute, body: unknown) => void
) {
  const rows: T[] = [],
    tokens = new Set<string>()
  let page = first
  for (let count = 0; count < 20; count++) {
    const parsed = parse(page.answer.body)
    if (!parsed || (parsed.continuation !== undefined && tokens.has(parsed.continuation))) break
    rows.push(...parsed.rows)
    if (parsed.continuation === undefined) return { kind: "rows" as const, rows, route: page.route }
    tokens.add(parsed.continuation)
    const next = await send(continuationFor(path, parsed.continuation))
    if (next.kind === "failure") return next
    page = next
  }
  unrecognised(page.route, page.answer.body)
  return { kind: "failure" as const, failure: { ok: false as const, reason: "unavailable" as const } }
}
