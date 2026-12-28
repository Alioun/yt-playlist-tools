export type JsonPrimitive = null | boolean | number | string
export type JsonValue = JsonPrimitive | JsonValue[] | JsonObject
export type JsonObject = { [key: string]: JsonValue }
export type JsonParseResult = { ok: true; value: JsonValue } | { ok: false }

const frozen = new WeakSet<object>()

// The objects the outermost `checkJson` in progress has walked, so the checks nested in it don't walk them again.
let walked: Map<object, boolean> | undefined

const isPrimitive = (value: unknown): value is JsonPrimitive => value === null || typeof value === "boolean" || typeof value === "string" || Number.isFinite(value)

/** Every object in a JSON value, or nothing when the value isn't JSON. It runs for every message, so it creates nothing per field, such as a property descriptor. */
function walk(value: unknown): Map<object, boolean> | undefined {
  // False while an object's children are being checked, so a cycle is refused, and true once they passed.
  const seen = new Map<object, boolean>()
  try {
    // A value nested too deep for the stack throws, so it is refused too.
    return visit(value, seen) ? seen : undefined
  } catch {}
}
function visit(value: unknown, seen: Map<object, boolean>): boolean {
  if (isPrimitive(value)) return true
  if (typeof value !== "object") return false
  if (frozen.has(value)) return !!seen.set(value, true)
  const known = seen.get(value)
  if (known !== undefined) return known
  const array = Array.isArray(value)
  const prototype: unknown = Object.getPrototypeOf(value)
  if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) return false
  seen.set(value, false)
  // Listing names and symbols apart costs a quarter of what `Reflect.ownKeys` does.
  const names = Object.getOwnPropertyNames(value)
  if (Object.getOwnPropertySymbols(value).length > 0 || (array && names.length !== value.length + 1)) return false
  // An array with one name more than it has items, its length, has no holes or extra names when every index is there.
  const count = array ? value.length : names.length
  const methods = Object.prototype as unknown as Record<"__lookupGetter__" | "propertyIsEnumerable", (this: object, key: PropertyKey) => unknown>
  for (let index = 0; index < count; index++) {
    const key = array ? index : names[index]!
    // A getter is refused before anything reads it. A property with only a setter reads as undefined, which isn't JSON.
    if (!methods.propertyIsEnumerable.call(value, key) || methods.__lookupGetter__.call(value, key) !== undefined || !visit((value as Record<PropertyKey, unknown>)[key], seen)) return false
  }
  return !!seen.set(value, true)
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
  if (isJsonValue(value)) freezeAll(value)
  return value
}
/** Whether `freezeJson` froze this value, so it can be kept without a copy. */
export const isFrozenJson = (value: unknown): boolean => frozen.has(value as object)
function freezeAll(value: JsonValue): void {
  if (value === null || typeof value !== "object" || frozen.has(value)) return
  frozen.add(Object.freeze(value))
  for (const child of Object.values(value)) freezeAll(child)
}

export function isJsonObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value) && isJsonValue(value)
}

// Callers validate the value as JSON first, so no serialization hook runs while it is copied.
export function copyJson<T>(value: T): T {
  if (value === null || typeof value !== "object") return value
  return (Array.isArray(value) ? value.map(copyJson) : Object.fromEntries(Object.entries(value).map(([key, child]) => [key, copyJson(child)]))) as T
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
