import { defineUnlistedScript } from "wxt/utils/define-unlisted-script"
import { definePageFeature } from "../site/feature"
import { queueButton } from "../site/features/queue-button"
import { pageGlobal } from "$core"
import { loadPopovers } from "$kit"

// oxfmt-ignore
export default defineUnlistedScript(() => definePageFeature("feature-queue-button", "www", queueButton, (core, kit) => {
  if (!kit?.overlay) throw new Error("The queue button needs the overlay kit")
  const client = kit.core.playingQueue, actions = pageGlobal().queueActions
  const playing = client && actions && { client, actions, i18n: core.i18n, popovers: () => loadPopovers(core.actions.need) }
  return { ...(playing ? { playing } : {}), document: core.document, items: core.items, page: core.page,
    feedback: kit.feedback, overlay: kit.overlay, text: kit.overlay.queueButtonText(core.i18n), health: core.health, notices: core.notices }
}))
