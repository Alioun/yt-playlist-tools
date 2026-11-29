import { isJsonValue, type JsonObject } from "../../shared/contracts/json"
import { changeSharedSetting, type SharedSettingChange } from "./settings-edit"
import { executeSettingsTransaction, type LocalSettingsWriteResult, type SettingsTransactionDependencies } from "./settings-transaction"

function jsonObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value) && isJsonValue(value)
}

export function executeSharedSetting(deps: SettingsTransactionDependencies, change: SharedSettingChange): Promise<LocalSettingsWriteResult> {
  return executeSettingsTransaction(deps, current => {
    const edit = changeSharedSetting({ current, change })
    if (edit.kind !== "changed") return edit
    const settings = { ...edit.settings, shortcuts: { ...edit.settings.shortcuts, list: current.shortcuts.list } }
    return jsonObject(settings) ? { kind: "changed", body: settings } : { kind: "invalid" }
  })
}
