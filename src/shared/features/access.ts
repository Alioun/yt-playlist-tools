import { musicControls } from "./registry"
import type { FirstRunFeature, Site } from "../contracts/vocabulary"
import { featureSettings } from "../model/first-run-view"
import type { Settings } from "../model/types"
import type { Snapshot } from "../model/settings-view"

export const musicFeatures: readonly FirstRunFeature[] = ["music-actions", "music-keys"]
export const wwwRows: readonly FirstRunFeature[] = ["auto-add", "shortcuts", "quick-save", "queue-button", "watch-button", "card-menu", "browser-menu", "gather"]

export function needsMusicChoice(settings: Snapshot<Settings>, feature: FirstRunFeature): boolean {
  if (feature === "music-actions") return settings.musicActions.preset && !musicControls.some(action => action !== "picker" && settings.musicActions.buttons[action])
  if (feature === "music-keys") return settings.musicKeys.preset && !musicControls.some(action => action !== "bar" && settings.musicKeys.keys[action])
  return false
}

export function isOn(settings: Snapshot<Settings>, feature: FirstRunFeature): boolean {
  return settings[featureSettings[feature]].on
}
/** Whether a site's access counts as missing for the badge and the banner (FT-46, FT-47, R53). */
export function needsAccess(site: Site, settings: Snapshot<Settings>): boolean {
  if (site === "www") return wwwRows.some(feature => isOn(settings, feature)) || settings.anyTabKeys.on
  return settings.musicSection && (musicFeatures.some(feature => isOn(settings, feature)) || (settings.shortcuts.on && settings.shortcuts.music))
}
