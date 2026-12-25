import { expect, test } from "bun:test"
import { createKeySettingsExecution } from "./key-settings-execution"
import { decodeDevice, type ShortcutId } from "../../shared/model"
import type { JsonObject } from "../../shared/contracts/json"
import type { KeySettingChange } from "../../shared/contracts/key-settings"
import { initial } from "../../../tools/fixtures/shared-options/specimens"

const long = { id: "save01" as ShortcutId, key: null, label: `  ${"x".repeat(45)}  `, watchLaterOnEveryAccount: false, futureRow: ["keep"] }
const other = { id: "save02" as ShortcutId, key: null, label: "Other", watchLaterOnEveryAccount: false }

async function save(change: KeySettingChange) {
  const settings = structuredClone(initial["doc:settings"]) as JsonObject & { data: JsonObject & { shortcuts: { list: unknown[] } } }
  settings.data.shortcuts.list = [long, other]
  let records: Record<string, unknown> = { ...structuredClone(initial), "doc:settings": settings }
  const execution = createKeySettingsExecution({
    local: {
      async get(keys) {
        return structuredClone(Object.fromEntries(Object.entries(records).filter(([key]) => keys === null || keys.includes(key))))
      },
      async set(items) {
        records = { ...records, ...structuredClone(items) }
      }
    },
    sync: {
      async get() {
        throw Error("Sync-off must not call remote storage")
      }
    },
    authority: values => ({ kind: "ready", device: decodeDevice(values.device), rawDevice: values.device as JsonObject, history: undefined }),
    repairHistory: () => undefined,
    disposed: () => false,
    now: () => 200,
    generation: () => "executor-1",
    monotonic: () => 1,
    allocate: () => "unused",
    resetRevision: () => 0,
    accountRevision: () => 0
  })
  const answer = await execution.change(change, "settings-page")
  return { answer, data: (records["doc:settings"] as { data: { shortcuts: { list: unknown[] } } }).data }
}

test("a key edit to one shortcut stores every shortcut label trimmed and cut to 40 characters, keeping row extensions", async () => {
  const { answer, data } = await save({ kind: "shortcut-watch-later", id: other.id, expected: false, value: true })
  expect(answer).toMatchObject({ settingsChanged: true })
  expect(data.shortcuts.list).toEqual([
    { ...long, label: "x".repeat(40) },
    { ...other, watchLaterOnEveryAccount: true }
  ])
})
