import { changeSharedSetting, type SharedSettingChange } from "./settings-edit"
import { executeSettingsTransaction, type LocalSettingsWriteResult, type SettingsTransactionDependencies } from "./settings-transaction"

export function executeSharedSetting(deps: SettingsTransactionDependencies, change: SharedSettingChange): Promise<LocalSettingsWriteResult> {
  return executeSettingsTransaction(deps, current => changeSharedSetting({ current, change }))
}
