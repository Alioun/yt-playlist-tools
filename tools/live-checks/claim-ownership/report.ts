// Reads perchling-ownership-capture.json from capture.js and prints where YouTube's responses tell an owned playlist from a
// collaborative or saved one (ACC-35). Values print only as classes, so no title, name or ID reaches the output.
// Run: bun tools/live-checks/claim-ownership/report.ts <capture.json>
import { readFileSync } from "node:fs"

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type Capture = {
  labelled: Record<string, string | null>
  named: Record<string, boolean>
  delegated: boolean
  library: { status: number; body: Json }[]
  addTo: { status: number; body: Json }[]
  menu: { status: number; body: Json }
  playlistPages: Record<string, { status: number; body: Json }>
}
const path = process.argv[2]
if (!path) throw Error("Pass the capture file's path.")
const capture = JSON.parse(readFileSync(path, "utf8")) as Capture

const isObject = (value: Json): value is { [key: string]: Json } => typeof value === "object" && value !== null && !Array.isArray(value)
function* entries(node: Json, at = ""): Generator<[string, Json]> {
  yield [at, node]
  if (Array.isArray(node)) for (const [index, inner] of node.entries()) yield* entries(inner, `${at}[${index}]`)
  else if (isObject(node)) for (const [key, inner] of Object.entries(node)) yield* entries(inner, at ? `${at}.${key}` : key)
}
const textOf = (node: Json): string | undefined =>
  isObject(node)
    ? typeof node.simpleText === "string"
      ? node.simpleText
      : typeof node.content === "string"
        ? node.content
        : Array.isArray(node.runs)
          ? node.runs.map(run => (isObject(run) && typeof run.text === "string" ? run.text : "")).join("")
          : undefined
    : undefined

// The account's own channel IDs, handle and name, from the account menu.
const channels = new Set<string>()
let handle: string | undefined, name: string | undefined
for (const [at, value] of entries(capture.menu.body)) {
  if (typeof value === "string" && /^UC[\w-]{22}$/.test(value)) channels.add(value)
  if (at.endsWith("channelHandle")) handle = textOf(value) ?? handle
  if (at.endsWith("accountName")) name = textOf(value) ?? name
}
// Keys whose values are YouTube enums. Titles sit under text keys and IDs under ID keys, so neither prints.
const enumKey = /(type|style|status|state|kind|permission|role|privacy|level|icon)$/i
function classOf(value: Json, key: string): string | undefined {
  if (typeof value === "boolean" || typeof value === "number") return String(value)
  if (typeof value !== "string") return undefined
  if (/^UC[\w-]{22}$/.test(value)) return channels.has(value) ? "CHANNEL:account" : "CHANNEL:other"
  if (/^\/?@/.test(value)) return handle && value.replace(/^\//, "") === handle ? "HANDLE:account" : "HANDLE:other"
  if (name && value.includes(name)) return "NAME:account"
  if (/collab/i.test(value)) return "TEXT:collab"
  if (enumKey.test(key) && /^[A-Z][A-Z0-9_]{2,}$/.test(value)) return value
  return "text"
}
// The outermost object whose playlistId or contentId is this ID, so the entry keeps its byline.
function entryFor(body: Json, id: string): Json | undefined {
  for (const [, node] of entries(body)) if (isObject(node) && (node.playlistId === id || node.contentId === id)) return node
}
function shape(node: Json | undefined): Map<string, string> {
  const result = new Map<string, string>()
  if (node === undefined) return result
  for (const [at, value] of entries(node)) {
    const kind = classOf(
      value,
      at
        .replace(/\[\d+\]$/, "")
        .split(".")
        .at(-1) ?? ""
    )
    if (kind !== undefined) result.set(at.replace(/\[\d+\]/g, "[]"), kind)
  }
  return result
}
function compare(title: string, find: (id: string) => Json | undefined, ownerOnly = false) {
  const shapes = Object.entries(capture.labelled).flatMap(([role, id]) => (id ? [[role, shape(find(id))] as const] : []))
  console.log(`\n## ${title}`)
  for (const [role, found] of shapes) console.log(`${role}: ${found.size ? `${found.size} fields` : "not in this response"}`)
  const paths = [...new Set(shapes.flatMap(([, found]) => [...found.keys()]))].sort()
  for (const at of paths) {
    const values = shapes.map(([role, found]) => `${role}=${found.get(at) ?? "-"}`)
    const distinct = new Set(shapes.map(([, found]) => found.get(at) ?? "-"))
    const telling = shapes.some(([, found]) => /CHANNEL|HANDLE|NAME|collab/.test(found.get(at) ?? ""))
    if (telling || (!ownerOnly && distinct.size > 1)) console.log(`  ${at}: ${values.join("  ")}`)
  }
}

console.log(`account channels: ${channels.size}, handle: ${handle ? "yes" : "no"}, name: ${name ? "yes" : "no"}, delegated: ${capture.delegated}`)
console.log(
  `labelled: ${Object.entries(capture.labelled)
    .map(([role, id]) => `${role}=${id ? "found" : capture.named[role] ? "not found" : "skipped"}`)
    .join(", ")}`
)
console.log(`status: library ${capture.library.map(page => page.status).join(",")}, addTo ${capture.addTo.map(page => page.status).join(",")}, menu ${capture.menu.status}`)
compare("Playlists page (FEplaylist_aggregation) entry", id => capture.library.map(page => entryFor(page.body, id)).find(Boolean))
compare("Add-to-playlist option", id => capture.addTo.map(page => entryFor(page.body, id)).find(Boolean))
compare("Playlist's own page (VL<id>), owner fields", id => capture.playlistPages[id]?.body, true)
