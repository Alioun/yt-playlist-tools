import { expect, test } from "bun:test"
import { defaultSettings, type Key, type Settings } from "../../shared/model"
import { changeSharedSetting } from "./settings-edit"
import { planFeatureSetting } from "./feature-settings"
import { planKeySetting } from "./key-settings"

function turnOn(current: Settings, feature: "music-actions" | "music-keys") {
  const plan = planFeatureSetting({ current, records: {}, access: { www: true, music: true, browserMenu: false }, allocateShortcut: () => "", change: { kind: "feature", feature, value: true } })
  if (plan.kind !== "planned") throw Error(plan.kind)
  return plan.settings
}
function button(current: Settings, value: boolean) {
  const plan = changeSharedSetting({ current, change: { kind: "option", field: "musicActions.buttons.bar", value } })
  if (plan.kind !== "changed") throw Error(plan.kind)
  return plan.settings
}
function picker(current: Settings, key: Key | null) {
  const plan = planKeySetting({
    current,
    records: {},
    retired: [],
    allocate: () => "",
    change: { kind: "key", target: { kind: "music", action: "picker" }, expected: current.musicKeys.keys.picker, key, confirmation: { kind: "none" } }
  })
  if (plan.kind !== "edit") throw Error(plan.kind)
  return plan.settings
}
test("empty Quick actions and shortcuts stay off until a button or key is chosen", () => {
  const first = turnOn(turnOn(defaultSettings(), "music-actions"), "music-keys")
  expect(first.musicActions.buttons.next).toBe(true)
  expect(first.musicKeys.keys.picker).toBeTruthy()
  const key = first.musicKeys.keys.picker
  first.musicActions.buttons.next = first.musicActions.buttons.queue = false
  first.musicActions.buttons.bar = true
  first.musicKeys.keys = { ...defaultSettings().musicKeys.keys, picker: key }
  const noButtons = button(first, false)
  expect(noButtons.musicActions.on).toBe(false)
  expect(noButtons.musicKeys).toEqual(first.musicKeys)
  const empty = picker(noButtons, null)
  expect(empty.musicKeys.on).toBe(false)
  expect(turnOn(turnOn(empty, "music-keys"), "music-actions")).toEqual(empty)
  expect(button(empty, true).musicActions).toEqual(first.musicActions)
  expect(button(empty, true).musicKeys).toEqual(empty.musicKeys)
  expect(picker(empty, key).musicKeys).toEqual(first.musicKeys)
  expect(picker(empty, key).musicActions).toEqual(empty.musicActions)
})
