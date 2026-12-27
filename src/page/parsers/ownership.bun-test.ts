import { expect, test } from "bun:test"
import captured from "../../../tools/live-checks/claim-ownership/specimen.json"
import { isPlaylistId, type PlaylistId } from "../../shared/model/validation"
import { ownedPlaylistIds, parseAddToOwnership, parseLibraryOwnership } from "./ownership"

function playlist(value: string): PlaylistId {
  if (!isPlaylistId(value)) throw Error("Invalid synthetic playlist")
  return value
}
// The 2026-12-01 capture's shape, with synthetic IDs: two playlists the account made, one collaborative playlist, two saved ones,
// a mix, Liked and Watch later.
const made = [playlist("PLsynthetic0003"), playlist("PLsynthetic0004")]
const collaborative = playlist("PLsynthetic0005aaaaaaaaaaaaaaaaaaa")
const saved = [playlist("PLsynthetic0006aaaaaaaaaaaaaaaaaaa"), playlist("PLsynthetic0007aaaaaaaaaaaaaaaaaaa")]
const [mix, liked, watchLater] = [playlist("LRsynthetic1"), playlist("LL"), playlist("WL")]

type Json = Record<string, unknown>
function object(value: unknown): Json {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw Error("Expected a specimen object")
  return value as Json
}
function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw Error("Expected a specimen list")
  return value
}
function at(value: unknown, ...keys: (string | number)[]): unknown {
  return keys.reduce<unknown>((node, key) => (typeof key === "number" ? list(node)[key] : object(node)[key]), value)
}
function specimen() {
  const copy: unknown = structuredClone(captured)
  const addTo = object(at(copy, "addTo", 0, "body")),
    library = object(at(copy, "library", 0, "body"))
  return {
    addTo,
    library,
    options: list(at(addTo, "contents", 0, "addToPlaylistRenderer", "playlists")),
    grid: list(at(library, "contents", "twoColumnBrowseResultsRenderer", "tabs", 0, "tabRenderer", "content", "richGridRenderer", "contents"))
  }
}
type Specimen = ReturnType<typeof specimen>
function option(s: Specimen, id: string): Json {
  return object(s.options.map(entry => object(object(entry).playlistAddToOptionRenderer)).find(entry => entry.playlistId === id))
}
function lockup(s: Specimen, id: string): Json {
  return object(s.grid.map(item => object(at(item, "richItemRenderer", "content", "lockupViewModel"))).find(entry => entry.contentId === id))
}
function strip(node: unknown, key: string): void {
  if (node === null || typeof node !== "object") return
  if (!Array.isArray(node)) delete (node as Json)[key]
  for (const inner of Object.values(node)) strip(inner, key)
}
function owned(s: Specimen) {
  const addTo = parseAddToOwnership(s.addTo),
    library = parseLibraryOwnership(s.library)
  if (!addTo || !library) return "unrecognised"
  return ownedPlaylistIds(addTo.rows, library.rows)
}
function continuation(token: string) {
  return { continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token, request: "CONTINUATION_REQUEST_TYPE_BROWSE" } } } }
}
function appended(items: unknown[]) {
  return { onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems: items } }] }
}

test("the account owns exactly the playlists it made, plus Watch later", () => {
  const s = specimen()
  expect(owned(s)).toEqual([...made, watchLater])
  // The specimen holds every kind the rule must leave out.
  const listed = parseLibraryOwnership(s.library)?.rows.map(row => row.id)
  expect(listed).toEqual(expect.arrayContaining([collaborative, ...saved, liked, mix, watchLater]))
  expect(parseAddToOwnership(s.addTo)?.rows).toContainEqual({ id: collaborative, byline: true })
})

test("an entry with an empty byline names no maker", () => {
  const s = specimen()
  option(s, watchLater).shortBylineText = {}
  expect(owned(s)).toEqual([...made, watchLater])
})

const disagreements: readonly (readonly [string, (s: Specimen) => void])[] = [
  ["a playlist it made loses its Delete action", s => strip(lockup(s, made[0] ?? ""), "deletePlaylistEndpoint")],
  ["a playlist it made names a maker in the add-to list", s => (option(s, made[1] ?? "").shortBylineText = option(s, collaborative).shortBylineText)],
  [
    "a playlist it made is missing from the add-to list",
    s => s.options.splice(s.options.indexOf(s.options.find(entry => object(object(entry).playlistAddToOptionRenderer).playlistId === made[0])), 1)
  ],
  ["the add-to list has no Watch later", s => s.options.splice(0, 1)],
  [
    "the collaborative playlist offers Delete",
    s => (object(at(lockup(s, collaborative), "metadata", "lockupMetadataViewModel")).menuButton = { deletePlaylistEndpoint: { playlistId: collaborative } })
  ],
  ["the collaborative playlist names no maker", s => delete option(s, collaborative).shortBylineText]
]
for (const [change, apply] of disagreements)
  test(`no answer when ${change}`, () => {
    const s = specimen()
    apply(s)
    expect(owned(s)).toBeUndefined()
  })

