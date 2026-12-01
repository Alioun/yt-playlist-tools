import { expect, test } from "bun:test"
import captured from "../../../tools/live-checks/claim-ownership/specimen.json"
import { checked, identity, recorded, response, unavailable } from "../../../tools/fixtures/gateway-playlists/specimens"
import { isBreakageSignal } from "../../shared/contracts"
import { isPlaylistId } from "../../shared/model/validation"

type Json = Record<string, unknown>
// The 2026-12-01 capture's two bodies, with synthetic IDs, each signed by the page's account as YouTube signs its answers.
function bodies() {
  const copy = structuredClone(captured)
  const addTo: Json = { ...identity(), ...copy.addTo[0]?.body },
    library: Json = { ...identity(), ...copy.library[0]?.body }
  return { addTo, library }
}
function options(addTo: Json): unknown[] {
  const [first] = addTo.contents as { addToPlaylistRenderer: { playlists: unknown[] } }[]
  return first?.addToPlaylistRenderer.playlists ?? []
}
function grid(library: Json): unknown[] {
  const contents = library.contents as { twoColumnBrowseResultsRenderer: { tabs: { tabRenderer: { content: { richGridRenderer: { contents: unknown[] } } } }[] } }
  return contents.twoColumnBrowseResultsRenderer.tabs[0]?.tabRenderer.content.richGridRenderer.contents ?? []
}
function continuation(token: string) {
  return { continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token } } } }
}
function appended(items: unknown[]) {
  return { ...identity(), onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems: items } }] }
}
const owned = ["PLsynthetic0003", "PLsynthetic0004", "WL"].map(id => checked(isPlaylistId, id))

test("the job reads the add-to list of a fixed public video, then the Playlists page, and answers what the account made plus Watch later", async () => {
  const p = recorded()
  const { addTo, library } = bodies()
  p.scripts.push(response(addTo), response(library))
  const result = await p.gateway.run({ kind: "ownedPlaylists" })
  expect(result.ok && result.data).toEqual(owned)
  expect(result.ok && `${result.route}`).toBe("signed.ownedPlaylists")
  expect(p.calls.map(call => [call.via, call.spec.path, call.spec.body])).toEqual([
    ["signed", "playlist/get_add_to_playlist", { videoIds: ["jNQXAC9IVRw"], excludeWatchLater: false }],
    ["signed", "browse", { browseId: "FEplaylist_aggregation" }]
  ])
  p.gateway.dispose()
})

test("the job follows both lists' continuation pages before it compares them", async () => {
  const p = recorded()
  const { addTo, library } = bodies()
  const offered = options(addTo),
    lockups = grid(library)
  const rest = { options: offered.splice(2), lockups: lockups.splice(4) }
  offered.push(continuation("synthetic-add-to-next"))
  lockups.push(continuation("synthetic-library-next"))
  p.scripts.push(response(addTo), response(appended(rest.options)), response(library), response(appended(rest.lockups)))
  const result = await p.gateway.run({ kind: "ownedPlaylists" })
  expect(result.ok && result.data).toEqual(owned)
  expect(p.calls.map(call => [call.spec.path, call.spec.body])).toEqual([
    ["playlist/get_add_to_playlist", { videoIds: ["jNQXAC9IVRw"], excludeWatchLater: false }],
    ["playlist/get_add_to_playlist", { continuation: "synthetic-add-to-next" }],
    ["browse", { browseId: "FEplaylist_aggregation" }],
    ["browse", { continuation: "synthetic-library-next" }]
  ])
  p.gateway.dispose()
})

test("lists that disagree, a page that repeats its token and an unsigned answer each leave the job unavailable", async () => {
  const disagree = recorded()
  const split = bodies()
  options(split.addTo).splice(2, 1)
  disagree.scripts.push(response(split.addTo), response(split.library))
  expect(await disagree.gateway.run({ kind: "ownedPlaylists" })).toEqual(unavailable)
  disagree.gateway.dispose()

  const looping = recorded()
  const loop = bodies()
  options(loop.addTo).push(continuation("synthetic-again"))
  looping.scripts.push(response(loop.addTo), response(appended([continuation("synthetic-again")])))
  expect(await looping.gateway.run({ kind: "ownedPlaylists" })).toEqual(unavailable)
  expect(looping.signals.some(signal => isBreakageSignal(signal, looping.gateway.vocabulary) && signal.kind === "unrecognised")).toBe(true)
  looping.gateway.dispose()

  const unsigned = recorded()
  const { addTo, library } = bodies()
  delete library.responseContext
  unsigned.scripts.push(response(addTo), response(library))
  expect(await unsigned.gateway.run({ kind: "ownedPlaylists" })).toEqual(unavailable)
  unsigned.gateway.dispose()
})

test("a page signed by another account ends the job as an account change", async () => {
  const p = recorded()
  const { addTo, library } = bodies()
  p.scripts.push(response(addTo), response({ ...library, ...identity("SYNTHETIC-OTHER-IDENTITY") }))
  expect(await p.gateway.run({ kind: "ownedPlaylists" })).toEqual({ ok: false, reason: "accountChanged" })
  p.gateway.dispose()
})

test("an unrecognised page is reported and answers unavailable", async () => {
  const p = recorded()
  const { addTo, library } = bodies()
  grid(library).push({ richItemRenderer: { content: { unknownViewModel: {} } } })
  p.scripts.push(response(addTo), response(library))
  expect(await p.gateway.run({ kind: "ownedPlaylists" })).toEqual(unavailable)
  expect(p.signals.some(signal => isBreakageSignal(signal, p.gateway.vocabulary) && signal.kind === "unrecognised")).toBe(true)
  p.gateway.dispose()
})

test("YouTube Music has no ownership read", async () => {
  const p = recorded("music")
  expect(await p.gateway.run({ kind: "ownedPlaylists" })).toEqual(unavailable)
  expect(p.calls).toEqual([])
  p.gateway.dispose()
})
