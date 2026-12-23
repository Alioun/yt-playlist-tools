import { defineUnlistedScript } from "wxt/utils/define-unlisted-script"
import { osOf } from "../shared/keys/policy"
import { definePageFeature } from "../site/feature"
import { watchButton } from "../site/features/watch-button/feature"
import { loadPopovers } from "$kit"

// oxfmt-ignore
export default defineUnlistedScript(() => definePageFeature("feature-watch-button", "www", watchButton, core => {
  return { document: core.document, page: core.page, actions: core.actions, i18n: core.i18n, notices: core.notices, health: core.health,
    popovers: () => loadPopovers(core.actions.need), thisVideo: core.thisVideo, os: osOf(navigator.platform) }
}))
