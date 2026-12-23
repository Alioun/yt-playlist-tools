import { decodeSettings, STORAGE_SCHEMA_VERSION, CONSENT_VERSION, decodeDevice } from "../../shared/model"
import { readSettingsView, type Snapshot } from "../../shared/model/settings-view"
import type { Settings } from "../../shared/model"
import type { ReadOnlyLocal, LocalListener } from "./backend"

export type KeySettingsSnapshot =
  | { readonly kind: "value"; readonly settings: Snapshot<Settings> }
  | { readonly kind: "unavailable"; readonly reason: "read" | "consent" | "update-needed" | "disposed" }
export type KeySettingsSource = ReturnType<typeof createKeySettingsSource>
export function createKeySettingsSource(local: ReadOnlyLocal) {
  const names = ["schema", "device", "doc:settings"]
  let active = true,
    revision = 0
  let current: KeySettingsSnapshot = { kind: "unavailable", reason: "read" }
  let latest: Promise<KeySettingsSnapshot>
  const listeners = new Set<(snapshot: KeySettingsSnapshot) => void>()
  function load() {
    latest = read(++revision)
    return latest
  }
  async function read(mine: number): Promise<KeySettingsSnapshot> {
    let next: KeySettingsSnapshot
    try {
      const records = await local.get(names)
      if (records.schema !== STORAGE_SCHEMA_VERSION) next = { kind: "unavailable", reason: "update-needed" }
      else {
        const device = decodeDevice(records.device),
          view = readSettingsView(records["doc:settings"])
        next =
          device.consent?.v !== CONSENT_VERSION || device.upgradeNote?.state === "pending"
            ? { kind: "unavailable", reason: "consent" }
            : view.kind === "value"
              ? view
              : { kind: "unavailable", reason: view.kind === "newer-version" ? "update-needed" : "read" }
      }
    } catch {
      next = { kind: "unavailable", reason: "read" }
    }
    if (!active) return { kind: "unavailable", reason: "disposed" }
    if (mine !== revision) return latest
    current = next
    for (const listener of listeners) listener(current)
    return current
  }
  const changed: LocalListener = (changes, area) => {
    if (active && area === "local" && names.some(name => Object.hasOwn(changes, name))) void load()
  }
  return {
    load,
    read(): KeySettingsSnapshot {
      return current.kind === "value" ? { kind: "value", settings: decodeSettings(current.settings) } : current
    },
    subscribe(listener: (snapshot: KeySettingsSnapshot) => void) {
      if (!active) {
        listener({ kind: "unavailable", reason: "disposed" })
        return () => {}
      }
      if (!listeners.size) local.onChanged.addListener(changed)
      listeners.add(listener)
      listener(current)
      return () => {
        if (listeners.delete(listener) && !listeners.size) local.onChanged.removeListener(changed)
      }
    },
    dispose() {
      if (!active) return
      active = false
      if (listeners.size) local.onChanged.removeListener(changed)
      listeners.clear()
      current = { kind: "unavailable", reason: "disposed" }
    }
  }
}
