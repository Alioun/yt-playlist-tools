import { defineUnlistedScript } from "wxt/utils/define-unlisted-script"
import { definePageFeature } from "$core"
import { musicActions } from "../site/features/music-actions/feature"
import { loadPopovers, osOf } from "$kit"

// oxfmt-ignore
export default defineUnlistedScript(() => definePageFeature("feature-music-actions", "music", musicActions, (core, kit) => {
  if (!kit?.music) throw new Error("Quick actions need YouTube Music's kit")
  return { document: core.document, items: core.items, page: core.page, quick: kit.music, actions: core.actions, i18n: core.i18n,
    notices: core.notices, health: core.health, preload: () => { void loadPopovers(core.actions.need) }, os: osOf(navigator.platform) }
}))
