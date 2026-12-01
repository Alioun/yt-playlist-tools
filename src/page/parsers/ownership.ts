import { isPlaylistId, type PlaylistId } from "../../shared/model/validation"
import { field } from "../read-parsers"
import { nodes, type PageRows } from "./playlists"

/** An add-to-list entry. `byline` marks an entry that names the channel that made it, which only another channel's playlist has. */
export type AddToEntry = { readonly id: PlaylistId; readonly byline: boolean }
/** A Playlists-page lockup. `deletable` marks a lockup whose menu deletes it, which only the account's own playlists offer. */
export type LibraryEntry = { readonly id: PlaylistId; readonly deletable: boolean }

const watchLater = ((id: string): PlaylistId => {
  if (!isPlaylistId(id)) throw new Error("Invalid fixed playlist")
  return id
})("WL")

// One answer's item list: the first page's own list, or the items a continuation appends. Anything else is unrecognised.
function itemList(body: unknown, own: readonly unknown[]): unknown[] | undefined {
  const actions = field(body, "onResponseReceivedActions")
  const appended = Array.isArray(actions) ? actions.map(action => field(action, "appendContinuationItemsAction", "continuationItems")) : []
  const lists = [...own, ...appended].filter(list => list !== undefined)
  return lists.length === 1 && Array.isArray(lists[0]) ? lists[0] : undefined
}
// The list's last item may be the marker for the next page. Every other item must be an entry `read` recognises.
function pageRows<T>(list: readonly unknown[] | undefined, read: (item: unknown) => T | undefined): PageRows<T> | undefined {
  if (!list) return
  const rows: T[] = []
  let continuation: string | undefined
  for (const [index, item] of list.entries()) {
    const marker = field(item, "continuationItemRenderer")
    if (marker !== undefined) {
      const token = field(marker, "continuationEndpoint", "continuationCommand", "token")
      if (index !== list.length - 1 || typeof token !== "string" || token.length === 0 || token.length > 8192) return
      continuation = token
      continue
    }
    const row = read(item)
    if (row === undefined) return
    rows.push(row)
  }
  return { rows, ...(continuation === undefined ? {} : { continuation }) }
}

/** One page of `playlist/get_add_to_playlist`: its `playlistAddToOptionRenderer` entries in order. */
export function parseAddToOwnership(body: unknown): PageRows<AddToEntry> | undefined {
  const contents = field(body, "contents")
  const own = Array.isArray(contents) ? contents.map(item => field(item, "addToPlaylistRenderer", "playlists")) : []
  return pageRows(itemList(body, own), item => {
    const option = field(item, "playlistAddToOptionRenderer")
    const id = field(option, "playlistId")
    return isPlaylistId(id) ? { id, byline: field(option, "shortBylineText") !== undefined } : undefined
  })
}

/** One page of the Playlists page (`FEplaylist_aggregation`): its lockups in order, each with whether its menu deletes it. */
export function parseLibraryOwnership(body: unknown): PageRows<LibraryEntry> | undefined {
  const tabs = field(body, "contents", "twoColumnBrowseResultsRenderer", "tabs")
  const own = Array.isArray(tabs) ? tabs.map(tab => field(tab, "tabRenderer", "content", "richGridRenderer", "contents")) : []
  return pageRows(itemList(body, own), item => {
    const lockup = field(item, "richItemRenderer", "content", "lockupViewModel")
    const id = field(lockup, "contentId")
    if (!isPlaylistId(id)) return
    const deletes = nodes(field(lockup, "metadata", "lockupMetadataViewModel", "menuButton")).flatMap(node => {
      const endpoint = field(node, "deletePlaylistEndpoint")
      return endpoint === undefined ? [] : [field(endpoint, "playlistId")]
    })
    // A menu that deletes some other playlist isn't a shape anyone has seen.
    if (deletes.some(target => target !== id)) return
    return { id, deletable: deletes.length > 0 }
  })
}

// Each ID once. An ID that repeats with the other answer makes the whole reading unusable.
function flagged<T extends { readonly id: PlaylistId }>(entries: readonly T[], flag: (entry: T) => boolean): Map<PlaylistId, boolean> | undefined {
  const flags = new Map<PlaylistId, boolean>()
  for (const entry of entries) {
    const value = flag(entry)
    if (flags.get(entry.id) === !value) return
    flags.set(entry.id, value)
  }
  return flags
}

/**
 * The playlists the signed-in account owns, or undefined when the two readings disagree (ACC-35). The add-to list holds the
 * account's own playlists, Watch later and collaborative playlists, and only a collaborative one names its maker. The Playlists
 * page also lists saved playlists, Liked and mixes, and only the account's own playlists offer Delete. The account owns a
 * playlist when both say so, plus its Watch later, which the add-to list must hold.
 */
export function ownedPlaylistIds(addTo: readonly AddToEntry[], library: readonly LibraryEntry[]): PlaylistId[] | undefined {
  const plain = flagged(addTo, entry => !entry.byline),
    deletable = flagged(library, entry => entry.deletable)
  if (!plain || !deletable || plain.get(watchLater) !== true) return
  const fromAddTo = [...plain].flatMap(([id, owned]) => (owned && id !== watchLater ? [id] : []))
  const fromLibrary = new Set([...deletable].flatMap(([id, owned]) => (owned ? [id] : [])))
  if (fromAddTo.length !== fromLibrary.size || fromAddTo.some(id => !fromLibrary.has(id))) return
  return [...fromAddTo, watchLater]
}
