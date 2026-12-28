import { freezeJson } from "../../shared/contracts/json"
import type { NativeBrowser } from "./browser"

type Area = NativeBrowser["storage"]["local"] | NativeBrowser["storage"]["session"]
type Records = Record<string, unknown>
export type StorageChanges = Readonly<Record<string, { readonly newValue?: unknown }>>

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const differ = (a: Records, b: Records) => {
  const names = Object.keys(a)
  return names.length !== Object.keys(b).length || names.some(name => !Object.hasOwn(b, name) || (a[name] !== b[name] && !same(a[name], b[name])))
}

const originals = new WeakMap<object, object>()
/** The browser's own area behind a snapshot, so whoever tells areas apart sees one per browser. */
export const originalArea = (area: object): object => originals.get(area) ?? area

/**
 * One storage area, read once and then answered from memory. The store checks its records again before and after each
 * step, so one save of watch progress read the whole area about 60 times, and Firefox opens a cursor for each read.
 * Only the background writes storage (ADR-0006), and its writes all go through here. Each one drops the copy when it
 * starts and when it settles, so a read back after a write reads the browser. `changed` drops a copy that a write from
 * anywhere else made old. Its event can come late, so each set and remove first reads the browser and is refused when the
 * records differ from the ones its caller was shown. Every caller gets the same frozen records, and a record that a new
 * read finds unchanged stays the same object, so its readers needn't check, copy or parse it again.
 */
function snapshotArea<A extends Area>(native: A): { area: A; changed(changes: StorageChanges): void } {
  let held: { readonly read: Promise<Records>; records?: Records } | undefined
  let last: Records = Object.freeze({})
  /** What the last read showed its caller, until a write of our own makes it old. */
  let shown: Records | undefined
  let writing = 0
  /** Writes reach the browser in the order they were asked for, also when only some are compared first. */
  let compared: Promise<unknown> = Promise.resolve()
  function keep(records: Records): Records {
    const kept = Object.fromEntries(Object.entries(records).map(([name, value]) => [name, Object.hasOwn(last, name) && same(last[name], value) ? last[name] : freezeJson(value)]))
    if (differ(kept, last)) last = freezeJson(kept)
    return last
  }
  const browser = async () => keep((await native.get(null)) as Records)
  async function whole(): Promise<Records> {
    let from = held
    if (!from) {
      const next: NonNullable<typeof held> = { read: browser() }
      from = next
      if (!writing) held = next
      next.read.then(
        records => {
          next.records = records
        },
        () => {
          if (held === next) held = undefined
        }
      )
    }
    const records = await from.read
    if (!writing) shown = records
    return records
  }
  async function get(keys?: string | string[] | Records | null): Promise<Records> {
    if (typeof keys === "object" && keys !== null && !Array.isArray(keys)) return native.get(keys)
    const records = await whole()
    if (keys === null || keys === undefined) return records
    return Object.fromEntries([keys].flat().flatMap(name => (Object.hasOwn(records, name) ? [[name, records[name]]] : [])))
  }
  async function compare(expected: Records | undefined): Promise<void> {
    if (expected && differ(await browser(), expected)) throw new Error("Storage changed elsewhere")
  }
  async function write<T>(run: () => Promise<T>, check = true): Promise<T> {
    const expected = check ? shown : undefined
    const turn = compared.then(() => compare(expected))
    compared = turn.catch(() => {})
    writing++
    held = shown = undefined
    try {
      await turn
      return await run()
    } finally {
      writing--
      held = shown = undefined
    }
  }
  const area = {
    get,
    getKeys: async () => Object.keys(await whole()),
    set: (items: Records) => write(() => native.set(items)),
    remove: (keys: string | string[]) => write(() => native.remove(keys)),
    clear: () => write(() => native.clear(), false)
  }
  originals.set(area, native)
  return {
    area: area as unknown as A,
    changed(changes) {
      const records = held?.records
      // A read still on its way may have missed the change.
      if (!records || Object.entries(changes).some(([name, { newValue }]) => !same(newValue, records[name]))) held = undefined
    }
  }
}

/** The browser with its local and session storage answered from memory. `changed` hears every `storage.onChanged` event. */
export function snapshotStorage<N extends { readonly storage: NativeBrowser["storage"] }>(native: N): { native: N; changed(changes: StorageChanges, area: string): void } {
  const local = snapshotArea(native.storage.local)
  const session = snapshotArea(native.storage.session)
  return {
    native: { ...native, storage: { ...native.storage, local: local.area, session: session.area } },
    changed(changes, area) {
      if (area === "local") local.changed(changes)
      if (area === "session") session.changed(changes)
    }
  }
}
