export type JsonPrimitive = null | boolean | number | string
export type JsonValue = JsonPrimitive | JsonValue[] | JsonObject
export type JsonObject = { [key: string]: JsonValue }
export type JsonParseResult = { ok: true; value: JsonValue } | { ok: false }

const frozen = new WeakSet<object>()

// The objects the outermost `checkJson` in progress has walked, so the checks nested in it don't walk them again.
let walked: Map<object, boolean> | undefined

const isPrimitive = (value: unknown): value is JsonPrimitive => value === null || typeof value === "boolean" || typeof value === "string" || Number.isFinite(value)

/**
 * Every object in a JSON value, or nothing when the value isn't JSON. It runs for every message, so it creates nothing per
 * field, such as a property descriptor. It keeps its own stack, because a stored record may be nested deeper than calls can go.
 */
function walk(root: unknown): Map<object, boolean> | undefined {
  // False while an object's fields are being checked, so a cycle is refused, and true once they passed.
  const seen = new Map<object, boolean>()
  /** The objects being checked, each with the names of the fields still to check. */
  const open: { readonly object: object; readonly names: string[] }[] = []
  const { propertyIsEnumerable, __lookupGetter__: lookupGetter } = Object.prototype as unknown as Record<"__lookupGetter__" | "propertyIsEnumerable", (this: object, key: PropertyKey) => unknown>
  let value = root
  try {
    for (;;) {
      if (!isPrimitive(value)) {
        if (typeof value !== "object" || seen.get(value) === false) return
        if (frozen.has(value)) seen.set(value, true)
        if (!seen.has(value)) {
          const array = Array.isArray(value)
          const prototype: unknown = Object.getPrototypeOf(value)
          if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) return
          // Listing names and symbols apart costs a quarter of what `Reflect.ownKeys` does.
          const names = Object.getOwnPropertyNames(value)
          // Only a full array has its indexes and its length and nothing else. A hole made up for by an extra name leaves `length` in the list, which isn't enumerable.
          if (Object.getOwnPropertySymbols(value).length > 0 || (array && names.length !== (value as unknown[]).length + 1)) return
          if (array) names.pop()
          seen.set(value, false)
          open.push({ object: value, names })
        }
      }
      let last = open.at(-1)
      while (last && !last.names.length) {
        seen.set(last.object, true)
        open.pop()
        last = open.at(-1)
      }
      if (!last) return seen
      const { object, names } = last
      const name = names.pop()!
      // A getter is refused before anything reads it. A property with only a setter reads as undefined, which isn't JSON.
      if (!propertyIsEnumerable.call(object, name) || lookupGetter.call(object, name) !== undefined) return
      value = (object as Record<string, unknown>)[name]
    }
  } catch {}
}

export function isJsonValue(value: unknown): value is JsonValue {
  return walked?.has(value as object) || !!walk(value)
}

/** Runs `check` when the value is JSON. The check must not change the value, because `isJsonValue` inside it trusts this walk. */
export function checkJson(value: unknown, check: () => boolean): boolean {
  const outer = walked
  if (!outer?.has(value as object)) walked = walk(value)
  try {
    return !!walked && check()
  } finally {
    walked = outer
  }
}

/** Freezes a JSON value and everything in it, so it stays JSON and `isJsonValue` never walks it again. Any other value is left alone. */
export function freezeJson<T>(value: T): T {
  for (const object of walk(value)?.keys() ?? []) frozen.add(Object.freeze(object))
  return value
}
/** Whether `freezeJson` froze this value, so it can be kept without a copy. */
export const isFrozenJson = (value: unknown): boolean => frozen.has(value as object)

export function isJsonObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value) && isJsonValue(value)
}

// Callers validate the value as JSON first, so no serialization hook runs while it is copied. Like `walk`, it doesn't call itself.
export function copyJson<T>(value: T): T {
  const root: Record<string, unknown> = { value }
  const pending = [root]
  for (let object = pending.pop(); object; object = pending.pop())
    for (const [key, child] of Object.entries(object))
      if (child !== null && typeof child === "object") pending.push((object[key] = (Array.isArray(child) ? [...child] : { ...child }) as Record<string, unknown>))
  return root.value as T
}

export function exactKeys(value: JsonObject, keys: readonly string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
}

export function parseJsonText(text: unknown): JsonParseResult {
  if (typeof text !== "string") return { ok: false }
  try {
    const value: unknown = JSON.parse(text)
    return isJsonValue(value) ? { ok: true, value } : { ok: false }
  } catch {
    return { ok: false }
  }
}
