import { isAccountKey, isPlaylistId, isVideoId, type AccountKey } from "../../shared/model"
import { freezeJson, isJsonObject, type JsonObject, type JsonValue } from "../../shared/contracts/json"
import { parseTabRecords, tabRecordsJson } from "../tabs/records"
import { isNatural } from "../../shared/model/codec"

export type RemovalSessionKey = { readonly kind: "skips" | "cooldown"; readonly acct: AccountKey }
// Every name the session port may set. The removal executor's host port carries this name; removal itself sets only CleanedCollection.
export type RemovalSessionCollection = CleanedCollection | "paused" | `${RemovalSessionKey["kind"]}:${string}`
type CleanedCollection = "recent" | "recentAdds" | "shown" | "breakage" | "gather" | "tabs"
/**
 * What the store may see of session storage: the names above. Other parts of the background keep records there too, such as
 * the last tab views, and write them at any time. The store compares what it reads back with what it wrote, and would take
 * their writes for a failure of its own.
 */
export function storeSession(raw: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const known = picked.get(raw)
  if (known) return known
  const records = Object.fromEntries(Object.entries(raw).filter(([name]) => /^(recent|recentAdds|shown|breakage|gather|tabs|paused|(skips|cooldown):.*)$/.test(name)))
  // A frozen record never changes, so its readers share one pick, and the store parses that pick once.
  if (Object.isFrozen(raw)) picked.set(raw, freezeJson(records))
  return records
}
const picked = new WeakMap<Readonly<Record<string, unknown>>, Record<string, unknown>>()
export type RemovalSessionEffect = { readonly kind: "set"; readonly key: CleanedCollection; readonly value: JsonValue } | { readonly kind: "remove"; readonly key: RemovalSessionKey }
export type RemovalSessionPlan = { readonly kind: "unsupported" } | { readonly kind: "supported"; readonly effects: readonly RemovalSessionEffect[]; readonly expected: JsonObject }
function titledVideo(value: unknown): boolean {
  return isJsonObject(value) && isVideoId(value.id) && typeof value.title === "string"
}
function titledPlaylist(value: unknown): boolean {
  return isJsonObject(value) && isPlaylistId(value.id) && typeof value.title === "string"
}
function recent(value: JsonValue): boolean {
  return isJsonObject(value) && isAccountKey(value.acct) && isPlaylistId(value.playlist) && isVideoId(value.video) && isNatural(value.at)
}
function recentAdd(value: JsonValue): boolean {
  if (
    !isJsonObject(value) ||
    !isAccountKey(value.acct) ||
    !isNatural(value.at) ||
    !Array.isArray(value.playlists) ||
    value.playlists.length === 0 ||
    !value.playlists.every(titledPlaylist) ||
    !isJsonObject(value.source)
  )
    return false
  if (value.source.kind === "feature") {
    if (typeof value.source.feature !== "string" || value.source.feature.length === 0) return false
  } else if (value.source.kind === "shortcut") {
    if (
      !isJsonObject(value.source.key) ||
      typeof value.source.key.code !== "string" ||
      !["ctrl", "alt", "shift", "meta"].every(key => typeof (isJsonObject(value.source) && isJsonObject(value.source.key) ? value.source.key[key] : undefined) === "boolean")
    )
      return false
  } else return false
  switch (value.kind) {
    case "single":
      return titledVideo(value.video)
    case "gather":
      return Array.isArray(value.videos) && value.videos.length > 0 && value.videos.every(titledVideo)
    default:
      return false
  }
}

export function planAccountSessionRemoval(acct: AccountKey, raw: unknown): RemovalSessionPlan {
  if (!isAccountKey(acct) || !isJsonObject(raw)) return { kind: "unsupported" }
  const expected = { ...raw },
    effects: RemovalSessionEffect[] = []
  const tabs = parseTabRecords(raw.tabs)
  if (!tabs) return { kind: "unsupported" }
  for (const kind of ["skips", "cooldown"] as const) {
    const name = `${kind}:${acct}`
    if (!Object.hasOwn(raw, name)) continue
    const value = raw[name]
    if (
      kind === "cooldown"
        ? !isNatural(value)
        : !isJsonObject(value) || !Object.entries(value).every(([video, playlists]) => isVideoId(video) && (playlists === "all" || (Array.isArray(playlists) && playlists.every(isPlaylistId))))
    )
      return { kind: "unsupported" }
    effects.push({ kind: "remove", key: { kind, acct } })
    delete expected[name]
  }
  for (const key of ["recent", "recentAdds"] as const) {
    if (!Object.hasOwn(raw, key)) continue
    const rows = raw[key]
    if (!Array.isArray(rows) || !rows.every(key === "recent" ? recent : recentAdd) || (key === "recentAdds" && rows.length > 50)) return { kind: "unsupported" }
    const value = rows.filter(row => isJsonObject(row) && row.acct !== acct)
    if (value.length === rows.length) continue
    expected[key] = value
    effects.push({ kind: "set", key, value })
  }
  for (const key of ["shown", "breakage", "gather"] as const) {
    if (!Object.hasOwn(raw, key)) continue
    const value = raw[key]
    if (
      !isJsonObject(value) ||
      value.v !== 1 ||
      !isJsonObject(value.global) ||
      !isJsonObject(value.accounts) ||
      !Object.entries(value.accounts).every(([account, bucket]) => isAccountKey(account) && isJsonObject(bucket))
    )
      return { kind: "unsupported" }
    if (!Object.hasOwn(value.accounts, acct)) continue
    const accounts = { ...value.accounts }
    delete accounts[acct]
    const next = { ...value, accounts }
    expected[key] = next
    effects.push({ kind: "set", key, value: next })
  }
  if ([...tabs.values()].some(row => row.acct === acct)) {
    const value = tabRecordsJson(new Map([...tabs].filter(([, row]) => row.acct !== acct)))
    expected.tabs = value
    effects.push({ kind: "set", key: "tabs", value })
  }
  return { kind: "supported", effects, expected }
}
