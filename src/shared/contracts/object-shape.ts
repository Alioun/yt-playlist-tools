import { checkJson } from "./json"
import type { JsonObject } from "./json"

export type Check = (value: unknown) => boolean

export function objectShape(value: unknown, required: Record<string, Check>, optional: Record<string, Check> = {}): value is JsonObject {
  if (value === null || typeof value !== "object") return false
  try {
    return checkJson(value, () => {
      if (Array.isArray(value)) return false
      const passes = (checks: Record<string, Check>, key: string) => {
        const check: unknown = Object.getOwnPropertyDescriptor(checks, key)?.value
        return typeof check === "function" && !!check(Object.getOwnPropertyDescriptor(value, key)?.value)
      }
      return Object.keys(required).every(key => Object.hasOwn(value, key) && passes(required, key)) && Object.keys(value).every(key => Object.hasOwn(required, key) || passes(optional, key))
    })
  } catch {
    return false
  }
}
