import { freezeJson } from "../../shared/contracts/json"
import type { NativeBrowser } from "./browser"

type Area = NativeBrowser["storage"]["local"] | NativeBrowser["storage"]["session"]
type Records = Record<string, unknown>
export type StorageChanges = Readonly<Record<string, { readonly newValue?: unknown }>>

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/**
 * One storage area, read once and then answered from memory. The store checks its records again before and after each
 * step, so one save of watch progress read the whole area about 60 times, and Firefox opens a cursor for each read.
 * Only the background writes storage (ADR-0006), and its writes all go through here. Each one drops the copy when it
 * starts and when it settles, so a read back after a write reads the browser. `changed` drops a copy that a write from
 * anywhere else made old. Every caller gets the same frozen records, and a record that a new read finds unchanged stays the
 * same object, so its readers needn't check, copy or parse it again.
 */
function snapshotArea<A extends Area>(native: A): { area: A; changed(changes: StorageChanges): void } {
  let held: Promise<Records> | undefined
  let last: Records = {}
  let writing = 0
  function keep(records: Records): Records {
    const kept = Object.fromEntries(Object.entries(records).map(([name, value]) => [name, Object.hasOwn(last, name) && same(last[name], value) ? last[name] : freezeJson(value)]))
    const names = Object.keys(kept)
    if (names.length !== Object.keys(last).length || names.some(name => kept[name] !== last[name])) last = freezeJson(kept)
    return last
  }
  function whole(): Promise<Records> {
    if (held) return held
    const read = (native.get(null) as Promise<Records>).then(keep)
    if (writing) return read
    held = read
    read.catch(() => {
      if (held === read) held = undefined
    })
    return read
  }
  async function get(keys?: string | string[] | Records | null): Promise<Records> {
    if (typeof keys === "object" && keys !== null && !Array.isArray(keys)) return native.get(keys)
    const records = await whole()
    if (keys === null || keys === undefined) return records
    return Object.fromEntries([keys].flat().flatMap(name => (Object.hasOwn(records, name) ? [[name, records[name]]] : [])))
  }
  async function write<T>(run: () => Promise<T>): Promise<T> {
    writing++
    held = undefined
    try {
      return await run()
    } finally {
      writing--
      held = undefined
    }
  }
  const area = {
    get,
    getKeys: async () => Object.keys(await whole()),
    set: (items: Records) => write(() => native.set(items)),
    remove: (keys: string | string[]) => write(() => native.remove(keys)),
    clear: () => write(() => native.clear())
  }
  return {
    area: area as unknown as A,
    changed(changes) {
      const read = held
      void read?.then(
        records => {
          if (held === read && Object.entries(changes).some(([name, { newValue }]) => !same(newValue, records[name]))) held = undefined
        },
        () => {}
      )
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
