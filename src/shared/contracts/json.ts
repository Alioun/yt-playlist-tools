export type JsonPrimitive = null | boolean | number | string
export type JsonValue = JsonPrimitive | JsonValue[] | JsonObject
export type JsonObject = { [key: string]: JsonValue }
export type JsonParseResult = { ok: true; value: JsonValue } | { ok: false }

const frozen = new WeakSet<object>()

export function isJsonValue(value: unknown): value is JsonValue {
  const pending: [value: unknown, checked?: true][] = [[value]]
  // False while an object's children are being checked, so a cycle is refused, and true once they passed.
  const seen = new Map<object, boolean>()
  try {
    for (let next = pending.pop(); next; next = pending.pop()) {
      const [current, checked] = next
      if (current === null || typeof current === "boolean" || typeof current === "string" || Number.isFinite(current)) continue
      if (typeof current !== "object") return false
      if (checked || frozen.has(current) || seen.has(current)) {
        if (!checked && seen.get(current) === false) return false
        seen.set(current, true)
        continue
      }
      const array = Array.isArray(current)
      const prototype: unknown = Object.getPrototypeOf(current)
      if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) return false
      seen.set(current, false)
      pending.push([current, true])
      const keys = Reflect.ownKeys(current)
      // An array without holes or extra keys lists each index in order and then its length.
      if (array && keys.pop() !== "length") return false
      if (array && keys.length !== current.length) return false
      for (const [index, key] of keys.entries()) {
        const property = Object.getOwnPropertyDescriptor(current, key)
        if (typeof key !== "string" || (array && key !== String(index)) || !property?.enumerable || !("value" in property)) return false
        pending.push([property.value])
      }
    }
    return true
  } catch {
    return false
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
