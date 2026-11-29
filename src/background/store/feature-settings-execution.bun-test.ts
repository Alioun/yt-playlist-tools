import { expect, test } from "bun:test"
import { executeFeatureSetting } from "./feature-settings-execution"
import { decodeDevice, decodeSettings } from "../../shared/model"
import type { JsonObject } from "../../shared/contracts/json"
import { initial } from "../../../tools/fixtures/shared-options/specimens"

test("a feature edit stores shortcut labels trimmed and cut to 40 characters, keeping row extensions", async () => {
  const row = { id: "save01", key: null, label: `  ${"x".repeat(45)}  `, watchLaterOnEveryAccount: false, futureRow: ["keep"] }
  const settings = structuredClone(initial["doc:settings"]) as JsonObject & { data: JsonObject & { shortcuts: { list: unknown[] } } }
  settings.data.shortcuts.list = [row]
  const musicSection = !decodeSettings(settings.data).musicSection
  let records: Record<string, unknown> = { ...structuredClone(initial), "doc:settings": settings }
  const answer = await executeFeatureSetting(
    {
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
      access: undefined,
      allocateShortcut: () => "unused"
    },
    { kind: "music-section", value: musicSection }
  )
  expect(answer).toMatchObject({ kind: "committed" })
  expect(records["doc:settings"]).toMatchObject({ gen: "executor-1", data: { musicSection, shortcuts: { list: [{ ...row, label: "x".repeat(40) }] } } })
})
