import { isJsonValue } from "./json"
import type { JsonValue } from "./json"
import { objectShape } from "./object-shape"

export type ShapeOutline =
  | { kind: "null" | "boolean" | "number" | "string" }
  | { kind: "object"; fields: { key: string; value: ShapeOutline }[] }
  | { kind: "array"; items: ShapeOutline[] }
  | { kind: "union"; variants: ShapeOutline[] }
  | { kind: "cut"; type: "object" | "array" }

const MAX_DEPTH = 6
const MAX_BYTES = 2048
const compare = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0)
const sourceType = (value: ShapeOutline): string => (value.kind === "cut" ? value.type : value.kind)

function dataText(value: JsonValue): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(dataText).join(",")}]`
  return `{${Object.entries(value)
    .map(([key, child]) => `${JSON.stringify(key)}:${dataText(child)}`)
    .join(",")}}`
}

function byteLength(value: ShapeOutline): number {
  const text = dataText(value)
  let bytes = 0
  for (let index = 0; index < text.length; index++) {
    const unit = text.charCodeAt(index)
    // A character above U+FFFF takes four bytes and two units. `JSON.stringify` escapes half of such a pair on its own.
    bytes += unit <= 0x7f ? 1 : unit <= 0x7ff || (unit >= 0xd800 && unit <= 0xdfff) ? 2 : 3
  }
  return bytes
}

function alternatives(nodes: readonly ShapeOutline[]): ShapeOutline[] {
  const groups = new Map<string, [ShapeOutline, ...ShapeOutline[]]>()
  const add = (node: ShapeOutline): void => {
    if (node.kind === "union") {
      node.variants.forEach(add)
      return
    }
    const key = sourceType(node)
    const group = groups.get(key)
    if (group) group.push(node)
    else groups.set(key, [node])
  }
  nodes.forEach(add)
  const result: ShapeOutline[] = []
  for (const group of groups.values()) {
    const first = group[0]
    const cut = group.find(node => node.kind === "cut")
    if (cut) {
      result.push(cut)
      continue
    }
    if (first.kind === "object") {
      const fields = new Map<string, ShapeOutline[]>()
      for (const node of group) {
        if (node.kind !== "object") continue
        for (const field of node.fields) {
          const values = fields.get(field.key)
          if (values) values.push(field.value)
          else fields.set(field.key, [field.value])
        }
      }
      result.push({ kind: "object", fields: [...fields].sort(([a], [b]) => compare(a, b)).map(([key, values]) => ({ key, value: merged(values) })) })
    } else if (first.kind === "array") {
      result.push({ kind: "array", items: arrayItems(group.flatMap(node => (node.kind === "array" ? node.items : []))) })
    } else result.push(first)
  }
  return result.sort((a, b) => compare(sourceType(a), sourceType(b)))
}

function merged(nodes: readonly ShapeOutline[]): ShapeOutline {
  const variants = alternatives(nodes)
  return variants.length === 1 && variants[0] ? variants[0] : { kind: "union", variants }
}

function arrayItems(nodes: readonly ShapeOutline[]): ShapeOutline[] {
  return nodes.length === 0 ? [] : [merged(nodes)]
}

function outline(value: JsonValue, keys: ReadonlySet<string>, depth: number, cuts?: WeakSet<object>): ShapeOutline {
  if (value === null) return { kind: "null" }
  if (typeof value === "boolean") return { kind: "boolean" }
  if (typeof value === "number") return { kind: "number" }
  if (typeof value === "string") return { kind: "string" }
  if (Array.isArray(value)) {
    return depth === MAX_DEPTH || cuts?.has(value) ? { kind: "cut", type: "array" } : { kind: "array", items: arrayItems(value.map(item => outline(item, keys, depth + 1, cuts))) }
  }
  if (depth === MAX_DEPTH || cuts?.has(value)) return { kind: "cut", type: "object" }
  const fields = new Map<string, ShapeOutline[]>()
  for (const [sourceKey, child] of Object.entries(value)) {
    const key = keys.has(sourceKey) ? sourceKey : "<key>"
    const node = outline(child, keys, depth + 1, cuts)
    const values = fields.get(key)
    if (values) values.push(node)
    else fields.set(key, [node])
  }
  return { kind: "object", fields: [...fields].sort(([a], [b]) => compare(a, b)).map(([key, nodes]) => ({ key, value: merged(nodes) })) }
}

function prune(node: ShapeOutline): ShapeOutline {
  if (node.kind === "object") {
    for (let index = node.fields.length - 1; index >= 0; index--) {
      const field = node.fields[index]
      if (!field) continue
      const child = prune(field.value)
      if (child !== field.value) {
        return { kind: "object", fields: node.fields.map((entry, i) => (i === index ? { key: entry.key, value: child } : entry)) }
      }
    }
    return { kind: "cut", type: "object" }
  }
  if (node.kind === "array" || node.kind === "union") {
    const children = node.kind === "array" ? node.items : node.variants
    for (let index = children.length - 1; index >= 0; index--) {
      const original = children[index]
      if (!original) continue
      const child = prune(original)
      if (child !== original) {
        const next = children.map((entry, i) => (i === index ? child : entry))
        return node.kind === "array" ? { kind: "array", items: arrayItems(next) } : merged(next)
      }
    }
    if (node.kind === "array") return { kind: "cut", type: "array" }
  }
  return node
}

export function makeShapeOutline(value: JsonValue, schemaKeys: readonly string[], cuts?: WeakSet<object>): ShapeOutline {
  let result = outline(value, new Set(schemaKeys), 0, cuts)
  while (byteLength(result) > MAX_BYTES) result = prune(result)
  return result
}

const MAX_READS = 20_000

type Pending = { source: object; target: JsonValue[] | Record<string, JsonValue>; depth: number }

type Walk = { reads: number; seen: Set<object>; cuts: WeakSet<object>; queue: Pending[]; node: unknown }

/** One read from the walk's limit: a property read, a descriptor check or a trap call. False once the limit is spent. */
const take = (walk: Walk): boolean => walk.reads-- > 0

/** The copy of one value. A container comes back empty and joins the queue, so `fill` copies its contents later. */
function copyOf(value: unknown, depth: number, walk: Walk): JsonValue | undefined {
  if (value === null || typeof value === "boolean" || typeof value === "string") return value
  if (typeof value === "number") return Number.isFinite(value) ? value : 0
  if (typeof value === "bigint") return 0
  if (typeof value !== "object") return undefined
  let target: JsonValue[] | Record<string, JsonValue>
  try {
    target = Array.isArray(value) ? [] : {}
  } catch {
    const unreadable = {}
    walk.cuts.add(unreadable)
    return unreadable
  }
  if (depth >= MAX_DEPTH) return target
  if (walk.seen.has(value)) walk.cuts.add(target)
  else {
    walk.seen.add(value)
    walk.queue.push({ source: value, target, depth })
  }
  return target
}

/**
 * Adds the keys of `from` whose descriptor passes `wanted`. Each key costs one read, and it returns false once the limit
 * runs out. The engine reads a Proxy's whole key list before any of it arrives here, so the limit can't bound the work
 * of a page's own ownKeys trap. Only the page's own script spends that time. For an ordinary object the key list costs
 * time in proportion to the keys the page already holds in memory.
 */
function keysOf(from: object, wanted: (descriptor: PropertyDescriptor) => boolean, walk: Walk, into: Set<string>): boolean {
  for (const key of Reflect.ownKeys(from)) {
    if (!take(walk)) return false
    if (typeof key !== "string") continue
    const descriptor = Reflect.getOwnPropertyDescriptor(from, key)
    if (descriptor && wanted(descriptor)) into.add(key)
  }
  return true
}

/** Whether `source` inherits from the page's Node.prototype. Each step up the prototype chain costs one read. */
function isNode(source: object, walk: Walk): boolean {
  if (walk.node === null || typeof walk.node !== "object") return false
  for (let link = Reflect.getPrototypeOf(source); link !== null; link = Reflect.getPrototypeOf(link)) {
    if (!take(walk)) throw Error("limit")
    if (link === walk.node) return true
  }
  return false
}

/**
 * Copies one queued container's contents. A container left unfinished by the limit or a failed read joins the cuts, and
 * so does a DOM node, whose contents the outline never reads.
 */
function fill({ source, target, depth }: Pending, walk: Walk): void {
  if (!take(walk)) {
    walk.cuts.add(target)
    return
  }
  try {
    if (isNode(source, walk)) throw Error("node")
    if (Array.isArray(target)) {
      if (!take(walk)) throw Error("limit")
      const length = Number(Reflect.get(source, "length"))
      for (let index = 0; index < length; index++) {
        if (!take(walk)) throw Error("limit")
        const copy = copyOf(Reflect.get(source, index), depth + 1, walk)
        if (copy !== undefined) target.push(copy)
      }
      return
    }
    const keys = new Set<string>()
    if (!keysOf(source, descriptor => descriptor.enumerable === true, walk, keys) || !take(walk)) throw Error("limit")
    const own = Reflect.getPrototypeOf(source)
    if (own !== null && own !== Object.prototype && !keysOf(own, descriptor => descriptor.get !== undefined, walk, keys)) throw Error("limit")
    for (const key of keys) {
      if (!take(walk)) throw Error("limit")
      const copy = copyOf(Reflect.get(source, key), depth + 1, walk)
      if (copy !== undefined) Object.defineProperty(target, key, { value: copy, enumerable: true, writable: true, configurable: true })
    }
  } catch {
    walk.cuts.add(target)
  }
}

/**
 * Plain data with the structure of a page value, for its outline only: a class instance such as MediaMetadata, or an
 * object with undefined fields or methods, isn't JSON and would otherwise outline as null. It walks own enumerable keys
 * and the getters of the value's own class, never Object's, skips functions, cuts DOM nodes and stops at the outline's
 * depth. Getters and Proxies can return fresh objects or endless keys on every read,
 * so the whole walk stops after 20,000 reads. It copies level by level, so the limit cuts the deepest containers first.
 * Every container that the limit, a repeat or a read that throws leaves unfinished is in `cuts`, and outlines as cut.
 */
function plain(value: unknown): { copy: JsonValue; cuts: WeakSet<object> } {
  let node: unknown = null
  try {
    const type: unknown = Reflect.get(globalThis, "Node")
    if (typeof type === "function") node = Reflect.get(type, "prototype")
  } catch {}
  const walk: Walk = { reads: MAX_READS, seen: new Set(), cuts: new WeakSet(), queue: [], node }
  const copy = copyOf(value, 0, walk) ?? null
  for (let next = 0; next < walk.queue.length; next++) {
    const pending = walk.queue[next]
    if (pending) fill(pending, walk)
  }
  return { copy, cuts: walk.cuts }
}

/**
 * The outline of any page value, JSON or not. Even a value that looks like JSON goes through `plain`, since a Proxy can
 * pass JSON validation and still loop or throw when read again, and only the copy is outlined.
 */
export function pageShapeOutline(value: unknown, schemaKeys: readonly string[]): ShapeOutline {
  try {
    const { copy, cuts } = plain(value)
    return makeShapeOutline(copy, schemaKeys, cuts)
  } catch {
    return { kind: "null" }
  }
}

function canonicalAlternatives(values: unknown, keys: ReadonlySet<string>, depth: number): boolean {
  if (!Array.isArray(values) || values.length < 2) return false
  const types = new Set<string>()
  let previous: string | undefined
  for (const value of values) {
    if (!validNode(value, keys, depth) || value.kind === "union") return false
    const type = sourceType(value)
    const text = sourceType(value)
    if (types.has(type) || (previous !== undefined && compare(previous, text) >= 0)) return false
    types.add(type)
    previous = text
  }
  return true
}

function validNode(value: unknown, keys: ReadonlySet<string>, depth: number): value is ShapeOutline {
  if (depth > MAX_DEPTH || value === null || typeof value !== "object" || Array.isArray(value) || !Object.hasOwn(value, "kind")) return false
  const kind: unknown = Object.getOwnPropertyDescriptor(value, "kind")?.value
  switch (kind) {
    case "null":
    case "boolean":
    case "number":
    case "string":
      return objectShape(value, { kind: v => v === kind })
    case "cut":
      return objectShape(value, { kind: v => v === "cut", type: v => v === "object" || v === "array" })
    case "object": {
      if (depth === MAX_DEPTH || !objectShape(value, { kind: v => v === "object", fields: Array.isArray }) || !Array.isArray(value.fields)) return false
      let previous: string | undefined
      return value.fields.every(field => {
        if (
          !objectShape(field, {
            key: v => typeof v === "string" && (v === "<key>" || keys.has(v)),
            value: v => validNode(v, keys, depth + 1)
          }) ||
          typeof field.key !== "string"
        )
          return false
        if (previous !== undefined && compare(previous, field.key) >= 0) return false
        previous = field.key
        return true
      })
    }
    case "array":
      return (
        depth < MAX_DEPTH &&
        objectShape(value, {
          kind: v => v === "array",
          items: v => Array.isArray(v) && v.length <= 1 && v.every(item => validNode(item, keys, depth + 1))
        })
      )
    case "union":
      return objectShape(value, { kind: v => v === "union", variants: v => canonicalAlternatives(v, keys, depth) })
    default:
      return false
  }
}

export function isShapeOutline(value: unknown, schemaKeys: readonly string[]): value is ShapeOutline {
  try {
    return isJsonValue(value) && validNode(value, new Set(schemaKeys), 0) && byteLength(value) <= MAX_BYTES
  } catch {
    return false
  }
}
