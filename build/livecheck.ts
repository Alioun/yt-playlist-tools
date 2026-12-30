import { spawnSync } from "node:child_process"
import type { UserManifest, WxtHooks } from "wxt"
import { perchlingManifest, type ManifestTarget } from "./manifest"

export const liveCheckMode = "livecheck"
const entries = ["livecheck", "livecheck-agent"]

/** Q-WATCH-19: the live check's entrypoints build in their own mode alone, and that mode builds nothing else. */
export const keepLiveCheckApart: WxtHooks["entrypoints:resolved"] = (wxt, entrypoints) => {
  const wanted = entrypoints.filter(entry => entries.includes(entry.name) === (wxt.config.mode === liveCheckMode))
  entrypoints.splice(0, entrypoints.length, ...wanted)
}

/** The commit a record names, or nothing when the build holds changes that no commit has. */
function commit(): string {
  const git = (...args: string[]) => spawnSync("git", args, { encoding: "utf8" })
  const status = git("status", "--porcelain")
  return status.status === 0 && status.stdout === "" ? git("rev-parse", "HEAD").stdout.trim() : ""
}

/** A separate extension, so a test profile can hold it beside Perchling. The page reads the commit from the description. */
export function liveCheckManifest(target: ManifestTarget): UserManifest {
  const { default_locale, icons, action, browser_specific_settings, minimum_chrome_version } = perchlingManifest(target)
  const gecko = browser_specific_settings?.gecko
  return {
    default_locale,
    icons,
    name: "Perchling live check",
    description: `Signed-in release check of ${commit() || "uncommitted changes"}`,
    permissions: ["scripting"],
    host_permissions: ["https://www.youtube.com/*", "https://music.youtube.com/*"],
    incognito: "not_allowed",
    action: { ...action, default_popup: "livecheck.html?popup" },
    ...(gecko ? { browser_specific_settings: { gecko: { ...gecko, id: "live-check@perchling.invalid" } } } : { minimum_chrome_version })
  }
}
