import { defineUnlistedScript } from "wxt/utils/define-unlisted-script"
import { definePageFeature } from "$core"
import { shortcutsWww } from "../site/features/shortcuts/www"
import { loadPopovers } from "$kit"

// oxfmt-ignore
export default defineUnlistedScript(() => definePageFeature("feature-shortcuts-www", "www", shortcutsWww, (core, kit) => {
  if (!kit) throw new Error("Playlist shortcuts need the kit")
  return { document: core.document, items: core.items, keys: core.keys, actions: core.actions, feedback: kit.feedback, i18n: core.i18n,
    health: core.health, notices: core.notices, popovers: () => loadPopovers(core.actions.need), location: window.location }
}))
