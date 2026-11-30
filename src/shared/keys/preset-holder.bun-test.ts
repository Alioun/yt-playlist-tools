import { expect, test } from "bun:test"
import { defaultSettings } from "../model"
import type { Key, ShortcutId } from "../model"
import { applyPresets, assignKey } from "./index"
import { presetKeyHolder } from "./bindings"

const alt = (char: string, shift = false): Key => ({ char, code: `Key${char.toUpperCase()}`, ctrl: false, alt: true, shift, meta: false })
const fresh = "fresh1"
const reserved = new Set<ShortcutId>()

test("a preset left without its key names what holds it, until that key is free again (FT-04)", () => {
  const settings = { ...defaultSettings(), undoKey: alt("w") }
  const applied = applyPresets(settings, { feature: "shortcuts", shortcutId: fresh, reservedShortcutIds: reserved }).settings
  expect(applied.shortcuts.list[0]?.key).toBeNull()
  expect(presetKeyHolder(applied, { kind: "playlist", id: fresh })).toEqual({ key: alt("w"), holder: { kind: "undo" } })
  expect(presetKeyHolder(applied, { kind: "picker" })).toBeNull()
  const freed = assignKey(applied, { kind: "undo" }, alt("u"))
  if (freed.kind !== "assigned") throw Error("undo key")
  expect(presetKeyHolder(freed.settings, { kind: "playlist", id: fresh })).toBeNull()
})

test("only the Watch later preset's row says it, and only once the preset has run", () => {
  const settings = { ...defaultSettings(), undoKey: alt("w") }
  settings.shortcuts.list.push({ id: "mine01", key: null, label: "", watchLaterOnEveryAccount: false })
  expect(presetKeyHolder(settings, { kind: "playlist", id: "mine01" })).toBeNull()
  settings.shortcuts.list.push({ id: "wl0001", key: null, label: "", watchLaterOnEveryAccount: true })
  expect(presetKeyHolder(settings, { kind: "playlist", id: "wl0001" })).toBeNull()
  settings.shortcuts.preset = true
  expect(presetKeyHolder(settings, { kind: "playlist", id: "wl0001" })).toEqual({ key: alt("w"), holder: { kind: "undo" } })
})

test("the picker key and quick-action keys say which shortcut holds their preset", () => {
  const settings = defaultSettings()
  settings.shortcuts.list.push({ id: "mine01", key: alt("p", true), label: "Mine", watchLaterOnEveryAccount: false })
  const shortcuts = applyPresets(settings, { feature: "shortcuts", shortcutId: fresh, reservedShortcutIds: reserved }).settings
  expect(presetKeyHolder(shortcuts, { kind: "picker" })).toEqual({ key: alt("p", true), holder: { kind: "playlist", id: "mine01" } })
  const music = applyPresets(shortcuts, { feature: "music-keys" }).settings
  expect(presetKeyHolder(music, { kind: "music", action: "picker" })).toEqual({ key: alt("p", true), holder: { kind: "playlist", id: "mine01" } })
  expect(presetKeyHolder(music, { kind: "music", action: "next" })).toBeNull()
})
