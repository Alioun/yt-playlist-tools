import { checkJson } from "./json"
import type { JsonObject } from "./json"

export type Check = (value: unknown) => boolean

export const bool = (value: unknown) => typeof value === "boolean"
export const natural = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0
export const oneOf =
  <T extends string | number | boolean>(...values: readonly T[]) =>
  (value: unknown): value is T =>
    values.some(item => item === value)

export function objectShape(value: unknown, required: Record<string, Check>, optional: Record<string, Check> = {}): value is JsonObject {
  if (value === null || typeof value !== "object") return false
  try {
    return checkJson(value, () => {
      if (Array.isArray(value)) return false
      const fields = value as JsonObject
      const passes = (checks: Record<string, Check>, key: string) => Object.hasOwn(checks, key) && !!checks[key]!(fields[key])
      return Object.keys(required).every(key => Object.hasOwn(value, key) && passes(required, key)) && Object.keys(value).every(key => Object.hasOwn(required, key) || passes(optional, key))
    })
  } catch {
    return false
  }
}