test("an entry of a kind nobody has seen leaves the page unrecognised", () => {
  const addTo = specimen()
  addTo.options.push({ playlistAddToOptionViewModel: { playlistId: "PLnew" } })
  expect(parseAddToOwnership(addTo.addTo)).toBeUndefined()
  const library = specimen()
  library.grid.push({ richItemRenderer: { content: { videoRenderer: { videoId: "synthetic01" } } } })
  expect(parseLibraryOwnership(library.library)).toBeUndefined()
  const elsewhere = specimen()
  object(at(lockup(elsewhere, made[0] ?? ""), "metadata", "lockupMetadataViewModel")).menuButton = { deletePlaylistEndpoint: { playlistId: made[1] } }
  expect(parseLibraryOwnership(elsewhere.library)).toBeUndefined()
})

test("a continuation page adds its entries, and only the list's last item can carry the next page", () => {
  const s = specimen()
  const first = s.grid.splice(0, 4)
  const page = parseLibraryOwnership({ contents: { twoColumnBrowseResultsRenderer: { tabs: [{ tabRenderer: { content: { richGridRenderer: { contents: [...first, continuation("next")] } } } }] } } })
  const next = parseLibraryOwnership(appended(s.grid))
  expect(page?.continuation).toBe("next")
  expect(next?.continuation).toBeUndefined()
  const options = specimen().options
  const addTo = parseAddToOwnership({ contents: [{ addToPlaylistRenderer: { playlists: [...options.slice(0, 2), continuation("more")] } }] })
  const rest = parseAddToOwnership(appended(options.slice(2)))
  expect(addTo?.continuation).toBe("more")
  expect(ownedPlaylistIds([...(addTo?.rows ?? []), ...(rest?.rows ?? [])], [...(page?.rows ?? []), ...(next?.rows ?? [])])).toEqual([...made, watchLater])
  expect(parseLibraryOwnership(appended([continuation("early"), ...first]))).toBeUndefined()
})

test("a page that also pages the older way is unrecognised, so later pages can't hide owned playlists", () => {
  const addTo = specimen()
  object(at(addTo.addTo, "contents", 0, "addToPlaylistRenderer")).continuations = [{ nextContinuationData: { continuation: "older" } }]
  expect(parseAddToOwnership(addTo.addTo)).toBeUndefined()
  const library = specimen()
  object(at(library.library, "contents", "twoColumnBrowseResultsRenderer", "tabs", 0, "tabRenderer", "content", "richGridRenderer")).continuations = [
    { nextContinuationData: { continuation: "older" } }
  ]
  expect(parseLibraryOwnership(library.library)).toBeUndefined()
})

test("a next-page marker anywhere but the list's last item, or a reload command, leaves the page unrecognised", () => {
  const withReload = (body: Json, items: unknown[]) => ({ ...body, onResponseReceivedActions: [{ reloadContinuationItemsCommand: { continuationItems: items } }] })
  const s = specimen()
  expect(parseAddToOwnership(withReload(s.addTo, [continuation("hidden")]))).toBeUndefined()
  expect(parseLibraryOwnership(withReload(s.library, [continuation("hidden")]))).toBeUndefined()
  // A reload that replaces the list with other entries, and no marker at all.
  expect(parseAddToOwnership(withReload(s.addTo, s.options.slice(0, 1)))).toBeUndefined()
  expect(parseLibraryOwnership(withReload(s.library, s.grid.slice(0, 1)))).toBeUndefined()
  const elsewhere = specimen()
  object(at(elsewhere.addTo, "contents", 0)).footer = continuation("hidden")
  expect(parseAddToOwnership(elsewhere.addTo)).toBeUndefined()
  object(at(elsewhere.library, "contents", "twoColumnBrowseResultsRenderer")).footer = continuation("hidden")
  expect(parseLibraryOwnership(elsewhere.library)).toBeUndefined()
})

test("an entry outside the list read, in any other list or command, leaves the page unrecognised", () => {
  for (const key of ["onResponseReceivedEndpoints", "onResponseReceivedCommands"]) {
    const s = specimen()
    const option = s.options.splice(-1, 1)
    expect(parseAddToOwnership({ ...s.addTo, [key]: [{ appendContinuationItemsAction: { continuationItems: option } }] })).toBeUndefined()
    const item = s.grid.splice(0, 1)
    expect(parseLibraryOwnership({ ...s.library, [key]: [{ appendContinuationItemsAction: { continuationItems: item } }] })).toBeUndefined()
  }
  const stray = specimen()
  const [option] = stray.options.splice(-1, 1)
  object(at(stray.addTo, "contents", 0)).elsewhere = option
  expect(parseAddToOwnership(stray.addTo)).toBeUndefined()
  const [item] = stray.grid.splice(0, 1)
  object(at(stray.library, "contents", "twoColumnBrowseResultsRenderer")).elsewhere = item
  expect(parseLibraryOwnership(stray.library)).toBeUndefined()
})

test("a playlist listed twice counts once, unless its two entries disagree", () => {
  const s = specimen()
  const addTo = parseAddToOwnership(s.addTo)?.rows ?? [],
    library = parseLibraryOwnership(s.library)?.rows ?? []
  expect(ownedPlaylistIds([...addTo, ...addTo], [...library, ...library])).toEqual([...made, watchLater])
  const twice = library.find(row => row.deletable)
  expect(twice && ownedPlaylistIds(addTo, [...library, { ...twice, deletable: false }])).toBeUndefined()
})
